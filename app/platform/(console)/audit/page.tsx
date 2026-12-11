import Link from "next/link";
import { Download, History, Search } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { PAGE_SIZE, Pager, pageOffset } from "@/components/app/pager";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { formatDateTime, humanizeAction, PLATFORM_TIMEZONE } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { countPlatformAudit, listPlatformAudit, parsePlatformAuditFilter, platformAuditFilterOptions } from "@/features/platform/platform-audit.service";

export const metadata = { title: "Audit trail · Super Admin" };

const label = "block text-xs font-semibold uppercase tracking-wider text-zinc-500";
const control = cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal");

function summary(details: unknown): string {
  if (!details || typeof details !== "object") return "";
  return Object.entries(details as Record<string, unknown>)
    .filter(([, v]) => v !== null && v !== undefined && v !== "")
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : String(v)}`)
    .join(" · ")
    .slice(0, 240);
}

export default async function PlatformAuditPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOperator();
  const params = await searchParams;
  const filter = parsePlatformAuditFilter(params);
  const offset = pageOffset(params.page);
  const tz = PLATFORM_TIMEZONE;

  const [rows, total, options] = await withPlatform((db) =>
    Promise.all([listPlatformAudit(db, filter, tz, PAGE_SIZE, offset), countPlatformAudit(db, filter, tz), platformAuditFilterOptions(db)]),
  );
  const kept = { action: filter.action, operator: filter.operatorId, target: filter.targetType, outcome: filter.outcome, q: filter.q, from: filter.from, to: filter.to };
  const query = new URLSearchParams(Object.entries(kept).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  const filtered = query.length > 0;

  return (
    <PageShell>
      <PageHeader
        icon={History}
        eyebrow="Super Admin"
        title="Audit trail"
        description={`Every console action, newest first. Records cannot be edited or deleted. Times in ${tz}.`}
        actions={
          <a href={`/api/platform/audit/export${query ? `?${query}` : ""}`} className={buttonClass("secondary", "md")}>
            <Download className="h-4 w-4" aria-hidden /> Export CSV
          </a>
        }
      />

      <Panel>
        <form role="search" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className={label}>
            Search
            <input name="q" defaultValue={filter.q ?? ""} placeholder="Organisation code, name or id" className={control} />
          </label>
          <label className={label}>
            Action
            <select name="action" defaultValue={filter.action ?? ""} className={control}>
              <option value="">All actions</option>
              {options.actions.map((a) => (
                <option key={a} value={a}>
                  {humanizeAction(a)}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Operator
            <select name="operator" defaultValue={filter.operatorId ?? ""} className={control}>
              <option value="">Everyone</option>
              {options.operators.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            About
            <select name="target" defaultValue={filter.targetType ?? ""} className={control}>
              <option value="">Anything</option>
              {options.targets.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            Outcome
            <select name="outcome" defaultValue={filter.outcome ?? ""} className={control}>
              <option value="">Any</option>
              <option value="success">Success</option>
              <option value="denied">Denied</option>
              <option value="error">Error</option>
            </select>
          </label>
          <label className={label}>
            From
            <input type="date" name="from" defaultValue={filter.from ?? ""} max={todayInTimeZone(tz)} className={control} />
          </label>
          <label className={label}>
            To
            <input type="date" name="to" defaultValue={filter.to ?? ""} max={todayInTimeZone(tz)} className={control} />
          </label>
          <div className="flex items-end gap-2">
            <button type="submit" className={buttonClass("primary", "md")}>
              <Search className="h-4 w-4" aria-hidden /> Show
            </button>
            {filtered && (
              <Link href="/platform/audit" className={buttonClass("secondary", "md")}>
                Clear
              </Link>
            )}
          </div>
        </form>
      </Panel>

      <Panel flush>
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty={<EmptyState icon={History} title={filtered ? "Nothing matches" : "No activity yet"} description={filtered ? "Change the filters or dates." : "Actions taken in this console appear here."} />}
          columns={[
            { key: "time", header: "Time", cell: (r) => <span className="whitespace-nowrap">{formatDateTime(r.createdAt, tz)}</span> },
            {
              key: "action",
              header: "Action",
              cell: (r) => (
                <div>
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">{humanizeAction(r.action)}</p>
                  {r.organizationName ? (
                    <Link href={`/platform/organizations/${r.targetId}`} className="text-xs text-(--accent-text) hover:underline">
                      {r.organizationName}
                    </Link>
                  ) : (
                    r.targetType && <p className="text-xs text-zinc-500">{r.targetType}</p>
                  )}
                </div>
              ),
            },
            { key: "who", header: "Operator", cell: (r) => r.operatorName ?? <span className="text-zinc-400">Unknown</span> },
            { key: "outcome", header: "Outcome", hideOnMobile: true, cell: (r) => <StatusBadge tone={r.outcome === "success" ? "success" : "danger"}>{r.outcome}</StatusBadge> },
            { key: "details", header: "Details", hideOnMobile: true, cell: (r) => <span className="block max-w-md break-words text-xs text-zinc-500">{summary(r.details)}</span> },
          ]}
        />
        <Pager total={total} offset={offset} shown={rows.length} basePath="/platform/audit" params={kept} noun="events" />
      </Panel>
    </PageShell>
  );
}
