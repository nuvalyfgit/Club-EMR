// CSV exports for the Admin panel (RD-2): members, invoices, payments, dues,
// audit and staff, for the selected clubs, with the same filters as the pages.
// A bulk download of personal data: invoices, payments and dues need the
// Finance permission, and every export is written to each club's audit trail
// and to the head-office trail.
import { getAdminSession, type AdminContext } from "@/lib/auth/admin-session";
import { hasAdminPermission, type AdminPermission } from "@/lib/access/admin-permissions";
import { recordAudit, recordOrgAudit } from "@/lib/audit";
import { CSV_MAX_ROWS, csvFileName, csvResponse, toCsv, type CsvColumn } from "@/lib/csv";
import { requestMetaFrom } from "@/lib/request";
import { addDaysToDateString, isValidDateString, todayInTimeZone } from "@/lib/time";
import type { Tx } from "@/lib/db";
import { listMembers, type MemberListFilter } from "@/features/members/members.service";
import { listStaff } from "@/features/staff/staff.service";
import { MEMBER_STATUS_LABELS } from "@/features/attendance/visit-labels";
import { duesByMember, listInvoices, recentPayments } from "@/features/billing/billing.service";
import { balanceDue, METHOD_LABELS, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { parseFilters } from "@/features/audit/audit-rules";
import { dayRange } from "@/features/club/day-range";
import type { ClubScope } from "@/features/club/club-context";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub, inOrg } from "@/features/admin/page-data";
import { clubAuditWindow, orgAuditPage } from "@/features/admin/admin-audit.service";

export const dynamic = "force-dynamic";

const KINDS: Record<string, AdminPermission | null> = { members: null, staff: null, audit: null, invoices: "finance", payments: "finance", dues: "finance" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PACKAGES = ["active", "ending", "ended", "none", "pending"] as const;

/** Instants as local wall time, as people read them: 2026-12-11 18:05. */
function localStamp(value: Date | null | undefined, timeZone: string): string {
  if (!value) return "";
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(value)
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

type Row = Record<string, string | number | null | undefined>;

export async function GET(request: Request, { params }: { params: Promise<{ kind: string }> }) {
  const state = await getAdminSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const ctx: AdminContext = state.ctx;
  if (ctx.mustChangePassword) return new Response("Forbidden", { status: 403 });
  const { kind } = await params;
  if (!(kind in KINDS)) return new Response("Not found", { status: 404 });
  const needs = KINDS[kind];
  if (needs && !hasAdminPermission(ctx, needs)) return new Response("Forbidden", { status: 403 });

  const sp = new URL(request.url).searchParams;
  const get = (k: string) => sp.get(k)?.trim() || undefined;
  const meta = requestMetaFrom(request);
  const orgToday = todayInTimeZone(ctx.orgTimezone);
  const filters: Record<string, string | undefined> = {};

  /** The period from ?from/?to (or ?days), at most a year, ending today at the latest. */
  const period = (today: string) => {
    const to = get("to") && isValidDateString(get("to")!) && get("to")! <= today ? get("to")! : today;
    const days = Number(get("days"));
    let from = get("from") && isValidDateString(get("from")!) ? get("from")! : Number.isInteger(days) && days > 0 ? addDaysToDateString(to, -(days - 1)) : addDaysToDateString(to, -29);
    if (from > to) from = to;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    return { from, to };
  };

  // Head-office audit trail: not per club.
  if (kind === "audit" && get("view") !== "clubs") {
    const f = parseFilters(Object.fromEntries(sp.entries()), orgToday, addDaysToDateString);
    const range = dayRange(f.from, f.to, ctx.orgTimezone);
    const clubName = new Map(ctx.clubs.map((c) => [c.id, c.name]));
    const clubId = get("club") && clubName.has(get("club")!) ? get("club") : undefined;
    const csv = await inOrg(ctx, async (tx) => {
      const page = await orgAuditPage(tx, range, { adminId: f.actorId, action: f.action, outcome: f.outcome, clubId }, { offset: 0, limit: CSV_MAX_ROWS + 1 }, (id) => clubName.get(id));
      await recordOrgAudit(tx, { organizationId: ctx.organizationId, adminId: ctx.id, action: "DATA_EXPORTED", targetType: "export", details: { kind: "audit", view: "org", rows: Math.min(page.rows.length, CSV_MAX_ROWS), from: f.from, to: f.to }, meta });
      return toCsv(
        [
          { header: "When", value: (r) => localStamp(r.createdAt, ctx.orgTimezone) },
          { header: "Club", value: (r) => r.club },
          { header: "Who", value: (r) => r.actorName },
          { header: "Action", value: (r) => r.action },
          { header: "Outcome", value: (r) => r.outcome },
          { header: "Details", value: (r) => (r.details ? JSON.stringify(r.details) : "") },
          { header: "IP address", value: (r) => r.ipAddress },
        ],
        page.rows,
      );
    });
    return csvResponse(csvFileName(ctx.orgCode, "head-office-audit", f.from, f.to), csv);
  }

  const clubs = await selectedClubs(ctx, get("clubs"));
  if (clubs.length === 0) return new Response("No clubs selected", { status: 400 });

  type Built = { columns: CsvColumn<Row>[]; rows: Row[]; name: string[] };
  const build = async (tx: Tx, scope: ClubScope): Promise<Built> => {
    const { club, today, rules } = scope;
    const tz = club.timezone;
    const stamp = (d: Date | null | undefined) => localStamp(d, tz);
    switch (kind) {
      case "members": {
        const status = get("status") && get("status")! in MEMBER_STATUS_LABELS ? get("status") : undefined;
        const filter: MemberListFilter = { package: PACKAGES.find((p) => p === get("package")), owes: get("owes") === "1" || undefined };
        const q = get("q")?.slice(0, 100);
        Object.assign(filters, { q, status, package: filter.package, owes: get("owes") });
        const list = await listMembers(tx, { q, status, limit: CSV_MAX_ROWS + 1, offset: 0, today: dayRange(today, today, tz), todayDate: today, filter, sort: "newest", endingDays: rules["alerts.expiryDays"] });
        return {
          name: ["members", today],
          rows: list.rows.map((m) => ({
            memberCode: m.memberCode, fullName: m.fullName, mobile: m.mobile, status: MEMBER_STATUS_LABELS[m.status] ?? m.status, joined: stamp(m.createdAt).slice(0, 10),
            packageName: m.packageName, endsOn: m.endsOn, remaining: m.remaining, visitsTotal: m.visitsTotal, lastVisit: stamp(m.lastVisitAt),
          })),
          columns: [
            { header: "Member ID", value: (r) => r.memberCode },
            { header: "Name", value: (r) => r.fullName },
            { header: "Mobile", value: (r) => r.mobile },
            { header: "Status", value: (r) => r.status },
            { header: "Joined", value: (r) => r.joined },
            { header: "Package", value: (r) => r.packageName },
            { header: "Package ends", value: (r) => r.endsOn },
            { header: "Visits left", value: (r) => r.remaining },
            { header: "Visits in all", value: (r) => r.visitsTotal },
            { header: "Last visit", value: (r) => r.lastVisit },
          ],
        };
      }
      case "staff": {
        const list = await listStaff(tx);
        return {
          name: ["staff", today],
          rows: list.map((s) => ({
            name: `${s.firstName} ${s.lastName}`.trim(), email: s.email, phone: s.phone, title: s.title, roles: s.roles.map((r) => r.name).join(", "),
            status: s.status === "active" ? "Active" : "Disabled", twoStep: s.mfaEnabled ? "On" : "", lastLogin: stamp(s.lastLoginAt),
          })),
          columns: [
            { header: "Name", value: (r) => r.name },
            { header: "Email", value: (r) => r.email },
            { header: "Phone", value: (r) => r.phone },
            { header: "Job title", value: (r) => r.title },
            { header: "Roles", value: (r) => r.roles },
            { header: "Status", value: (r) => r.status },
            { header: "Two-step", value: (r) => r.twoStep },
            { header: "Last sign-in", value: (r) => r.lastLogin },
          ],
        };
      }
      case "invoices": {
        const { from, to } = period(today);
        const status = get("view") === "due" ? "due" : "all";
        Object.assign(filters, { from, to, view: status });
        const list = await listInvoices(tx, { ...dayRange(from, to, tz), status, limit: CSV_MAX_ROWS + 1, offset: 0 });
        return {
          name: ["invoices", status === "due" ? today : `${from}_${to}`],
          rows: list.map((i) => ({
            number: i.number, issued: stamp(i.issuedAt), memberCode: i.memberCode, memberName: i.memberName, description: i.description,
            total: i.total, paid: i.amountPaid, writtenOff: i.writtenOff, owed: i.status === "void" ? "0.00" : balanceDue(i), dueOn: i.dueOn, status: PAYMENT_STATUS_LABELS[paymentStatus(i)],
          })),
          columns: [
            { header: "Invoice", value: (r) => r.number },
            { header: "Issued", value: (r) => r.issued },
            { header: "Member ID", value: (r) => r.memberCode },
            { header: "Name", value: (r) => r.memberName },
            { header: "For", value: (r) => r.description },
            { header: "Total", value: (r) => r.total },
            { header: "Paid", value: (r) => r.paid },
            { header: "Written off", value: (r) => r.writtenOff },
            { header: "Owed", value: (r) => r.owed },
            { header: "Due by", value: (r) => r.dueOn },
            { header: "Status", value: (r) => r.status },
          ],
        };
      }
      case "payments": {
        const { from, to } = period(today);
        const method = get("method") && /^[a-z_]{2,20}$/.test(get("method")!) ? get("method") : undefined;
        const staffId = get("staff") && UUID.test(get("staff")!) ? get("staff") : undefined;
        const kindFilter = get("type") === "refund" ? "refund" : get("type") === "payment" ? "payment" : undefined;
        Object.assign(filters, { from, to, method, staff: staffId, type: kindFilter });
        const list = (await recentPayments(tx, { ...dayRange(from, to, tz), method, staffId, limit: CSV_MAX_ROWS + 1, offset: 0 })).filter((p) => !kindFilter || p.kind === kindFilter);
        return {
          name: ["payments", `${from}_${to}`],
          rows: list.map((p) => ({
            received: stamp(p.receivedAt), kind: p.kind === "refund" ? "Refund" : "Payment", amount: p.kind === "refund" ? `-${p.amount}` : p.amount, method: METHOD_LABELS[p.method] ?? p.method,
            reference: p.reference, invoice: p.invoiceNumber, memberCode: p.memberCode, memberName: p.memberName, by: p.receivedByName, note: p.note,
          })),
          columns: [
            { header: "Received", value: (r) => r.received },
            { header: "Kind", value: (r) => r.kind },
            { header: "Amount", value: (r) => r.amount },
            { header: "Method", value: (r) => r.method },
            { header: "Reference", value: (r) => r.reference },
            { header: "Invoice", value: (r) => r.invoice },
            { header: "Member ID", value: (r) => r.memberCode },
            { header: "Name", value: (r) => r.memberName },
            { header: "Received by", value: (r) => r.by },
            { header: "Note", value: (r) => r.note },
          ],
        };
      }
      case "dues": {
        const list = await duesByMember(tx, today, { limit: CSV_MAX_ROWS + 1, offset: 0 });
        return {
          name: ["dues", today],
          rows: list.rows.map((d) => ({ memberCode: d.memberCode, memberName: d.memberName, mobile: d.memberMobile, owed: d.owed, overdue: d.overdue, numbers: d.numbers.join(" "), firstDue: d.firstDue })),
          columns: [
            { header: "Member ID", value: (r) => r.memberCode },
            { header: "Name", value: (r) => r.memberName },
            { header: "Mobile", value: (r) => r.mobile },
            { header: "Owed", value: (r) => r.owed },
            { header: "Overdue", value: (r) => r.overdue },
            { header: "Open invoices", value: (r) => r.numbers },
            { header: "Due by", value: (r) => r.firstDue },
          ],
        };
      }
      default: {
        // audit, the selected clubs' own trails
        const f = parseFilters(Object.fromEntries(sp.entries()), today, addDaysToDateString);
        Object.assign(filters, { from: f.from, to: f.to, action: f.action, outcome: f.outcome, member: f.memberCode });
        const list = await clubAuditWindow(tx, f, dayRange(f.from, f.to, tz), CSV_MAX_ROWS + 1);
        return {
          name: ["audit", `${f.from}_${f.to}`],
          rows: list.map((r) => ({ when: stamp(r.createdAt), who: r.actorName, action: r.action, member: r.memberCode, outcome: r.outcome, details: r.details ? JSON.stringify(r.details) : "", ip: r.ipAddress })),
          columns: [
            { header: "When", value: (r) => r.when },
            { header: "Who", value: (r) => r.who },
            { header: "Action", value: (r) => r.action },
            { header: "Member ID", value: (r) => r.member },
            { header: "Outcome", value: (r) => r.outcome },
            { header: "Details", value: (r) => r.details },
            { header: "IP address", value: (r) => r.ip },
          ],
        };
      }
    }
  };

  const perClub = await forEachClub(ctx, clubs, async (tx, scope, club) => {
    const built = await build(tx, scope);
    await recordAudit(tx, {
      clinicId: club.id,
      actorType: "admin",
      actorUserId: ctx.id,
      action: "DATA_EXPORTED",
      targetType: "export",
      targetId: null,
      details: { kind, rows: Math.min(built.rows.length, CSV_MAX_ROWS), filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v)), panel: "admin" },
      meta,
    });
    return built;
  });

  const first = perClub[0].data;
  const rows = perClub.flatMap((p) => p.data.rows.map((r) => ({ ...r, __club: p.scope.club.displayName, __currency: p.scope.club.currency })));
  const money = kind === "invoices" || kind === "payments" || kind === "dues";
  const columns: CsvColumn<Row>[] = [
    { header: "Club", value: (r) => r.__club },
    ...first.columns,
    // Several clubs may bill in different currencies: say which one each amount is in.
    ...(money ? [{ header: "Currency", value: (r: Row) => r.__currency }] : []),
  ];
  await inOrg(ctx, (tx) =>
    recordOrgAudit(tx, { organizationId: ctx.organizationId, adminId: ctx.id, action: "DATA_EXPORTED", targetType: "export", details: { kind, clubs: clubs.length, rows: Math.min(rows.length, CSV_MAX_ROWS) }, meta }),
  );
  const name = clubs.length === 1 ? perClub[0].scope.club.displayName : `${ctx.orgCode}-${clubs.length}-clubs`;
  return csvResponse(csvFileName(name, ...first.name), toCsv(columns, rows));
}
