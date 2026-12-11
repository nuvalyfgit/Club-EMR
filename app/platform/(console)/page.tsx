import Link from "next/link";
import { AlertTriangle, Building2, Gauge, Store, UserCog, Users } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { ButtonLink } from "@/components/app/buttons";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { getEstateSummary, listOrganizations } from "@/features/platform/organizations.service";
import { needsRenewalReminder, subscriptionLabel, subscriptionState } from "@/features/platform/subscription-rules";
import { formatRelative, humanizeAction } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";

export const metadata = { title: "Overview · Super Admin" };

export default async function OverviewPage() {
  const operator = await requireOperator();
  const [summary, orgs] = await withPlatform((db) => Promise.all([getEstateSummary(db), listOrganizations(db)]));
  const attention = orgs
    .map((o) => ({ ...o, sub: subscriptionState(o, todayInTimeZone(o.timezone)) }))
    .filter((o) => o.status === "active" && (o.readOnly || needsRenewalReminder(o.sub)));

  return (
    <PageShell>
      <PageHeader
        icon={Gauge}
        eyebrow="Super Admin"
        title="Overview"
        description="Client organisations, their clubs and usage. Counts only: this console never shows a member's details."
        actions={operator.role === "platform_admin" ? <ButtonLink href="/platform/organizations?onboard=1">Onboard an organisation</ButtonLink> : undefined}
      />

      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Organisations"
          value={summary.organizations.total}
          icon={Building2}
          hint={`${summary.organizations.active} active · ${summary.organizations.readOnly} read-only · ${summary.organizations.suspended} suspended`}
        />
        <StatCard label="Clubs" value={summary.clubs.total} icon={Store} hint={`${summary.clubs.active} active`} />
        <StatCard label="Members" value={summary.members.toLocaleString("en-IN")} icon={Users} hint={`${summary.activeStaff} active staff`} />
        <StatCard label="Active operators" value={summary.activeOperators} icon={UserCog} />
      </div>

      {summary.organizations.withoutPlan > 0 && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden />
          <div>
            <p className="font-semibold">
              {summary.organizations.withoutPlan} organisation{summary.organizations.withoutPlan === 1 ? " has" : "s have"} no plan
            </p>
            <p className="mt-1">
              They have no limits and nutrition and reports are off. Every organisation needs a plan.{" "}
              <Link href="/platform/organizations" className="font-semibold underline underline-offset-2">
                Review organisations
              </Link>
            </p>
          </div>
        </div>
      )}

      {attention.length > 0 && (
        <Panel flush title="Needs attention" description="Trials ending or ended, payments due or overdue, and read-only organisations.">
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {attention.map((o) => {
              const badge = subscriptionLabel(o.sub);
              return (
                <li key={o.id} className="flex items-center justify-between gap-4 px-6 py-3 text-sm lg:px-8">
                  <Link href={`/platform/organizations/${o.id}`} className="min-w-0 hover:underline">
                    <span className="font-medium text-zinc-900 dark:text-zinc-100">{o.name}</span>
                    <span className="ml-2 font-mono text-xs text-zinc-500">{o.code}</span>
                  </Link>
                  <span className="flex flex-shrink-0 gap-2">
                    {o.readOnly && <StatusBadge tone="danger">Read-only</StatusBadge>}
                    {needsRenewalReminder(o.sub) && <StatusBadge tone={badge.tone}>{badge.text}</StatusBadge>}
                  </span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      <Panel
        title="Recent console activity"
        description="Every operator action is recorded and cannot be edited."
        actions={
          <ButtonLink href="/platform/audit" variant="secondary" size="sm">
            Full audit trail
          </ButtonLink>
        }
      >
        {summary.recent.length === 0 ? (
          <EmptyState icon={Gauge} title="No activity yet" description="Actions taken in this console will appear here." />
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {summary.recent.map((event) => (
              <li key={event.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">{humanizeAction(event.action)}</p>
                  <p className="text-xs text-zinc-500">
                    {event.operatorName ?? "Unknown operator"}
                    {event.targetType ? ` · ${event.targetType}` : ""}
                  </p>
                </div>
                <div className="flex flex-shrink-0 items-center gap-3">
                  {event.outcome !== "success" && <StatusBadge tone="danger">{event.outcome}</StatusBadge>}
                  <span className="text-xs text-zinc-500">{formatRelative(event.createdAt)}</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <p className="text-center text-xs text-zinc-500">Signed in as {operator.email}. Console sessions end one hour after sign-in.</p>
    </PageShell>
  );
}
