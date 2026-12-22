import { Injectable } from "@nestjs/common";
import { randomBytes } from "crypto";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { copToJson } from "../shared/money";
import { reservedStock, reserveKey } from "../shared/layaway-reserve";
import type { BusinessContext } from "../identity/auth.types";

const VARIANTS_INCLUDE = {
  where: { archivedAt: null },
  orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
};

function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

@Injectable()
export class PublicCatalogService {
  constructor(private readonly prisma: PrismaService) {}

  async getStatus(ctx: BusinessContext) {
    const b = await this.prisma.business.findUnique({
      where: { id: ctx.businessId },
      select: { publicCatalogEnabled: true, publicCatalogToken: true },
    });
    if (!b) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return {
      enabled: b.publicCatalogEnabled,
      token: b.publicCatalogToken,
    };
  }

  async enable(ctx: BusinessContext) {
    const current = await this.prisma.business.findUnique({
      where: { id: ctx.businessId },
      select: { publicCatalogToken: true },
    });
    if (!current) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const token = current.publicCatalogToken ?? generateToken();
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data: { publicCatalogEnabled: true, publicCatalogToken: token },
      select: { publicCatalogEnabled: true, publicCatalogToken: true },
    });
    return {
      enabled: updated.publicCatalogEnabled,
      token: updated.publicCatalogToken,
    };
  }

  async rotate(ctx: BusinessContext) {
    const token = generateToken();
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data: { publicCatalogToken: token },
      select: { publicCatalogEnabled: true, publicCatalogToken: true },
    });
    return {
      enabled: updated.publicCatalogEnabled,
      token: updated.publicCatalogToken,
    };
  }

  async disable(ctx: BusinessContext) {
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data: { publicCatalogEnabled: false },
      select: { publicCatalogEnabled: true, publicCatalogToken: true },
    });
    return {
      enabled: updated.publicCatalogEnabled,
      token: updated.publicCatalogToken,
    };
  }

  async getPublicCatalog(rawToken: string) {
    const token = (rawToken ?? "").trim();
    if (!token || token.length > 128) {
      throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    }
    const business = await this.prisma.business.findUnique({
      where: { publicCatalogToken: token },
      select: {
        id: true,
        name: true,
        displayName: true,
        logoUrl: true,
        mode: true,
        themePalette: true,
        timezone: true,
        publicCatalogEnabled: true,
        suspendedAt: true,
      },
    });
    if (!business || business.mode !== "fashion") {
      throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    }
    if (!business.publicCatalogEnabled || business.suspendedAt) {
      throw new AppError(
        ERROR_CODES.LINK_REVOKED,
        "Este catálogo no está disponible por ahora.",
      );
    }

    const [rows, reserved] = await Promise.all([
      this.prisma.product.findMany({
        where: {
          businessId: business.id,
          archivedAt: null,
          sellable: true,
          kind: "standard",
        },
        orderBy: { name: "asc" },
        include: {
          images: { orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
          variants: VARIANTS_INCLUDE,
        },
      }),
      reservedStock(this.prisma, business.id),
    ]);

    const products = rows.map((p) => {
      const available = Math.max(0, p.stock - (reserved.byProduct.get(p.id) ?? 0));
      const variants = p.variants
        .map((v) => ({
          size: v.size,
          color: v.color,
          available: Math.max(0, v.stock - (reserved.byKey.get(reserveKey(p.id, v.id)) ?? 0)),
        }))
        .filter((v) => v.available > 0);
      return {
        id: p.id,
        name: p.name,
        category: p.category,
        description: p.description ?? null,
        price: copToJson(p.price),
        available,
        images: p.images.map((img) => ({
          url: img.secureUrl,
          position: img.position,
          isPrimary: img.isPrimary,
        })),
        variants,
      };
    });

    return {
      business: {
        name: business.displayName || business.name,
        logoUrl: business.logoUrl,
        themePalette: business.themePalette,
        timezone: business.timezone,
      },
      generatedAt: new Date().toISOString(),
      timezone: business.timezone,
      products,
    };
  }
}
