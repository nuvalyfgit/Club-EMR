// CSV exports for the club panel (RD-2): members, visits, invoices, payments,
// day close and dues. The same filters as the pages they come from.
// A bulk download of personal data, so it needs the page's own permission and
// reports:read (managers), and every export is written to the audit trail.
import { can, getClinicSession } from "@/lib/auth/clinic-session";
import type { Permission } from "@/lib/access/permissions";
import { recordAudit } from "@/lib/audit";
import { CSV_MAX_ROWS, csvFileName, csvResponse, toCsv } from "@/lib/csv";
import { requestMetaFrom } from "@/lib/request";
import { addDaysToDateString, isValidDateString } from "@/lib/time";
import { listMembers, type MemberListFilter, type MemberListSort } from "@/features/members/members.service";
import { listVisits, type VisitFilter } from "@/features/attendance/attendance.service";
import { MEMBER_STATUS_LABELS, VISIT_CLOSED_LABELS, visitBillingLabel } from "@/features/attendance/visit-labels";
import { dayClose, duesByMember, listInvoices, recentPayments } from "@/features/billing/billing.service";
import { balanceDue, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { dayRange } from "@/features/club/day-range";
import { withClub } from "@/features/club/page-data";

export const dynamic = "force-dynamic";

const KINDS: Record<string, Permission> = {
  members: "members:read",
  visits: "attendance:read",
  invoices: "billing:read",
  payments: "billing:read",
  dayclose: "billing:read",
  dues: "billing:read",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BILLING = ["covered", "to_bill", "billed", "free_trial", "waived"] as const;
const PACKAGES = ["active", "ending", "ended", "none", "pending"] as const;
const SORTS = ["newest", "name", "last_visit", "ends"] as const;
const IDLE = [7, 14, 30, 60] as const;

/** Instants as the club's local wall time, as people read them: 2026-12-11 18:05. */
function localStamp(value: Date | null, timeZone: string): string {
  if (!value) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(value)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const state = await getClinicSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx = state.ctx;
  const { kind } = await params;
  const permission = KINDS[kind];
  if (!permission) return new Response("Not found", { status: 404 });
  if (!can(ctx, permission) || !can(ctx, "reports:read")) return new Response("Forbidden", { status: 403 });

  const sp = new URL(request.url).searchParams;
  const get = (k: string) => sp.get(k)?.trim() || undefined;

  const result = await withClub(ctx, async (tx, { club, rules, today }) => {
    const tz = club.timezone;
    const to = get("to") && isValidDateString(get("to")!) && get("to")! <= today ? get("to")! : today;
    let from = get("from") && isValidDateString(get("from")!) ? get("from")! : to;
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    const range = dayRange(from, to, tz);
    const stamp = (d: Date | null) => localStamp(d, tz);
    let csv: string;
    let rows: number;
    let name: string[];
    const filters: Record<string, string | undefined> = {};

    switch (kind) {
      case "members": {
        const status = ["active", "inactive", "blocked"].includes(get("status") ?? "") ? get("status") : undefined;
        const filter: MemberListFilter = {
          package: PACKAGES.find((p) => p === get("package")),
          owes: get("owes") === "1" || undefined,
          inside: get("inside") === "1" || undefined,
          idleDays: IDLE.find((d) => String(d) === get("idle")),
        };
        const sort: MemberListSort = SORTS.find((s) => s === get("sort")) ?? "newest";
        const q = get("q")?.slice(0, 80);
        Object.assign(filters, { q, status, package: filter.package, owes: get("owes"), inside: get("inside"), idle: get("idle"), sort });
        const list = await listMembers(tx, { q, status, limit: CSV_MAX_ROWS + 1, offset: 0, today: dayRange(today, today, tz), todayDate: today, filter, sort, endingDays: rules["alerts.expiryDays"] });
        rows = list.rows.length;
        name = ["members", today];
        csv = toCsv(
          [
            { header: "Member ID", value: (m) => m.memberCode },
            { header: "Name", value: (m) => m.fullName },
            { header: "Mobile", value: (m) => m.mobile },
            { header: "Status", value: (m) => MEMBER_STATUS_LABELS[m.status] ?? m.status },
            { header: "Joined", value: (m) => stamp(m.createdAt).slice(0, 10) },
            { header: "Package", value: (m) => m.packageName },
            { header: "Package ends", value: (m) => m.endsOn },
            { header: "Visits left", value: (m) => m.remaining },
            { header: "Visits in all", value: (m) => m.visitsTotal },
            { header: "Last visit", value: (m) => stamp(m.lastVisitAt) },
            { header: "Inside now", value: (m) => (m.inside ? "Yes" : "") },
          ],
          list.rows,
        );
        break;
      }
      case "visits": {
        const filter: VisitFilter = {
          memberId: get("member") && UUID.test(get("member")!) ? get("member") : undefined,
          billing: BILLING.find((b) => b === get("billing")),
          source: get("source") === "member" || get("source") === "reception" ? (get("source") as "member" | "reception") : undefined,
          state: get("state") === "open" || get("state") === "closed" ? (get("state") as "open" | "closed") : undefined,
        };
        Object.assign(filters, { from, to, ...filter });
        const list = await listVisits(tx, range, filter, CSV_MAX_ROWS + 1, 0);
        rows = list.length;
        name = ["visits", from, to];
        csv = toCsv(
          [
            { header: "Checked in", value: (v) => stamp(v.checkInAt) },
            { header: "Checked out", value: (v) => stamp(v.checkOutAt) },
            { header: "Minutes", value: (v) => v.durationMinutes },
            { header: "Member ID", value: (v) => v.memberCode },
            { header: "Name", value: (v) => v.fullName },
            { header: "Billing", value: (v) => visitBillingLabel(v.billingStatus) },
            { header: "Checked in by", value: (v) => (v.checkInSource === "member" ? "Member" : "Reception") },
            { header: "Closed", value: (v) => (v.status === "open" ? "Inside" : v.closedReason ? (VISIT_CLOSED_LABELS[v.closedReason] ?? v.closedReason) : "") },
            { header: "Reversed", value: (v) => (v.reversedAt ? `Yes: ${v.reverseReason ?? ""}` : "") },
          ],
          list,
        );
        break;
      }
      case "invoices": {
        const memberId = get("member") && UUID.test(get("member")!) ? get("member") : undefined;
        const search = get("q")?.slice(0, 80);
        Object.assign(filters, { from, to, q: search, member: memberId });
        const list = await listInvoices(tx, { ...range, search, memberId, limit: CSV_MAX_ROWS + 1, offset: 0 });
        rows = list.length;
        name = ["invoices", from, to];
        csv = toCsv(
          [
            { header: "Invoice", value: (i) => i.number },
            { header: "Issued", value: (i) => stamp(i.issuedAt) },
            { header: "Member ID", value: (i) => i.memberCode },
            { header: "Name", value: (i) => i.memberName },
            { header: "For", value: (i) => i.description },
            { header: "Subtotal", value: (i) => i.subtotal },
            { header: "Discount", value: (i) => i.discount },
            { header: "Tax", value: (i) => i.taxAmount },
            { header: "Total", value: (i) => i.total },
            { header: "Paid", value: (i) => i.amountPaid },
            { header: "Written off", value: (i) => i.writtenOff },
            { header: "Owed", value: (i) => (i.status === "void" ? "0.00" : balanceDue(i)) },
            { header: "Due by", value: (i) => i.dueOn },
            { header: "Status", value: (i) => PAYMENT_STATUS_LABELS[paymentStatus(i)] },
          ],
          list,
        );
        break;
      }
      case "payments": {
        const staffId = get("staff") && UUID.test(get("staff")!) ? get("staff") : undefined;
        const method = get("method") && /^[a-z_]{2,20}$/.test(get("method")!) ? get("method") : undefined;
        Object.assign(filters, { from, to, staff: staffId, method });
        const list = await recentPayments(tx, { ...range, staffId, method, limit: CSV_MAX_ROWS + 1, offset: 0 });
        rows = list.length;
        name = ["payments", from, to];
        csv = toCsv(
          [
            { header: "Received", value: (p) => stamp(p.receivedAt) },
            { header: "Kind", value: (p) => (p.kind === "refund" ? "Refund" : "Payment") },
            { header: "Amount", value: (p) => (p.kind === "refund" ? `-${p.amount}` : p.amount) },
            { header: "Method", value: (p) => METHOD_LABELS[p.method] ?? p.method },
            { header: "Reference", value: (p) => p.reference },
            { header: "Invoice", value: (p) => p.invoiceNumber },
            { header: "Member ID", value: (p) => p.memberCode },
            { header: "Name", value: (p) => p.memberName },
            { header: "Received by", value: (p) => p.receivedByName },
            { header: "Note", value: (p) => p.note },
          ],
          list,
        );
        break;
      }
      case "dayclose": {
        Object.assign(filters, { from, to });
        const close = await dayClose(tx, range);
        const flat = close.flatMap((s) => s.methods.map((m) => ({ staff: s.name, ...m })));
        rows = flat.length;
        name = ["day-close", from, to];
        csv = toCsv(
          [
            { header: "Received by", value: (r) => r.staff },
            { header: "Method", value: (r) => METHOD_LABELS[r.method] ?? r.method },
            { header: "Payments", value: (r) => r.count },
            { header: "Received", value: (r) => r.received },
            { header: "Refunded", value: (r) => r.refunded },
            { header: "Net", value: (r) => r.net },
          ],
          flat,
        );
        break;
      }
      default: {
        // dues: as of today, not a date range.
        const q = get("q")?.slice(0, 80);
        Object.assign(filters, { q });
        const list = await duesByMember(tx, today, { q, limit: CSV_MAX_ROWS + 1, offset: 0 });
        rows = list.rows.length;
        name = ["dues", today];
        csv = toCsv(
          [
            { header: "Member ID", value: (d) => d.memberCode },
            { header: "Name", value: (d) => d.memberName },
            { header: "Mobile", value: (d) => d.memberMobile },
            { header: "Owed", value: (d) => d.owed },
            { header: "Overdue", value: (d) => d.overdue },
            { header: "Open invoices", value: (d) => d.numbers.join(" ") },
            { header: "Due by", value: (d) => d.firstDue },
          ],
          list.rows,
        );
      }
    }

    await recordAudit(tx, {
      clinicId: ctx.clinicId,
      actorUserId: ctx.userId,
      action: "DATA_EXPORTED",
      targetType: "export",
      targetId: null,
      details: { kind, rows: Math.min(rows, CSV_MAX_ROWS), filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) },
      meta: requestMetaFrom(request),
    });
    return { csv, fileName: csvFileName(club.displayName, ...name) };
  });

  return csvResponse(result.fileName, result.csv);
}
