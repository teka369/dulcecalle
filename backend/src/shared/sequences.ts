import type { Prisma } from "@prisma/client";

/**
 * C09 §3.1 — per-business human numbers (decisions 5, 13, 26). One row per
 * (business, kind) in `business_sequences`; `next` is the number the next
 * row gets. Always called inside the transaction that creates the row: the
 * upsert takes the row lock, so concurrent creators serialize, and a rollback
 * undoes the bump (no gaps, I-C6). Never reset (a business wipe keeps them).
 */
export type SequenceKind = "sale" | "payment" | "reversal" | "adjustment" | "return" | "imputation" | "layaway" | "income";

/**
 * B2 — the business letters (businesses.doc_prefix) go in front: DC-P-000001
 * for the businesses that existed before B2, SG-P-000001 for new ones.
 */
const KIND_MARK: Record<SequenceKind, string> = {
  sale: "",
  payment: "P-",
  reversal: "R-",
  adjustment: "A-",
  return: "D-",
  // C09-PR3.1 — saldo a favor applied with no parent operation (credit/apply).
  imputation: "I-",
  // B5 — apartados (SG-AP-0001), own counter.
  layaway: "AP-",
  // B7 — libreta de ingresos (SG-IN-000001), own counter.
  income: "IN-",
};

/**
 * B2 — prefix of rows created before B2 (sales.doc_prefix / customer_payments.doc_prefix
 * are NULL there). Their numbers never change, whatever the business prefix is now.
 */
export const LEGACY_DOC_PREFIX = "DC";

/** B2 — the business prefix for a row being created now (inside its transaction). */
export async function businessDocPrefix(tx: Prisma.TransactionClient, businessId: string): Promise<string> {
  const row = await tx.business.findUnique({ where: { id: businessId }, select: { docPrefix: true } });
  return row?.docPrefix ?? LEGACY_DOC_PREFIX;
}

export async function nextNumber(tx: Prisma.TransactionClient, businessId: string, kind: SequenceKind): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ n: bigint }>>`
    INSERT INTO business_sequences (business_id, kind, next, updated_at)
    VALUES (${businessId}::uuid, ${kind}::"SequenceKind", 2, NOW())
    ON CONFLICT (business_id, kind) DO UPDATE SET next = business_sequences.next + 1, updated_at = NOW()
    RETURNING next - 1 AS n
  `;
  return Number(rows[0]!.n);
}

/**
 * DC-000125 / DC-P-000045 / SG-R-000001 / DC-I-000001 … (6 digits, more if it ever grows).
 * `prefix` is the one frozen on the row (NULL/absent → legacy DC).
 */
export function formatNumber(kind: SequenceKind, n: number | null | undefined, prefix?: string | null): string | null {
  if (n == null) return null;
  // B5 — apartados use 4 digits like customer codes (DC-AP-0001 / SG-AP-0001).
  // B7 — libreta entries too (DC-IN-0001 / SG-IN-0001), same pattern as apartados.
  const width = kind === "layaway" || kind === "income" ? 4 : 6;
  return `${prefix || LEGACY_DOC_PREFIX}-${KIND_MARK[kind]}${String(n).padStart(width, "0")}`;
}
