import { Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "crypto";
import { Prisma } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { MediaService } from "../catalog/media.service";
import { asCop, copToJson } from "../shared/money";
import type { BusinessContext } from "../identity/auth.types";

export type ExportedProduct = {
  id: string;
  name: string;
  category: string;
  price: number;
  avgCost: number;
  stock: number;
  lowStockAt: number;
  sellable: boolean;
  kind: "standard" | "combo";
  archivedAt: Date | null;
  createdAt: Date;
};

export type ImportedProductInput = {
  id?: string;
  name: string;
  category?: string;
  price: number;
  avgCost?: number;
  stock?: number;
  lowStockAt?: number;
  sellable?: boolean;
  kind?: "standard" | "combo";
  archivedAt?: Date | string | null;
};

/**
 * Destructive business data reset. Deletes every business-scoped
 * operational row of the current business inside one transaction.
 * Never touches users, memberships, the business itself, or other tenants.
 * The schema has no ON DELETE cascades, so children are removed first in
 * FK-safe order (productImages and preparations before products: the FKs
 * are RESTRICT to protect history, and the reset honors them instead of
 * weakening them).
 * Re-running on an empty business is a harmless no-op.
 *
 * Cloudinary is NOT part of the DB transaction (no distributed
 * transactions): after a successful commit, assets are destroyed
 * best-effort. A failed destroy leaves an inert orphan (no DB row
 * references it), never a broken product, and never fails the reset.
 */
@Injectable()
export class BusinessDataService {
  private readonly log = new Logger("BusinessData");

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  async exportData(ctx: BusinessContext): Promise<{ products: ExportedProduct[] }> {
    const products = await this.prisma.product.findMany({
      where: { businessId: ctx.businessId },
      orderBy: { createdAt: "asc" },
    });
    return {
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        price: copToJson(p.price),
        avgCost: copToJson(p.avgCost),
        stock: p.stock,
        lowStockAt: p.lowStockAt,
        sellable: p.sellable,
        kind: p.kind,
        archivedAt: p.archivedAt,
        createdAt: p.createdAt,
      })),
    };
  }

  async importData(
    ctx: BusinessContext,
    backup: { products?: ReadonlyArray<ImportedProductInput> },
  ): Promise<{ products: ExportedProduct[] }> {
    const items = backup.products ?? [];
    const created = await this.prisma.$transaction(async (tx) => {
      const out = [];
      for (const p of items) {
        const kind: "standard" | "combo" = p.kind === "combo" ? "combo" : "standard";
        const sellable = kind === "combo" ? false : Boolean(p.sellable ?? true);
        const row = await tx.product.create({
          data: {
            id: p.id ?? randomUUID(),
            businessId: ctx.businessId,
            name: p.name.trim() || "Producto",
            category: (p.category ?? "General").trim() || "General",
            price: asCop(p.price ?? 0),
            avgCost: asCop(p.avgCost ?? 0),
            stock: p.stock ?? 0,
            lowStockAt: p.lowStockAt ?? 5,
            sellable,
            kind,
            archivedAt:
              p.archivedAt == null
                ? null
                : p.archivedAt instanceof Date
                  ? p.archivedAt
                  : new Date(p.archivedAt),
          },
        });
        out.push(row);
      }
      return out;
    });
    return {
      products: created.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        price: copToJson(p.price),
        avgCost: copToJson(p.avgCost),
        stock: p.stock,
        lowStockAt: p.lowStockAt,
        sellable: p.sellable,
        kind: p.kind,
        archivedAt: p.archivedAt,
        createdAt: p.createdAt,
      })),
    };
  }

  async resetData(ctx: BusinessContext): Promise<{
    deleted: Record<string, number>;
    deletedCustomerIds: string[];
    cloudinary: { destroyed: number; failed: number };
  }> {
    const deleted: Record<string, number> = {};
    const wipe = async (
      tx: Prisma.TransactionClient,
      key: string,
      run: (where: { businessId: string }) => Promise<{ count: number }>,
    ): Promise<void> => {
      const result = await run({ businessId: ctx.businessId });
      deleted[key] = result.count;
    };

    const doomed = await this.prisma.$transaction(async (tx) => {
      // Capture portal customer ids first: the frontend needs them to
      // invalidate exactly these ledger snapshots (they carry no businessId).
      const customers = await tx.customer.findMany({
        where: { businessId: ctx.businessId },
        select: { id: true },
      });
      // C04 — allocations reference sales, initial debts and customers: first.
      await wipe(tx, "debtAllocations", (where) => tx.debtAllocation.deleteMany({ where }));
      // B7 — libreta de ingresos: tax snapshots → entries (reversals/corrections point at entries) → rates.
      await wipe(tx, "incomeEntryTaxes", (where) => tx.incomeEntryTax.deleteMany({ where }));
      // (the self references are NO ACTION, checked at the end of the statement: one delete drops them all)
      await wipe(tx, "incomeEntries", (where) => tx.incomeEntry.deleteMany({ where }));
      await wipe(tx, "taxRates", (where) => tx.taxRate.deleteMany({ where }));
      // B5 — apartados reference sales, customers, products and variants: first.
      await wipe(tx, "layawayEvents", (where) => tx.layawayEvent.deleteMany({ where }));
      await wipe(tx, "layawayPayments", (where) => tx.layawayPayment.deleteMany({ where }));
      await wipe(tx, "layawayLines", (where) => tx.layawayLine.deleteMany({ where }));
      await wipe(tx, "layaways", (where) => tx.layaway.deleteMany({ where }));
      // C07 — reversals are never deleted except by this business wipe.
      await wipe(tx, "reversals", (where) => tx.reversal.deleteMany({ where }));
      await wipe(tx, "saleReturnLines", (where) => tx.saleReturnLine.deleteMany({ where }));
      await wipe(tx, "saleReturnRefunds", (where) => tx.saleReturnRefund.deleteMany({ where }));
      await wipe(tx, "saleReturns", (where) => tx.saleReturn.deleteMany({ where }));
      await wipe(tx, "saleLines", (where) => tx.saleLine.deleteMany({ where }));
      await wipe(tx, "sales", (where) => tx.sale.deleteMany({ where }));
      await wipe(tx, "customerPayments", (where) => tx.customerPayment.deleteMany({ where }));
      await wipe(tx, "initialDebts", (where) => tx.initialDebt.deleteMany({ where }));
      await wipe(tx, "stockMoves", (where) => tx.stockMove.deleteMany({ where }));
      await wipe(tx, "cashMoves", (where) => tx.cashMove.deleteMany({ where }));
      await wipe(tx, "cashCarries", (where) => tx.cashCarry.deleteMany({ where }));
      await wipe(tx, "cashSessions", (where) => tx.cashSession.deleteMany({ where }));
      await wipe(tx, "authSessions", (where) => tx.authSession.deleteMany({ where: { ...where, kind: "customer" } }));
      await wipe(tx, "expenses", (where) => tx.expense.deleteMany({ where }));
      await wipe(tx, "customers", (where) => tx.customer.deleteMany({ where }));
      await wipe(tx, "suppliers", (where) => tx.supplier.deleteMany({ where }));
      // Collect asset ids BEFORE deleting: post-commit Cloudinary cleanup
      // needs them and the rows will be gone. FK-safe order: images first.
      const images = await tx.productImage.findMany({
        where: { businessId: ctx.businessId },
        select: { publicId: true },
      });
      await wipe(tx, "productImages", (where) => tx.productImage.deleteMany({ where }));
      await wipe(tx, "preparations", (where) => tx.preparation.deleteMany({ where }));
      // B4 — variants after the lines/moves that reference them, before products.
      await wipe(tx, "productVariants", (where) => tx.productVariant.deleteMany({ where }));
      await wipe(tx, "products", (where) => tx.product.deleteMany({ where }));
      await wipe(tx, "settings", (where) => tx.setting.deleteMany({ where }));
      await wipe(tx, "importIdMap", (where) => tx.importIdMap.deleteMany({ where }));
      return {
        customerIds: customers.map((c) => c.id),
        publicIds: images.map((i) => i.publicId),
      };
    });

    let cloudinary = { destroyed: 0, failed: 0 };
    if (doomed.publicIds.length > 0) {
      try {
        cloudinary = await this.media.destroyAssets(ctx.businessId, doomed.publicIds);
      } catch (e) {
        this.log.warn(
          `reset cloudinary cleanup failed: business=${ctx.businessId} assets=${doomed.publicIds.length} error=${e instanceof Error ? e.message : "unknown"}`,
        );
      }
      if (cloudinary.failed > 0) {
        this.log.warn(
          `reset cloudinary orphans: business=${ctx.businessId} destroyed=${cloudinary.destroyed} failed=${cloudinary.failed}`,
        );
      }
    }

    return { deleted, deletedCustomerIds: doomed.customerIds, cloudinary };
  }
}
