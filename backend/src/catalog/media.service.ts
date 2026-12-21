import { createHash } from "node:crypto";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import type { BusinessContext } from "../identity/auth.types";
import type {
  PatchProductImageDto,
  RegisterProductImageDto,
} from "./media.dto";

export type CloudinaryConfig = {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
};

export type UploadSignature = {
  cloudName: string;
  apiKey: string;
  uploadUrl: string;
  timestamp: number;
  signature: string;
  publicId: string;
  requestId: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function readCloudinaryConfig(
  env: NodeJS.ProcessEnv = process.env,
): CloudinaryConfig | null {
  const cloudName = env.CLOUDINARY_CLOUD_NAME?.trim() ?? "";
  const apiKey = env.CLOUDINARY_API_KEY?.trim() ?? "";
  const apiSecret = env.CLOUDINARY_API_SECRET?.trim() ?? "";
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

/**
 * SHA-1 signature per Cloudinary docs: sorted `name=value` pairs joined
 * with `&`, API secret appended, hex digest. `file`, `cloud_name`,
 * `resource_type` and `api_key` are never signed.
 */
export function signUploadParams(
  params: Record<string, string | number>,
  apiSecret: string,
): string {
  const serialized = Object.keys(params)
    .sort()
    .map((key) => `${key}=${params[key]}`)
    .join("&");
  return createHash("sha1").update(serialized + apiSecret).digest("hex");
}

export function imagePublicId(
  businessId: string,
  productId: string,
  requestId: string,
): string {
  return `dulcecalle/${businessId}/products/${productId}/${requestId}`;
}

export function parseImagePublicId(publicId: string): {
  businessId: string;
  productId: string;
  requestId: string;
} | null {
  const match = /^dulcecalle\/([^/]+)\/products\/([^/]+)\/([^/]+)$/.exec(
    publicId.trim(),
  );
  if (!match) return null;
  const [, businessId, productId, requestId] = match;
  if (!UUID_RE.test(businessId) || !UUID_RE.test(productId) || !UUID_RE.test(requestId)) {
    return null;
  }
  return { businessId, productId, requestId };
}

/**
 * B1: business logo public_id. Same Cloudinary folder as product images
 * (`dulcecalle/{biz}/...` is a technical identifier and never changes),
 * under a separate `branding/logo` branch so it can never collide with or
 * be parsed as a product image.
 */
export function logoPublicId(businessId: string, requestId: string): string {
  return `dulcecalle/${businessId}/branding/logo/${requestId}`;
}

export function parseLogoPublicId(publicId: string): {
  businessId: string;
  requestId: string;
} | null {
  const match = /^dulcecalle\/([^/]+)\/branding\/logo\/([^/]+)$/.exec(
    publicId.trim(),
  );
  if (!match) return null;
  const [, businessId, requestId] = match;
  if (!UUID_RE.test(businessId) || !UUID_RE.test(requestId)) return null;
  return { businessId, requestId };
}

const LOGO_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
/** Product photos: what the client validates (JPG/PNG/WebP), as Cloudinary reports them. */
const PRODUCT_IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "webp"]);
/** Server-side mirror of the client limits (src/data/media/validate.ts). */
export const MAX_IMAGES_PER_PRODUCT = 8;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * OBS-2 — the stored logo URL must be exactly this cloud's delivery URL of
 * the expected public_id. The URL is parsed (never substring-matched):
 *   https://res.cloudinary.com/{cloud_name}/image/upload/[v<digits>/]{publicId}[.ext]
 * No credentials, port, query string or fragment; no transformation segment;
 * the path has to END with the public_id (so the id can't hide in a query, in
 * another folder or behind another business' asset).
 */
export function isLogoDeliveryUrl(secureUrl: string, cloudName: string, publicId: string): boolean {
  return canonicalLogoDeliveryUrl(secureUrl, cloudName, publicId) !== null;
}

/**
 * BUG-3 — the validated canonical URL, or null. The raw string is checked
 * BEFORE parsing (WHATWG URL resolves `..`, `%2e` and `\` silently), and the
 * parsed `href` has to be byte-identical to the input, so what is stored is
 * exactly what was validated.
 */
export function canonicalLogoDeliveryUrl(secureUrl: string, cloudName: string, publicId: string): string | null {
  return canonicalDeliveryUrl(secureUrl, cloudName, publicId, LOGO_EXTENSIONS);
}

/**
 * Same strict rule for product photos: the stored URL must be this cloud's
 * delivery URL of the validated public_id (no query, no transformation, no
 * traversal), so a photo row can never point at another business' asset.
 */
export function canonicalProductImageUrl(secureUrl: string, cloudName: string, publicId: string): string | null {
  return canonicalDeliveryUrl(secureUrl, cloudName, publicId, PRODUCT_IMAGE_EXTENSIONS);
}

function canonicalDeliveryUrl(
  secureUrl: string,
  cloudName: string,
  publicId: string,
  extensions: ReadonlySet<string>,
): string | null {
  if (typeof secureUrl !== "string" || secureUrl.includes("?") || secureUrl.includes("#")) return null;
  if (secureUrl.includes("..") || /%2e/i.test(secureUrl) || secureUrl.includes("\\")) return null;
  let url: URL;
  try {
    url = new URL(secureUrl);
  } catch {
    return null;
  }
  if (url.href !== secureUrl) return null;
  if (url.protocol !== "https:" || url.host !== "res.cloudinary.com") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  const base = `/${cloudName}/image/upload/`;
  if (!url.pathname.startsWith(base)) return null;
  let rest = url.pathname.slice(base.length);
  const version = /^v\d+\//.exec(rest);
  if (version) rest = rest.slice(version[0].length);
  if (rest === publicId) return url.href;
  if (!rest.startsWith(`${publicId}.`)) return null;
  return extensions.has(rest.slice(publicId.length + 1).toLowerCase()) ? url.href : null;
}

/** Delivery URL builder: inserts one transformation set after /upload/. */
export function deliveryUrl(
  cloudName: string,
  publicId: string,
  format: string | null,
  transform?: string,
): string {
  const suffix = format ? `.${format}` : "";
  const middle = transform ? `${transform}/` : "";
  return `https://res.cloudinary.com/${cloudName}/image/upload/${middle}${publicId}${suffix}`;
}

export function imageJson(img: {
  id: string;
  productId: string;
  publicId: string;
  secureUrl: string;
  version: number | null;
  width: number | null;
  height: number | null;
  format: string | null;
  bytes: number | null;
  position: number;
  isPrimary: boolean;
  altText: string | null;
  createdAt: Date;
}) {
  return {
    id: img.id,
    productId: img.productId,
    publicId: img.publicId,
    secureUrl: img.secureUrl,
    version: img.version,
    width: img.width,
    height: img.height,
    format: img.format,
    bytes: img.bytes,
    position: img.position,
    isPrimary: img.isPrimary,
    altText: img.altText,
    createdAt: img.createdAt,
  };
}

type FetchImpl = typeof fetch;

/**
 * Explicit DI token for the Cloudinary HTTP transport. Nest cannot resolve
 * a bare `Function` constructor parameter, so the implementation is bound
 * here and registered in `CatalogModule`. Tests keep injecting fakes either
 * by overriding this token in a TestingModule or by passing the second
 * constructor argument directly.
 */
export const CLOUDINARY_FETCH = "CLOUDINARY_FETCH";

@Injectable()
export class MediaService {
  private readonly logger = new Logger(MediaService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLOUDINARY_FETCH) private readonly fetchImpl: FetchImpl = fetch,
  ) {}

  /**
   * Product photos: missing CLOUDINARY_* is an explicit 503 MEDIA_NOT_CONFIGURED
   * (same as the logo), never a 500 INTERNAL.
   */
  private config(): CloudinaryConfig {
    const config = readCloudinaryConfig();
    if (!config) {
      throw new AppError(
        ERROR_CODES.MEDIA_NOT_CONFIGURED,
        "Imágenes no configuradas en el servidor.",
      );
    }
    return config;
  }

  /**
   * B1: Cloudinary config for the business logo. Missing env vars are an
   * explicit 503 MEDIA_NOT_CONFIGURED (no Base64 / disk fallback).
   * Product images keep their existing behaviour.
   */
  private logoConfig(): CloudinaryConfig {
    const config = readCloudinaryConfig();
    if (!config) {
      throw new AppError(
        ERROR_CODES.MEDIA_NOT_CONFIGURED,
        "La subida de logo no está disponible.",
      );
    }
    return config;
  }

  private async requireProduct(ctx: BusinessContext, productId: string) {
    const product = await this.prisma.product.findFirst({
      where: { id: productId, businessId: ctx.businessId },
    });
    if (!product) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    return product;
  }

  /**
   * Signed upload grant: the browser uploads straight to Cloudinary, but
   * the signed fields (exact public_id + timestamp) are minted here after
   * ownership validation. Secret never leaves the server.
   */
  async signUpload(
    ctx: BusinessContext,
    productId: string,
    requestId: string,
  ): Promise<UploadSignature> {
    await this.requireProduct(ctx, productId);
    const config = this.config();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = imagePublicId(ctx.businessId, productId, requestId);
    const signature = signUploadParams(
      { public_id: publicId, timestamp },
      config.apiSecret,
    );
    return {
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`,
      timestamp,
      signature,
      publicId,
      requestId,
    };
  }

  /**
   * B1: signed upload grant for the ACTIVE business logo. The public_id is
   * minted here from the guard's businessId, never from client input.
   */
  signLogoUpload(ctx: BusinessContext, requestId: string): UploadSignature {
    const config = this.logoConfig();
    const timestamp = Math.floor(Date.now() / 1000);
    const publicId = logoPublicId(ctx.businessId, requestId);
    const signature = signUploadParams(
      { public_id: publicId, timestamp },
      config.apiSecret,
    );
    return {
      cloudName: config.cloudName,
      apiKey: config.apiKey,
      uploadUrl: `https://api.cloudinary.com/v1_1/${config.cloudName}/image/upload`,
      timestamp,
      signature,
      publicId,
      requestId,
    };
  }

  /**
   * B1: validate an uploaded logo before it is stored on the business. The
   * public_id must sit in the active business' logo folder (a publicId from
   * another business, or a product image, is rejected) and the URL must be
   * this cloud's delivery URL for that exact public_id.
   */
  assertBusinessLogo(
    ctx: BusinessContext,
    input: { publicId: string; secureUrl: string; requestId: string },
  ): { publicId: string; secureUrl: string } {
    const config = this.logoConfig();
    const parsed = parseLogoPublicId(input.publicId);
    if (
      !parsed ||
      parsed.businessId !== ctx.businessId ||
      parsed.requestId !== input.requestId
    ) {
      throw new AppError(ERROR_CODES.VALIDATION, "Identificador de logo inválido.");
    }
    const publicId = input.publicId.trim();
    const canonical = canonicalLogoDeliveryUrl(input.secureUrl, config.cloudName, publicId);
    if (!canonical) {
      throw new AppError(ERROR_CODES.VALIDATION, "URL de logo inválida.");
    }
    // Persist only the validated canonical URL, never the raw input.
    return { publicId, secureUrl: canonical };
  }

  /**
   * Persist upload metadata after a successful browser upload. Idempotent
   * on (businessId, requestId): retrying with the same key returns the
   * same row instead of duplicating, and the same public_id makes the
   * Cloudinary side converge too.
   */
  async registerImage(
    ctx: BusinessContext,
    productId: string,
    dto: RegisterProductImageDto,
  ) {
    await this.requireProduct(ctx, productId);
    const config = this.config();
    if (dto.resourceType !== undefined && dto.resourceType !== "image") {
      throw new AppError(ERROR_CODES.VALIDATION, "Solo se permiten imágenes.");
    }
    const parsed = parseImagePublicId(dto.publicId);
    if (
      !parsed ||
      parsed.businessId !== ctx.businessId ||
      parsed.productId !== productId ||
      parsed.requestId !== dto.requestId
    ) {
      throw new AppError(
        ERROR_CODES.VALIDATION,
        "Identificador de imagen inválido.",
      );
    }
    const secureUrl = canonicalProductImageUrl(dto.secureUrl, config.cloudName, dto.publicId.trim());
    if (!secureUrl) {
      throw new AppError(
        ERROR_CODES.VALIDATION,
        "URL de imagen inválida.",
      );
    }
    if (dto.format !== undefined && !PRODUCT_IMAGE_EXTENSIONS.has(dto.format.toLowerCase())) {
      throw new AppError(ERROR_CODES.VALIDATION, "Solo se permiten fotos JPG, PNG o WebP.");
    }
    if (dto.bytes !== undefined && dto.bytes > MAX_IMAGE_BYTES) {
      throw new AppError(ERROR_CODES.VALIDATION, "Cada foto debe pesar 5 MB o menos.");
    }

    const existing = await this.prisma.productImage.findUnique({
      where: {
        businessId_requestId: { businessId: ctx.businessId, requestId: dto.requestId },
      },
    });
    if (existing) return imageJson(existing);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const count = await tx.productImage.count({
          where: { businessId: ctx.businessId, productId },
        });
        if (count >= MAX_IMAGES_PER_PRODUCT) {
          throw new AppError(
            ERROR_CODES.VALIDATION,
            `Un producto acepta máximo ${MAX_IMAGES_PER_PRODUCT} fotos.`,
          );
        }
        const makePrimary = count === 0 || dto.isPrimary === true;
        if (dto.isPrimary === true) {
          await tx.productImage.updateMany({
            where: { businessId: ctx.businessId, productId },
            data: { isPrimary: false },
          });
        }
        return tx.productImage.create({
          data: {
            id: randomUUID(),
            businessId: ctx.businessId,
            productId,
            publicId: dto.publicId,
            secureUrl,
            version: dto.version ?? null,
            width: dto.width ?? null,
            height: dto.height ?? null,
            format: dto.format ?? null,
            bytes: dto.bytes ?? null,
            position: count,
            isPrimary: makePrimary,
            altText: dto.altText?.trim() || null,
            requestId: dto.requestId,
          },
        });
      });
      return imageJson(created);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
        const again = await this.prisma.productImage.findUnique({
          where: {
            businessId_requestId: { businessId: ctx.businessId, requestId: dto.requestId },
          },
        });
        if (again) return imageJson(again);
      }
      throw e;
    }
  }

  async listImages(ctx: BusinessContext, productId: string) {
    await this.requireProduct(ctx, productId);
    const rows = await this.prisma.productImage.findMany({
      where: { businessId: ctx.businessId, productId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return rows.map(imageJson);
  }

  async patchImage(
    ctx: BusinessContext,
    productId: string,
    imageId: string,
    dto: PatchProductImageDto,
  ) {
    await this.requireProduct(ctx, productId);
    const existing = await this.prisma.productImage.findFirst({
      where: { id: imageId, businessId: ctx.businessId, productId },
    });
    if (!existing) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary === true) {
        await tx.productImage.updateMany({
          where: { businessId: ctx.businessId, productId },
          data: { isPrimary: false },
        });
      }
      return tx.productImage.update({
        where: { id: imageId },
        data: {
          ...(dto.isPrimary !== undefined ? { isPrimary: dto.isPrimary } : {}),
          ...(dto.altText !== undefined
            ? { altText: dto.altText?.trim() || null }
            : {}),
        },
      });
    });
    return imageJson(updated);
  }

  /** Full reorder: array of image ids in desired order, applied atomically. */
  async reorderImages(
    ctx: BusinessContext,
    productId: string,
    imageIds: string[],
  ) {
    await this.requireProduct(ctx, productId);
    const rows = await this.prisma.productImage.findMany({
      where: { businessId: ctx.businessId, productId },
    });
    const known = new Set(rows.map((r) => r.id));
    if (imageIds.length !== rows.length || !imageIds.every((id) => known.has(id))) {
      throw new AppError(
        ERROR_CODES.VALIDATION,
        "El orden debe incluir todas las imágenes una vez.",
      );
    }
    await this.prisma.$transaction(
      imageIds.map((id, position) =>
        this.prisma.productImage.update({ where: { id }, data: { position } }),
      ),
    );
    const ordered = await this.prisma.productImage.findMany({
      where: { businessId: ctx.businessId, productId },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    });
    return ordered.map(imageJson);
  }

  /**
   * Delete: destroy the Cloudinary asset first (server-side, secret stays
   * here), then remove the row. A Cloudinary 404 still deletes the row so
   * retries converge; other Cloudinary failures abort with 500 and the row
   * is kept for retry. If no image remains primary, the lowest position
   * is promoted.
   */
  async removeImage(ctx: BusinessContext, productId: string, imageId: string) {
    await this.requireProduct(ctx, productId);
    const existing = await this.prisma.productImage.findFirst({
      where: { id: imageId, businessId: ctx.businessId, productId },
    });
    if (!existing) throw new AppError(ERROR_CODES.NOT_FOUND, MESSAGES.notFound);
    const config = this.config();

    const result = await this.destroyPublicId(config, existing.publicId);
    if (result !== "ok" && result !== "not found") {
      throw new AppError(ERROR_CODES.INTERNAL, "No se pudo eliminar la imagen.");
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.productImage.delete({ where: { id: imageId } });
      if (existing.isPrimary) {
        const next = await tx.productImage.findFirst({
          where: { businessId: ctx.businessId, productId },
          orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        });
        if (next) {
          await tx.productImage.update({
            where: { id: next.id },
            data: { isPrimary: true },
          });
        }
      }
    });
    return { deleted: true as const, id: imageId };
  }

  /**
   * Low-level Cloudinary destroy. Returns the asset `result` string
   * ("ok", "not found", ...). Transport/HTTP/parse failures THROW so
   * single-image callers can keep the DB row for retry; callers that must
   * never fail (business reset) catch per asset in destroyAssets.
   */
  private async destroyPublicId(
    config: CloudinaryConfig,
    publicId: string,
  ): Promise<string> {
    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signUploadParams(
      { public_id: publicId, timestamp },
      config.apiSecret,
    );
    const body = new URLSearchParams({
      public_id: publicId,
      api_key: config.apiKey,
      timestamp: String(timestamp),
      signature,
      invalidate: "true",
    });
    let destroyRes: Response;
    try {
      destroyRes = await this.fetchImpl(
        `https://api.cloudinary.com/v1_1/${config.cloudName}/image/destroy`,
        { method: "POST", body },
      );
    } catch {
      throw new AppError(ERROR_CODES.INTERNAL, "No se pudo eliminar la imagen.");
    }
    if (destroyRes.status === 404) return "not found";
    if (destroyRes.status !== 200) {
      throw new AppError(ERROR_CODES.INTERNAL, "No se pudo eliminar la imagen.");
    }
    let destroyBody: unknown = null;
    try {
      destroyBody = await destroyRes.json();
    } catch {
      throw new AppError(ERROR_CODES.INTERNAL, "No se pudo eliminar la imagen.");
    }
    const result =
      typeof destroyBody === "object" && destroyBody !== null
        ? String((destroyBody as Record<string, unknown>).result ?? "")
        : "";
    if (result !== "ok" && result !== "not found") {
      throw new AppError(ERROR_CODES.INTERNAL, "No se pudo eliminar la imagen.");
    }
    return result;
  }

  /**
   * B1.1: best-effort delete of a REPLACED/REMOVED business logo. Runs only
   * after the business row update has committed. NEVER throws: errors are
   * logged and swallowed. Skips (returns false) when Cloudinary is not
   * configured or when the public_id is not inside
   * `dulcecalle/{businessId}/branding/logo/` (never touches other assets).
   */
  async destroyReplacedLogo(
    businessId: string,
    oldPublicId: string | null | undefined,
  ): Promise<boolean> {
    if (!oldPublicId) return false;
    const parsed = parseLogoPublicId(oldPublicId);
    if (!parsed || parsed.businessId !== businessId) {
      this.logger.warn(`logo cleanup skipped: public_id outside the business logo folder (business=${businessId})`);
      return false;
    }
    const config = readCloudinaryConfig();
    if (!config) return false;
    try {
      await this.destroyPublicId(config, oldPublicId.trim());
      return true;
    } catch (e) {
      this.logger.warn(
        `logo cleanup failed (business=${businessId}): ${e instanceof Error ? e.message : "unknown error"}`,
      );
      return false;
    }
  }

  /**
   * Best-effort bulk destroy for business reset. NEVER throws: the DB rows
   * are already gone when this runs, so a failed destroy leaves an inert
   * orphan (no references to it), never a broken product. Assets whose
   * publicId does not belong to this business are skipped, never touched.
   */
  async destroyAssets(
    businessId: string,
    publicIds: string[],
  ): Promise<{ destroyed: number; failed: number }> {
    const config = readCloudinaryConfig();
    if (!config) return { destroyed: 0, failed: 0 };
    let destroyed = 0;
    let failed = 0;
    for (const publicId of publicIds) {
      const parsed = parseImagePublicId(publicId);
      if (!parsed || parsed.businessId !== businessId) {
        failed += 1;
        continue;
      }
      try {
        await this.destroyPublicId(config, publicId);
        destroyed += 1;
      } catch {
        failed += 1;
      }
    }
    return { destroyed, failed };
  }
}
