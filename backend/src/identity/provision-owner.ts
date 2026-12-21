import { randomUUID } from "crypto";
import type { BusinessMode, Prisma } from "@prisma/client";
import { DEFAULT_TZ } from "../shared/clock";
import { AppError, ERROR_CODES, MESSAGES } from "../shared/errors";
import { DEFAULT_THEME_PALETTE, type ThemePaletteId } from "../shared/theme-palette";

type Writer = Prisma.TransactionClient;

export type OwnerAccountInput = {
  email: string;
  passwordHash: string;
  businessName: string;
  mode?: BusinessMode;
  themePalette?: ThemePaletteId;
  timezone?: string;
  contactPhone?: string | null;
  /** New businesses get the DB default ('SG'). Only legacy fixtures pass 'DC'. */
  docPrefix?: string;
};

/**
 * Creates user + business (with its config: mode, timezone, phone, doc
 * prefix, configured_at) + owner membership. Call it inside ONE transaction:
 * there is never a business without config or without its owner. Does not
 * check registration state.
 */
export async function createOwnerAccount(db: Writer, input: OwnerAccountInput) {
  const name = input.businessName.trim();
  if (!name) throw new AppError(ERROR_CODES.VALIDATION, MESSAGES.emptyName);
  const userId = randomUUID();
  const businessId = randomUUID();
  const timezone = input.timezone?.trim() || DEFAULT_TZ;
  const now = new Date();
  await db.user.create({
    data: { id: userId, email: input.email, passwordHash: input.passwordHash },
  });
  const business = await db.business.create({
    data: {
      id: businessId,
      name,
      timezone,
      mode: input.mode ?? "candy",
      themePalette: input.themePalette ?? DEFAULT_THEME_PALETTE,
      contactPhone: input.contactPhone?.trim() || null,
      ...(input.docPrefix ? { docPrefix: input.docPrefix } : {}),
      modesConfig: {},
      configuredAt: now,
    },
  });
  await db.businessMembership.create({
    data: {
      id: randomUUID(),
      businessId,
      userId,
      role: "owner",
    },
  });
  return { userId, businessId, name, timezone, mode: business.mode, themePalette: business.themePalette, docPrefix: business.docPrefix };
}
