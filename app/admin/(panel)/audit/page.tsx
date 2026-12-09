import { redirect } from "next/navigation";
import { and, desc, eq, gte, lt } from "drizzle-orm";
import { CalendarRange, ScrollText } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { TabNav } from "@/components/app/tabs";
import { inputClass } from "@/components/app/styles";
import { ActionCell, DetailsCell, OutcomeBadge } from "@/components/app/audit-views";
import { requireAdmin } from "@/lib/auth/admin-session";
import { recordOrgAudit } from "@/lib/audit";
import { admins, orgAuditEvents } from "@/lib/db/schema";
import { getRequestMeta } from "@/lib/request";
import { formatDateTime } from "@/lib/format";
import { addDaysToDateString, todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { categoryOf, parseFilters, redactDetails } from "@/features/audit/audit-rules";
import { searchAudit, type AuditRow } from "@/features/audit/audit.service";
import { dayRange } from "@/features/club/day-range";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub, inOrg } from "@/features/admin/page-data";

export const metadata = { title: "Audit trail" };

const TZ = "Asia/Kolkata";
const LIMIT = 200;

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const view = params.view === "clubs" ? "clubs" : "org";
  const filters = parseFilters(params, todayInTimeZone(TZ), addDaysToDateString);
  const range = dayRange(filters.from, filters.to, TZ);
  const meta = await getRequestMeta();

  let rows: (AuditRow & { club?: string })[] = [];
  if (view === "org") {
    rows = await inOrg(ctx, async (tx) => {
      const events = await tx
        .select({ e: orgAuditEvents, adminName: admins.name })
        .from(orgAuditEvents)
        .leftJoin(admins, eq(admins.id, orgAuditEvents.adminId))
        .where(and(gte(orgAuditEvents.createdAt, range.from), lt(orgAuditEvents.createdAt, range.to)))
        .orderBy(desc(orgAuditEvents.createdAt))
        .limit(LIMIT);
      await recordOrgAudit(tx, { organizationId: ctx.organizationId, adminId: ctx.id, action: "AUDIT_VIEWED", targetType: "audit", details: { view, from: filters.from, to: filters.to }, meta });
      const clubName = new Map(ctx.clubs.map((c) => [c.id, c.name]));
      return events.map(({ e, adminName }) => ({
        id: e.id,
        createdAt: e.createdAt,
        action: e.action,
        category: categoryOf(e.action),
        outcome: e.outcome,
        severity: e.outcome === "success" ? "info" : "warning",
        actorType: "admin",
        actorName: adminName ?? (e.adminId ? "Admin" : null),
        memberCode: null,
        memberName: null,
        details: redactDetails(e.action, e.details),
        ipAddress: e.ipAddress,
        club: e.clinicId ? clubName.get(e.clinicId) : undefined,
      }));
    });
  } else {
    const clubs = await selectedClubs(ctx, params.clubs);
    const pages = await forEachClub(ctx, clubs, (tx) => searchAudit(tx, { from: filters.from, to: filters.to }, range, null, LIMIT));
    rows = pages
      .flatMap((p) => p.data.rows.map((r) => ({ ...r, club: p.scope.club.displayName })))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, LIMIT);
    await inOrg(ctx, (tx) => recordOrgAudit(tx, { organizationId: ctx.organizationId, adminId: ctx.id, action: "AUDIT_VIEWED", targetType: "audit", details: { view, clubs: clubs.length, from: filters.from, to: filters.to }, meta }));
  }

  const dates = `from=${filters.from}&to=${filters.to}`;
  return (
    <PageShell>
      <PageHeader
        icon={ScrollText}
        eyebrow={ctx.orgName}
        title="Audit trail"
        description="Append-only: nobody can edit or delete it. Nutrition measurements are never shown here."
        actions={
          <form className="flex items-center gap-2">
            <input type="hidden" name="view" value={view} />
            <input type="date" name="from" defaultValue={filters.from} aria-label="From" className={cn(inputClass, "h-9 w-36")} />
            <input type="date" name="to" defaultValue={filters.to} aria-label="To" className={cn(inputClass, "h-9 w-36")} />
            <button type="submit" className={buttonClass("secondary", "sm")} aria-label="Show period">
              <CalendarRange className="h-4 w-4" />
            </button>
          </form>
        }
      />
      <TabNav
        label="Audit view"
        active={view}
        tabs={[
          { key: "org", label: "Head office", href: `/admin/audit?view=org&${dates}` },
          { key: "clubs", label: "Selected clubs", href: `/admin/audit?view=clubs&${dates}` },
        ]}
      />
      <Panel flush description={rows.length >= LIMIT ? `Showing the newest ${LIMIT}. Narrow the dates to see older events.` : undefined}>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={ScrollText} title="No events" description="Try a wider date range." />}
          columns={[
            { key: "when", header: "When", cell: (r) => <span className="whitespace-nowrap text-sm">{formatDateTime(r.createdAt, TZ)}</span> },
            { key: "club", header: "Club", hideOnMobile: true, cell: (r) => r.club ?? <span className="text-zinc-400">—</span> },
            { key: "who", header: "Who", cell: (r) => r.actorName ?? <span className="text-zinc-400">Not signed in</span> },
            { key: "what", header: "What", cell: (r) => <ActionCell action={r.action} category={r.category} /> },
            { key: "member", header: "Member", hideOnMobile: true, cell: (r) => (r.memberCode ? <span className="font-mono text-xs">{r.memberCode}</span> : <span className="text-zinc-400">—</span>) },
            { key: "outcome", header: "Outcome", cell: (r) => <OutcomeBadge outcome={r.outcome} severity={r.severity} /> },
            { key: "details", header: "", hideOnMobile: true, cell: (r) => <DetailsCell details={r.details} /> },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
