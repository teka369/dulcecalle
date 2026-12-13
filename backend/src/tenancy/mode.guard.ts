import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { MODE_FEATURE_KEY } from "../shared/http/decorators";
import { assertModeAllows, type ModeFeature } from "../shared/mode-policy";
import type { BusinessContext } from "../identity/auth.types";

/** B3 — rejects routes marked @ModeFeature(...) when the active business mode lacks it. */
@Injectable()
export class ModeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const feature = this.reflector.getAllAndOverride<ModeFeature | undefined>(MODE_FEATURE_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!feature) return true;
    const req = ctx.switchToHttp().getRequest<{ business?: BusinessContext }>();
    if (!req.business) return true;
    assertModeAllows(req.business.mode, feature);
    return true;
  }
}
