import { Module } from "@nestjs/common";
import { BusinessGuard } from "./business.guard";
import { RolesGuard } from "./roles.guard";
import { ModeGuard } from "./mode.guard";

@Module({
  providers: [BusinessGuard, RolesGuard, ModeGuard],
  exports: [BusinessGuard, RolesGuard, ModeGuard],
})
export class TenancyModule {}
