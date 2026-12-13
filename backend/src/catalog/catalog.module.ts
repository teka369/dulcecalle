import { Module } from "@nestjs/common";
import { CatalogController } from "./catalog.controller";
import { CatalogService } from "./catalog.service";
import { MediaController } from "./media.controller";
import { VariantsController } from "./variants.controller";
import { VariantsService } from "./variants.service";
import { CLOUDINARY_FETCH, MediaService } from "./media.service";

@Module({
  controllers: [CatalogController, MediaController, VariantsController],
  providers: [
    CatalogService,
    VariantsService,
    MediaService,
    { provide: CLOUDINARY_FETCH, useValue: fetch },
  ],
  exports: [CatalogService, MediaService],
})
export class CatalogModule {}
