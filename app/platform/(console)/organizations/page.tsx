import Link from "next/link";
import { Building2 } from "lucide-react";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { isProvisionerConfigured, withPlatform } from "@/lib/db";
import { listOrganizations } from "@/features/platform/organizations.service";
import { listPlans } from "@/features/platform/plans.service";
import { formatDate, formatRelative, PLATFORM_TIMEZONE } from "@/lib/format";
import { timezoneOptions } from "@/lib/timezones";
import OnboardOrganizationDialog from "./OnboardOrganizationDialog";

export const metadata = { title: "Organisations · Super Admin" };

export default async function OrganizationsPage({ searchParams }: { searchParams: Promise<{ onboard?: string }> }) {
  const operator = await requireOperator();
  const { onboard } = await searchParams;
  const [orgs, plans] = await withPlatform((db) => Promise.all([listOrganizations(db), listPlans(db)]));
  const canOnboard = operator.role === "platform_admin" && isProvisionerConfigured();

  return (
    <PageShell>
      <PageHeader
        icon={Building2}
        title="Organisations"
        description="Each client organisation, its plan and its clubs. Counts only: member data is never shown here."
        actions={
          <OnboardOrganizationDialog
            plans={plans.filter((p) => p.isActive).map((p) => ({ id: p.id, name: p.name, maxClubs: p.maxClubs }))}
            timezones={timezoneOptions()}
            defaultOpen={onboard === "1"}
            enabled={canOnboard}
          />
        }
      />

      {!isProvisionerConfigured() && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          Onboarding and admin rescue are switched off because <code>PROVISIONER_DATABASE_URL</code> is not configured.
        </div>
      )}

      <Panel flush title={`${orgs.length} organisation${orgs.length === 1 ? "" : "s"}`}>
        <DataTable
          rows={orgs}
          rowKey={(o) => o.id}
          empty={<EmptyState icon={Building2} title="No organisations yet" description="Onboard the first client to create its owner and clubs." />}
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
            { key: "status", header: "Status", cell: (o) => <StatusBadge tone={o.status === "active" ? "success" : "danger"}>{o.status}</StatusBadge> },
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
