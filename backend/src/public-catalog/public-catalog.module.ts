import { Module } from "@nestjs/common";
import {
  BusinessPublicCatalogController,
  PublicCatalogController,
} from "./public-catalog.controller";
import { PublicCatalogService } from "./public-catalog.service";

@Module({
  controllers: [BusinessPublicCatalogController, PublicCatalogController],
  providers: [PublicCatalogService],
})
export class PublicCatalogModule {}
