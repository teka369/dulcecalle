import { Module } from "@nestjs/common";
import { LayawaysController } from "./layaways.controller";
import { LayawaysService } from "./layaways.service";

/** B5 — apartados (fashion only). */
@Module({
  controllers: [LayawaysController],
  providers: [LayawaysService],
})
export class LayawaysModule {}
