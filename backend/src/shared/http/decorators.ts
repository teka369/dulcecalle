import { SetMetadata } from "@nestjs/common";
import type { ModeFeature as BusinessModeFeature } from "../mode-policy";

export const IS_PUBLIC = "isPublic";
export const Public = () => SetMetadata(IS_PUBLIC, true);

export const SKIP_BUSINESS = "skipBusiness";
export const SkipBusiness = () => SetMetadata(SKIP_BUSINESS, true);

export const MODE_FEATURE_KEY = "modeFeature";
/** B3 — the route needs this feature in the active business mode (ModeGuard). */
export const ModeFeature = (feature: BusinessModeFeature) => SetMetadata(MODE_FEATURE_KEY, feature);

export const ROLES_KEY = "roles";
export const Roles = (...roles: Array<"owner" | "staff">) =>
  SetMetadata(ROLES_KEY, roles);
