import { redirect } from "next/navigation";
import { Download, ScrollText } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { Pager, pageOffset, PAGE_SIZE } from "@/components/app/pager";
import { TabNav } from "@/components/app/tabs";
import { inputClass } from "@/components/app/styles";
import { ActionCell, DetailsCell, OutcomeBadge } from "@/components/app/audit-views";
import { requireAdmin } from "@/lib/auth/admin-session";
import { getRequestMeta } from "@/lib/request";
import { formatDateTime } from "@/lib/format";
import { addDaysToDateString, todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { parseFilters } from "@/features/audit/audit-rules";
import type { AuditRow } from "@/features/audit/audit.service";
import { dayRange } from "@/features/club/day-range";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub, inOrg } from "@/features/admin/page-data";
import { clubActorsForFilter, clubAuditCount, clubAuditWindow, orgAdminsForFilter, orgAuditPage, recordAuditViewed } from "@/features/admin/admin-audit.service";

export const metadata = { title: "Audit trail" };

/** Across several clubs the page is cut after merging: deeper pages need narrower dates. */
const MAX_CLUB_OFFSET = 2000;

const labelClass = "block text-xs font-semibold uppercase tracking-wider text-zinc-500";
const fieldClass = cn(inputClass, "mt-1.5 h-10 normal-case tracking-normal");

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const tz = ctx.orgTimezone;
  const view = params.view === "clubs" ? "clubs" : "org";
  const filters = parseFilters({ ...params, action: params.action?.trim().toUpperCase() }, todayInTimeZone(tz), addDaysToDateString);
  const range = dayRange(filters.from, filters.to, tz);
  const meta = await getRequestMeta();
  const clubName = new Map(ctx.clubs.map((c) => [c.id, c.name]));
  let offset = pageOffset(params.page, PAGE_SIZE);

  let rows: (AuditRow & { club?: string })[] = [];
  let total = 0;
  let actors: { id: string; name: string }[] = [];
  let tooDeep = false;
  let clubCount = 0;

  if (view === "org") {
    const clubId = params.club && clubName.has(params.club) ? params.club : undefined;
    const result = await inOrg(ctx, async (tx) => {
      const page = await orgAuditPage(tx, range, { adminId: filters.actorId, action: filters.action, outcome: filters.outcome, clubId }, { offset, limit: PAGE_SIZE }, (id) => clubName.get(id));
      const list = await orgAdminsForFilter(tx);
      await recordAuditViewed(tx, { organizationId: ctx.organizationId, adminId: ctx.id }, { view, from: filters.from, to: filters.to }, meta);
      return { page, list };
    });
    rows = result.page.rows;
    total = result.page.total;
    actors = result.list;
  } else {
    const clubs = await selectedClubs(ctx, params.clubs);
    clubCount = clubs.length;
    if (offset > MAX_CLUB_OFFSET) {
      tooDeep = true;
      offset = MAX_CLUB_OFFSET;
    }
    const pages = await forEachClub(ctx, clubs, async (tx) => ({
      rows: await clubAuditWindow(tx, filters, range, offset + PAGE_SIZE),
      total: await clubAuditCount(tx, filters, range),
      actors: clubs.length === 1 ? await clubActorsForFilter(tx) : [],
    }));
    total = pages.reduce((s, p) => s + p.data.total, 0);
    actors = pages.flatMap((p) => p.data.actors);
    rows = pages
      .flatMap((p) => p.data.rows.map((r) => ({ ...r, club: p.scope.club.displayName })))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(offset, offset + PAGE_SIZE);
    await inOrg(ctx, (tx) => recordAuditViewed(tx, { organizationId: ctx.organizationId, adminId: ctx.id }, { view, clubs: clubs.length, from: filters.from, to: filters.to }, meta));
  }

  const keep: Record<string, string | undefined> = {
    view,
    from: filters.from,
    to: filters.to,
    actor: filters.actorId,
    member: view === "clubs" ? filters.memberCode : undefined,
    action: filters.action,
    outcome: filters.outcome,
    club: view === "org" ? params.club : undefined,
    clubs: params.clubs,
  };
  const exportQs = new URLSearchParams(Object.entries(keep).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const dates = `from=${filters.from}&to=${filters.to}`;

  return (
    <PageShell>
      <PageHeader
        icon={ScrollText}
        eyebrow={ctx.orgName}
        title="Audit trail"
        description="Append-only: nobody can edit or delete it. Nutrition measurements are never shown here."
        actions={
          <a href={`/api/admin/export/audit?${exportQs}`} className={buttonClass("secondary", "sm")} download>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </a>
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
      <Panel>
        <form role="search" aria-label="Filter the audit trail" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <input type="hidden" name="view" value={view} />
          {params.clubs && <input type="hidden" name="clubs" value={params.clubs} />}
          <label className={labelClass}>
            From
            <input type="date" name="from" defaultValue={filters.from} className={fieldClass} />
          </label>
          <label className={labelClass}>
            To
            <input type="date" name="to" defaultValue={filters.to} className={fieldClass} />
          </label>
          {(view === "org" || clubCount === 1) && (
            <label className={labelClass}>
              {view === "org" ? "Admin" : "Staff"}
              <select name="actor" defaultValue={filters.actorId ?? ""} className={fieldClass}>
                <option value="">Everyone</option>
                {actors.map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
              </select>
            </label>
          )}
          {view === "org" ? (
            <label className={labelClass}>
              Club
              <select name="club" defaultValue={params.club ?? ""} className={fieldClass}>
                <option value="">Any (incl. head office only)</option>
                {ctx.clubs.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <label className={labelClass}>
              Member ID
              <input name="member" defaultValue={filters.memberCode ?? ""} placeholder="e.g. NC-00012" className={cn(fieldClass, "font-mono")} />
            </label>
          )}
          <label className={labelClass}>
            Action
            <input name="action" defaultValue={filters.action ?? ""} placeholder="e.g. PAYMENT_REFUNDED" className={cn(fieldClass, "font-mono uppercase")} />
          </label>
          <label className={labelClass}>
            Outcome
            <select name="outcome" defaultValue={filters.outcome ?? ""} className={fieldClass}>
              <option value="">Any</option>
              <option value="success">Succeeded</option>
              <option value="denied">Denied</option>
              <option value="error">Error</option>
            </select>
          </label>
          <div className="flex items-end gap-2">
            <button type="submit" className={buttonClass("primary", "md", "flex-1")}>Apply</button>
            <a href={`/admin/audit?view=${view}`} className={buttonClass("secondary", "md")}>Reset</a>
          </div>
        </form>
      </Panel>
      <Panel flush description={tooDeep ? "That page is too far back across several clubs. Narrow the dates to see older events." : undefined}>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={ScrollText} title="No events" description="Try a wider date range or fewer filters." />}
          columns={[
            { key: "when", header: "When", cell: (r) => <span className="whitespace-nowrap text-sm">{formatDateTime(r.createdAt, tz)}</span> },
            { key: "club", header: "Club", hideOnMobile: true, cell: (r) => r.club ?? <span className="text-zinc-400">—</span> },
            { key: "who", header: "Who", cell: (r) => r.actorName ?? <span className="text-zinc-400">Not signed in</span> },
            { key: "what", header: "What", cell: (r) => <ActionCell action={r.action} category={r.category} /> },
            { key: "member", header: "Member", hideOnMobile: true, cell: (r) => (r.memberCode ? <span className="font-mono text-xs">{r.memberCode}</span> : <span className="text-zinc-400">—</span>) },
            { key: "outcome", header: "Outcome", cell: (r) => <OutcomeBadge outcome={r.outcome} severity={r.severity} /> },
            { key: "details", header: "", hideOnMobile: true, cell: (r) => <DetailsCell details={r.details} /> },
          ]}
        />
        <Pager total={total} offset={offset} shown={rows.length} basePath="/admin/audit" params={keep} noun="events" />
      </Panel>
    </PageShell>
  );
}
