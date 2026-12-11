import Link from "next/link";
import { Building2, Search } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { requireOperator } from "@/lib/auth/platform-session";
import { isProvisionerConfigured, withPlatform } from "@/lib/db";
import { listOrganizations, type OrganizationListItem } from "@/features/platform/organizations.service";
import { listPlans } from "@/features/platform/plans.service";
import { subscriptionLabel, subscriptionState, needsRenewalReminder } from "@/features/platform/subscription-rules";
import { formatDate, formatRelative, PLATFORM_TIMEZONE } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { timezoneOptions } from "@/lib/timezones";
import { cn } from "@/lib/utils";
import OnboardOrganizationDialog from "./OnboardOrganizationDialog";

export const metadata = { title: "Organisations · Super Admin" };

const SORTS = {
  name: "Name",
  newest: "Newest first",
  members: "Most members",
  login: "Last admin sign-in",
  renewal: "Renewal date",
} as const;
type SortKey = keyof typeof SORTS;

const STATES = {
  "": "All",
  active: "Active",
  suspended: "Suspended",
  read_only: "Read-only",
  attention: "Payment or trial needs attention",
  no_plan: "No plan",
} as const;
type StateKey = keyof typeof STATES;

function sortRows<T extends OrganizationListItem>(rows: T[], sort: SortKey): T[] {
  const copy = [...rows];
  switch (sort) {
    case "newest":
      return copy.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    case "members":
      return copy.sort((a, b) => b.membersTotal - a.membersTotal);
    case "login":
      return copy.sort((a, b) => (b.lastAdminLoginAt?.getTime() ?? 0) - (a.lastAdminLoginAt?.getTime() ?? 0));
    case "renewal":
      // Soonest paid-up or trial end first; untracked last.
      return copy.sort((a, b) => (a.paidUntil ?? a.trialEndsOn ?? "9999").localeCompare(b.paidUntil ?? b.trialEndsOn ?? "9999"));
    default:
      return copy.sort((a, b) => a.name.localeCompare(b.name));
  }
}

export default async function OrganizationsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const operator = await requireOperator();
  const params = await searchParams;
  const [orgs, plans] = await withPlatform((db) => Promise.all([listOrganizations(db), listPlans(db)]));
  const canOnboard = operator.role === "platform_admin" && isProvisionerConfigured();

  const q = params.q?.trim().toLowerCase() ?? "";
  const state: StateKey = params.state && params.state in STATES ? (params.state as StateKey) : "";
  const planId = params.plan && plans.some((p) => p.id === params.plan) ? params.plan : "";
  const sort: SortKey = params.sort && params.sort in SORTS ? (params.sort as SortKey) : "name";

  const withState = orgs.map((o) => ({ ...o, sub: subscriptionState(o, todayInTimeZone(o.timezone)) }));
  const filtered = sortRows(
    withState.filter((o) => {
      if (q && !o.name.toLowerCase().includes(q) && !o.code.includes(q)) return false;
      if (planId && o.planId !== planId) return false;
      if (state === "active" && o.status !== "active") return false;
      if (state === "suspended" && o.status !== "suspended") return false;
      if (state === "read_only" && !(o.status === "active" && o.readOnly)) return false;
      if (state === "attention" && !needsRenewalReminder(o.sub)) return false;
      if (state === "no_plan" && o.planId) return false;
      return true;
    }),
    sort,
  );
  const filteredAny = Boolean(q || state || planId);

  return (
    <PageShell>
      <PageHeader
        icon={Building2}
        eyebrow="Super Admin"
        title="Organisations"
        description="Each client organisation, its plan, its subscription and its clubs. Counts only: member data is never shown here."
        actions={
          <OnboardOrganizationDialog
            plans={plans.filter((p) => p.isActive).map((p) => ({ id: p.id, name: p.name, maxClubs: p.maxClubs }))}
            timezones={timezoneOptions()}
            defaultOpen={params.onboard === "1"}
            enabled={canOnboard}
          />
        }
      />

      {!isProvisionerConfigured() && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          Onboarding, owner changes and admin rescue are switched off because <code>PROVISIONER_DATABASE_URL</code> is not configured.
        </div>
      )}

      <Panel>
        <form role="search" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_auto] lg:items-end">
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Search
            <input name="q" defaultValue={params.q ?? ""} placeholder="Name or code" className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")} />
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            State
            <select name="state" defaultValue={state} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              {Object.entries(STATES).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Plan
            <select name="plan" defaultValue={planId} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              <option value="">All plans</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.isActive ? "" : " (retired)"}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs font-semibold uppercase tracking-wider text-zinc-500">
            Sort
            <select name="sort" defaultValue={sort} className={cn(inputClass, "mt-1.5 h-11 normal-case tracking-normal")}>
              {Object.entries(SORTS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button type="submit" className={buttonClass("primary", "md")}>
              <Search className="h-4 w-4" aria-hidden /> Show
            </button>
            {filteredAny && (
              <Link href="/platform/organizations" className={buttonClass("secondary", "md")}>
                Clear
              </Link>
            )}
          </div>
        </form>
      </Panel>

      <Panel flush title={filteredAny ? `${filtered.length} of ${orgs.length} organisations` : `${orgs.length} organisation${orgs.length === 1 ? "" : "s"}`}>
        <DataTable
          rows={filtered}
          rowKey={(o) => o.id}
          empty={
            filteredAny ? (
              <EmptyState icon={Search} title="No organisations match" description="Change the search or filters." />
            ) : (
              <EmptyState icon={Building2} title="No organisations yet" description="Onboard the first client to create its owner and clubs." />
            )
          }
          columns={[
            {
              key: "name",
              header: "Organisation",
              cell: (o) => (
                <Link href={`/platform/organizations/${o.id}`} className="group block">
                  <span className="font-semibold text-zinc-900 group-hover:underline dark:text-zinc-100">{o.name}</span>
                  <span className="block font-mono text-xs text-zinc-500">{o.code}</span>
                </Link>
              ),
            },
            {
              key: "status",
              header: "Status",
              cell: (o) => {
                const label = subscriptionLabel(o.sub);
                return <StatusBadge tone={label.tone}>{label.text}</StatusBadge>;
              },
            },
            { key: "plan", header: "Plan", cell: (o) => o.planName ?? <StatusBadge tone="warning">No plan</StatusBadge> },
            { key: "clubs", header: "Clubs", cell: (o) => (o.maxClubs ? `${o.clubsTotal} of ${o.maxClubs}` : o.clubsTotal) },
            { key: "members", header: "Members", hideOnMobile: true, cell: (o) => o.membersTotal.toLocaleString("en-IN") },
            { key: "login", header: "Last admin sign-in", hideOnMobile: true, cell: (o) => formatRelative(o.lastAdminLoginAt) },
            { key: "created", header: "Onboarded", hideOnMobile: true, cell: (o) => formatDate(o.createdAt, PLATFORM_TIMEZONE) },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
