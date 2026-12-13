import { Injectable } from "@nestjs/common";
import { Prisma, type Business, type MembershipRole } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { MediaService, readCloudinaryConfig } from "../catalog/media.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import type { BusinessContext } from "../identity/auth.types";
import type { PatchBusinessDto, SetLogoDto } from "./business-config.dto";

/** Upper bound for the serialized modes config blob. */
export const MODES_CONFIG_MAX_BYTES = 8 * 1024;

/** True for a real IANA zone name (e.g. America/Bogota); rejects offsets and junk. */
export function isIanaTimezone(tz: string): boolean {
  if (!/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){1,2}$|^UTC$/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function businessJson(b: Business, role: MembershipRole) {
  return {
    id: b.id,
    name: b.name,
    displayName: b.displayName,
    mode: b.mode,
    timezone: b.timezone,
    logoUrl: b.logoUrl,
    logoPublicId: b.logoPublicId,
    contactPhone: b.contactPhone,
    docPrefix: b.docPrefix,
    modesConfig: b.modesConfig,
    configuredAt: b.configuredAt,
    createdAt: b.createdAt,
    role,
    // B1: false when the server has no CLOUDINARY_* vars (UI shows "not available").
    logoUploadAvailable: readCloudinaryConfig() !== null,
  };
}

/**
 * B1: identity + config of the ACTIVE business. The business id always
 * comes from BusinessGuard (X-Business-Id + membership), never from the body.
 */
@Injectable()
export class BusinessConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  private async load(ctx: BusinessContext): Promise<Business> {
    const b = await this.prisma.business.findUnique({ where: { id: ctx.businessId } });
    if (!b) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return b;
  }

  async get(ctx: BusinessContext) {
    return businessJson(await this.load(ctx), ctx.role);
  }

  async patch(ctx: BusinessContext, dto: PatchBusinessDto) {
    const data: Prisma.BusinessUpdateInput = {};
    if (dto.name !== undefined) {
      const name = typeof dto.name === "string" ? dto.name.trim() : "";
      if (!name) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.emptyName);
      data.name = name;
    }
    if (dto.displayName !== undefined) {
      data.displayName = dto.displayName?.trim() || null;
    }
    if (dto.contactPhone !== undefined) {
      data.contactPhone = dto.contactPhone?.trim() || null;
    }
    if (dto.timezone !== undefined) {
      const tz = dto.timezone.trim();
      if (!isIanaTimezone(tz)) throw new AppError(ERROR_CODES.VALIDATION, "Zona horaria inválida.");
      data.timezone = tz;
    }
    if (dto.docPrefix !== undefined) {
      if (dto.docPrefix === null) {
        throw new AppError(ERROR_CODES.VALIDATION, "El prefijo es obligatorio.");
      }
      data.docPrefix = dto.docPrefix;
    }
    if (dto.modesConfig !== undefined) {
      const cfg = dto.modesConfig as unknown;
      if (cfg === null || typeof cfg !== "object" || Array.isArray(cfg)) {
        throw new AppError(ERROR_CODES.VALIDATION, "Configuración inválida.");
      }
      if (Buffer.byteLength(JSON.stringify(cfg), "utf8") > MODES_CONFIG_MAX_BYTES) {
        throw new AppError(ERROR_CODES.VALIDATION, "Configuración demasiado grande.");
      }
      data.modesConfig = cfg as Prisma.InputJsonObject;
    }
    if (Object.keys(data).length === 0) {
      return this.get(ctx);
    }
    const current = await this.load(ctx);
    if (!current.configuredAt) data.configuredAt = new Date();
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data,
    });
    return businessJson(updated, ctx.role);
  }

  signLogo(ctx: BusinessContext, requestId: string) {
    return this.media.signLogoUpload(ctx, requestId);
  }

  async setLogo(ctx: BusinessContext, dto: SetLogoDto) {
    const logo = this.media.assertBusinessLogo(ctx, dto);
    const current = await this.load(ctx);
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data: {
        logoPublicId: logo.publicId,
        logoUrl: logo.secureUrl,
        ...(current.configuredAt ? {} : { configuredAt: new Date() }),
      },
    });
    // B1.1: the update has committed; delete the replaced asset best-effort.
    if (current.logoPublicId && current.logoPublicId !== logo.publicId) {
      await this.media.destroyReplacedLogo(ctx.businessId, current.logoPublicId);
    }
    return businessJson(updated, ctx.role);
  }

  async clearLogo(ctx: BusinessContext) {
    const current = await this.load(ctx);
    const updated = await this.prisma.business.update({
      where: { id: ctx.businessId },
      data: { logoPublicId: null, logoUrl: null },
    });
    // B1.1: committed; best-effort cleanup of the removed asset (never throws).
    await this.media.destroyReplacedLogo(ctx.businessId, current.logoPublicId);
    return businessJson(updated, ctx.role);
  }
}
