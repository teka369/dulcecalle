import { Module } from "@nestjs/common";
import { BusinessDataController } from "./business-data.controller";
import { BusinessDataService } from "./business-data.service";
import { BusinessConfigController } from "./business-config.controller";
import { BusinessConfigService } from "./business-config.service";
import { CatalogModule } from "../catalog/catalog.module";

@Module({
  imports: [CatalogModule],
  controllers: [BusinessDataController, BusinessConfigController],
  providers: [BusinessDataService, BusinessConfigService],
})
export class BusinessModule {}
