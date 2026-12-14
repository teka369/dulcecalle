import { Module } from "@nestjs/common";
import { IncomeEntriesController, IncomeStatsController, TaxRatesController } from "./income.controller";
import { IncomeService } from "./income.service";

/** B7 — libreta de ingresos (ledger mode only). */
@Module({
  controllers: [IncomeEntriesController, IncomeStatsController, TaxRatesController],
  providers: [IncomeService],
})
export class IncomeModule {}
