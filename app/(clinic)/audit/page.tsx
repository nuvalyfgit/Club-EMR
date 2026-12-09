import Link from "next/link";
import { ScrollText } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { ActionCell, AuditFilterForm, DetailsCell, OutcomeBadge } from "@/components/app/audit-views";
import { requireClinic } from "@/lib/auth/clinic-session";
import { recordAudit } from "@/lib/audit";
import { withClinic } from "@/lib/db";
import { getRequestMeta } from "@/lib/request";
import { formatDateTime } from "@/lib/format";
import { addDaysToDateString, todayInTimeZone } from "@/lib/time";
import { parseFilters, toSearchParams } from "@/features/audit/audit-rules";
import { listStaffForFilter, searchAudit } from "@/features/audit/audit.service";
import { dayRange } from "@/features/club/day-range";

export const metadata = { title: "Audit trail" };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "audit:read" });
  const params = await searchParams;
  const filters = parseFilters(params, todayInTimeZone(ctx.timezone), addDaysToDateString);
  const range = dayRange(filters.from, filters.to, ctx.timezone);
  const cursor = params.cursor && params.cursor.length < 100 ? params.cursor : null;
  const meta = await getRequestMeta();

  const data = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, async (tx) => {
    const page = await searchAudit(tx, filters, range, cursor);
    await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "AUDIT_VIEWED", targetType: "audit", details: { from: filters.from, to: filters.to, count: page.rows.length }, meta });
    return { page, staff: await listStaffForFilter(tx) };
  });
  const query = toSearchParams(filters);

  return (
    <PageShell>
      <PageHeader icon={ScrollText} eyebrow={ctx.clinicName} title="Audit trail" description="Sign-ins, records opened, changes and refusals. Append-only: nobody can edit or delete it." />

      <Panel>
        <AuditFilterForm filters={filters} staff={data.staff} resetHref="/audit" />
      </Panel>

      <Panel flush title={filters.from === filters.to ? `Events on ${filters.from}` : `Events ${filters.from} to ${filters.to}`} description="Newest first. Nutrition measurements are never shown here.">
        <DataTable
          rows={data.page.rows}
          rowKey={(r) => r.id}
          empty={
            <EmptyState
              icon={ScrollText}
              title={data.page.memberNotFound ? `No member with ID ${filters.memberCode}` : "No events match"}
              description={data.page.memberNotFound ? "Check the member ID." : "Try a wider date range or fewer filters."}
            />
          }
          columns={[
            { key: "when", header: "When", cell: (r) => <span className="whitespace-nowrap text-sm">{formatDateTime(r.createdAt, ctx.timezone)}</span> },
            { key: "who", header: "Who", cell: (r) => r.actorName ?? <span className="text-zinc-400">Not signed in</span> },
            { key: "what", header: "What", cell: (r) => <ActionCell action={r.action} category={r.category} /> },
            {
              key: "member",
              header: "Member",
              hideOnMobile: true,
              cell: (r) =>
                r.memberCode ? (
                  <span className="text-sm">
                    <span className="font-mono">{r.memberCode}</span>
                    <span className="block text-xs text-zinc-500">{r.memberName}</span>
                  </span>
                ) : (
                  <span className="text-zinc-400">—</span>
                ),
            },
            { key: "outcome", header: "Outcome", cell: (r) => <OutcomeBadge outcome={r.outcome} severity={r.severity} /> },
            { key: "details", header: "", hideOnMobile: true, cell: (r) => <DetailsCell details={r.details} /> },
          ]}
        />
        {data.page.nextCursor && (
          <div className="border-t border-zinc-100 px-6 py-4 text-right lg:px-8 dark:border-zinc-800">
            <Link href={`/audit?${query}&cursor=${encodeURIComponent(data.page.nextCursor)}`} className={buttonClass("secondary", "sm")}>
              Older events
            </Link>
          </div>
        )}
      </Panel>
    </PageShell>
  );
}
