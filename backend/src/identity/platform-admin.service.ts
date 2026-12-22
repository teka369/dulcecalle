import { Injectable } from "@nestjs/common";
import { randomUUID } from "crypto";
import type { BusinessMode, Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES } from "../shared/errors";
import type { PatchPlatformBusinessDto } from "./platform-admin.dto";

const MODES = new Set<BusinessMode>(["candy", "fashion", "ledger"]);
type StoreStatus = "active" | "suspended" | "all";

@Injectable()
export class PlatformAdminService {
  constructor(private readonly prisma: PrismaService) {}

  async overview() {
    const [
      totalBusinesses,
      activeBusinesses,
      suspendedBusinesses,
      totalUsers,
      waitingEmail,
      waitingApproval,
      approvedRegistrations,
      rejectedRegistrations,
    ] = await Promise.all([
      this.prisma.business.count(),
      this.prisma.business.count({ where: { suspendedAt: null } }),
      this.prisma.business.count({ where: { suspendedAt: { not: null } } }),
      this.prisma.user.count(),
      this.prisma.registrationRequest.count({ where: { status: "PENDING_EMAIL_VERIFICATION" } }),
      this.prisma.registrationRequest.count({ where: { status: "PENDING_ADMIN_APPROVAL" } }),
      this.prisma.registrationRequest.count({ where: { status: "APPROVED" } }),
      this.prisma.registrationRequest.count({ where: { status: "REJECTED" } }),
    ]);
    return {
      businesses: { total: totalBusinesses, active: activeBusinesses, suspended: suspendedBusinesses },
      users: { total: totalUsers },
      registrations: {
        waitingEmail,
        waitingApproval,
        approved: approvedRegistrations,
        rejected: rejectedRegistrations,
        pending: waitingEmail + waitingApproval,
      },
    };
  }

  async listBusinesses(filters: { q?: string; status?: string; mode?: string; page?: string; limit?: string }) {
    const where: Prisma.BusinessWhereInput = {};
    const requestedPage = Number.parseInt(filters.page ?? "1", 10);
    const requestedLimit = Number.parseInt(filters.limit ?? "25", 10);
    const page = Number.isFinite(requestedPage) ? Math.max(1, requestedPage) : 1;
    const limit = Number.isFinite(requestedLimit) ? Math.min(100, Math.max(1, requestedLimit)) : 25;
    const skip = (page - 1) * limit;
    const status = (filters.status ?? "active") as StoreStatus;
    if (status === "active") where.suspendedAt = null;
    else if (status === "suspended") where.suspendedAt = { not: null };

    const mode = filters.mode?.trim();
    if (mode && MODES.has(mode as BusinessMode)) where.mode = mode as BusinessMode;

    const q = filters.q?.trim();
    if (q) {
      where.OR = [
        { name: { contains: q, mode: "insensitive" } },
        { displayName: { contains: q, mode: "insensitive" } },
        { contactPhone: { contains: q } },
        { memberships: { some: { role: "owner", user: { email: { contains: q, mode: "insensitive" } } } } },
      ];
    }

    const [total, rows] = await Promise.all([
      this.prisma.business.count({ where }),
      this.prisma.business.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
        select: {
          id: true,
          name: true,
          displayName: true,
          mode: true,
          timezone: true,
          contactPhone: true,
          createdAt: true,
          suspendedAt: true,
          suspensionReason: true,
          memberships: {
            where: { role: "owner" },
            select: { user: { select: { email: true } } },
          },
          _count: { select: { memberships: true, products: true, customers: true, sales: true } },
        },
      }),
    ]);
    return {
      total,
      page,
      limit,
      pages: Math.max(1, Math.ceil(total / limit)),
      items: rows.map((row) => ({
        ...row,
        owners: row.memberships.map((membership) => membership.user.email),
        memberships: undefined,
      })),
    };
  }

  async getBusiness(id: string) {
    const row = await this.prisma.business.findUnique({
      where: { id },
      include: {
        memberships: {
          orderBy: [{ role: "asc" }, { createdAt: "asc" }],
          select: {
            id: true,
            role: true,
            createdAt: true,
            user: { select: { id: true, email: true, createdAt: true } },
          },
        },
        _count: { select: { memberships: true, products: true, customers: true, sales: true, customerPayments: true, expenses: true } },
      },
    });
    if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "No encontramos esa tienda.");
    return row;
  }

  async updateBusiness(id: string, actorUserId: string, dto: PatchPlatformBusinessDto) {
    await this.ensureBusiness(id);
    const data: Prisma.BusinessUpdateInput = {};
    if (dto.name !== undefined) data.name = dto.name.trim();
    if (dto.contactPhone !== undefined) data.contactPhone = dto.contactPhone?.trim() || null;
    if (Object.keys(data).length === 0) {
      throw new AppError(ERROR_CODES.VALIDATION, "No hay cambios para guardar.");
    }
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.business.update({ where: { id }, data });
      await tx.platformAuditLog.create({
        data: {
          id: randomUUID(),
          actorUserId,
          businessId: id,
          action: "business.updated",
          entityType: "business",
          entityId: id,
          metadata: { changed: Object.keys(data) },
        },
      });
      return updated;
    });
  }

  async suspendBusiness(id: string, actorUserId: string, reasonRaw: string) {
    const reason = reasonRaw.trim();
    if (reason.length < 5) throw new AppError(ERROR_CODES.VALIDATION, "Explica brevemente el motivo de la suspensión.");
    const current = await this.ensureBusiness(id);
    if (current.suspendedAt) {
      return { id, suspended: true, idempotent: true, suspendedAt: current.suspendedAt, reason: current.suspensionReason };
    }
    const at = new Date();
    return this.prisma.$transaction(async (tx) => {
      await tx.business.update({
        where: { id },
        data: { suspendedAt: at, suspensionReason: reason },
      });
      await tx.platformAuditLog.create({
        data: {
          id: randomUUID(),
          actorUserId,
          businessId: id,
          action: "business.suspended",
          entityType: "business",
          entityId: id,
          metadata: { reason },
        },
      });
      return { id, suspended: true, idempotent: false, suspendedAt: at, reason };
    });
  }

  async reactivateBusiness(id: string, actorUserId: string) {
    const current = await this.ensureBusiness(id);
    if (!current.suspendedAt) return { id, suspended: false, idempotent: true };
    return this.prisma.$transaction(async (tx) => {
      await tx.business.update({
        where: { id },
        data: { suspendedAt: null, suspensionReason: null },
      });
      await tx.platformAuditLog.create({
        data: {
          id: randomUUID(),
          actorUserId,
          businessId: id,
          action: "business.reactivated",
          entityType: "business",
          entityId: id,
        },
      });
      return { id, suspended: false, idempotent: false };
    });
  }

  async auditLogs(limitRaw?: string) {
    const parsed = Number.parseInt(limitRaw ?? "50", 10);
    const take = Number.isFinite(parsed) ? Math.min(100, Math.max(1, parsed)) : 50;
    const rows = await this.prisma.platformAuditLog.findMany({
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        metadata: true,
        createdAt: true,
        actor: { select: { email: true } },
        business: { select: { name: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      action: row.action,
      entityType: row.entityType,
      entityId: row.entityId,
      metadata: row.metadata,
      createdAt: row.createdAt,
      actorEmail: row.actor.email,
      businessName: row.business?.name ?? null,
    }));
  }

  private ensureBusiness(id: string) {
    return this.prisma.business.findUnique({ where: { id } }).then((row) => {
      if (!row) throw new AppError(ERROR_CODES.NOT_FOUND, "No encontramos esa tienda.");
      return row;
    });
  }
}
