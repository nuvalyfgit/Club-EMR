import Link from "next/link";
import { AlertTriangle, Building2, Gauge, Store, UserCog, Users } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel, StatCard } from "@/components/app/page";
import { ButtonLink } from "@/components/app/buttons";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { getEstateSummary } from "@/features/platform/organizations.service";
import { formatRelative, humanizeAction } from "@/lib/format";

export const metadata = { title: "Overview · Super Admin" };

export default async function OverviewPage() {
  const operator = await requireOperator();
  const summary = await withPlatform((db) => getEstateSummary(db));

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
        <StatCard label="Organisations" value={summary.organizations.total} icon={Building2} hint={`${summary.organizations.active} active · ${summary.organizations.suspended} suspended`} />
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
              Nutrition and reports are off for them.{" "}
              <Link href="/platform/organizations" className="font-semibold underline underline-offset-2">
                Review organisations
              </Link>
            </p>
          </div>
        </div>
      )}

      <Panel title="Recent console activity" description="Every operator action is recorded and cannot be edited.">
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
