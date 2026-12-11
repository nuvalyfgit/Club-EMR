import "server-only";

// Head-office finance reads for one club (AD-10): refunds, voided invoices
// and the GST summary of a period. Run inside the club's RLS scope.
import { and, desc, eq, gte, inArray, lt, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { toMinor } from "@/lib/money";
import { admins, auditEvents, invoices, members, payments, users, visitSessions } from "@/lib/db/schema";

/** Refunds given in a range, newest first. */
export async function refundsInRange(tx: Tx, range: { from: Date; to: Date }, limit = 200) {
  const rows = await tx
    .select({
      id: payments.id,
      amount: payments.amount,
      method: payments.method,
      note: payments.note,
      at: payments.receivedAt,
      invoiceNumber: invoices.number,
      memberId: payments.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
      staffFirst: users.firstName,
      staffLast: users.lastName,
    })
    .from(payments)
    .innerJoin(invoices, eq(invoices.id, payments.invoiceId))
    .innerJoin(members, eq(members.id, payments.memberId))
    .leftJoin(users, eq(users.id, payments.receivedBy))
    .where(and(eq(payments.kind, "refund"), gte(payments.receivedAt, range.from), lt(payments.receivedAt, range.to)))
    .orderBy(desc(payments.receivedAt))
    .limit(limit);
  return rows.map(({ staffFirst, staffLast, ...r }) => ({ ...r, by: staffFirst ? `${staffFirst} ${staffLast ?? ""}`.trim() : "Admin panel" }));
}

/** Invoices voided in a range, newest first. */
export async function voidsInRange(tx: Tx, range: { from: Date; to: Date }, limit = 200) {
  return tx
    .select({
      id: invoices.id,
      number: invoices.number,
      total: invoices.total,
      reason: invoices.voidReason,
      at: invoices.voidedAt,
      memberId: invoices.memberId,
      memberName: members.fullName,
      memberCode: members.memberCode,
    })
    .from(invoices)
    .innerJoin(members, eq(members.id, invoices.memberId))
    .where(and(eq(invoices.status, "void"), gte(invoices.voidedAt, range.from), lt(invoices.voidedAt, range.to)))
    .orderBy(desc(invoices.voidedAt))
    .limit(limit);
}

/** GST summary of the invoices issued in a range (void ones excluded). */
export async function gstSummary(tx: Tx, range: { from: Date; to: Date }) {
  const [row] = await tx
    .select({
      invoices: sql<number>`count(*)::int`,
      taxed: sql<number>`count(*) filter (where ${invoices.taxAmount} > 0)::int`,
      subtotal: sql<string>`coalesce(sum(${invoices.subtotal}), 0)::numeric(12,2)::text`,
      discount: sql<string>`coalesce(sum(${invoices.discount}), 0)::numeric(12,2)::text`,
      tax: sql<string>`coalesce(sum(${invoices.taxAmount}), 0)::numeric(12,2)::text`,
      total: sql<string>`coalesce(sum(${invoices.total}), 0)::numeric(12,2)::text`,
    })
    .from(invoices)
    .where(and(ne(invoices.status, "void"), gte(invoices.issuedAt, range.from), lt(invoices.issuedAt, range.to)));
  return { invoices: Number(row?.invoices ?? 0), taxed: Number(row?.taxed ?? 0), subtotal: row?.subtotal ?? "0.00", discount: row?.discount ?? "0.00", tax: row?.tax ?? "0.00", total: row?.total ?? "0.00" };
}

/** AD-2: package price changes made from the Admin panel, newest first (from the club's audit trail). */
export async function packagePriceHistory(tx: Tx, limit = 300) {
  const rows = await tx
    .select({ templateKey: auditEvents.targetId, at: auditEvents.createdAt, action: auditEvents.action, details: auditEvents.details, adminName: admins.name })
    .from(auditEvents)
    .leftJoin(admins, and(eq(admins.id, auditEvents.actorUserId), eq(auditEvents.actorType, "admin")))
    .where(and(inArray(auditEvents.action, ["PACKAGE_CREATED", "PACKAGE_UPDATED"]), sql`(${auditEvents.details}->>'price') is not null`))
    .orderBy(desc(auditEvents.createdAt))
    .limit(limit);
  return rows
    .map((r) => {
      const d = (r.details ?? {}) as { price?: unknown; previousPrice?: unknown };
      return { templateKey: r.templateKey, at: r.at, price: String(d.price), previousPrice: typeof d.previousPrice === "string" ? d.previousPrice : null, created: r.action === "PACKAGE_CREATED", by: r.adminName };
    })
    .filter((r) => r.templateKey && (r.created || r.previousPrice === null || toMinor(r.previousPrice) !== toMinor(r.price)));
}

/** AD-15: when the club last saw a member (newest check-in), or null. */
export async function lastCheckInAt(tx: Tx): Promise<Date | null> {
  const [row] = await tx.select({ at: sql<Date | null>`max(${visitSessions.checkInAt})` }).from(visitSessions);
  return row?.at ? new Date(row.at) : null;
}
