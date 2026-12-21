import { Module } from "@nestjs/common";
import { AuthSessionService } from "./auth-sessions";
import { IdentityController } from "./identity.controller";
import { IdentityService } from "./identity.service";
import { MailService } from "./mail.service";
import { PlatformAdminGuard } from "./platform-admin.guard";
import { RegistrationController } from "./registration.controller";
import { RegistrationService } from "./registration.service";
import { PlatformAdminController } from "./platform-admin.controller";
import { PlatformAdminService } from "./platform-admin.service";

@Module({
  controllers: [IdentityController, RegistrationController, PlatformAdminController],
  providers: [
    IdentityService,
    AuthSessionService,
    RegistrationService,
    MailService,
    PlatformAdminGuard,
    PlatformAdminService,
  ],
  exports: [IdentityService, RegistrationService, MailService],
})
export class IdentityModule {}
