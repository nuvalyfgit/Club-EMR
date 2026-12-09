import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2 } from "lucide-react";
import { z } from "zod";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { FormDialog } from "@/components/app/dialogs";
import { StatusBadge } from "@/components/app/status-badge";
import { requireOperator } from "@/lib/auth/platform-session";
import { isProvisionerConfigured, withPlatform, withProvisioner } from "@/lib/db";
import { getOrganization } from "@/features/platform/organizations.service";
import { listPlans } from "@/features/platform/plans.service";
import { listOrgAdmins } from "@/features/platform/onboarding.service";
import { getClinicSeats } from "@/features/platform/seats.service";
import { MODULES, isModuleKey } from "@/lib/access/modules";
import { formatDate, formatDateTime, formatRelative, PLATFORM_TIMEZONE } from "@/lib/format";
import {
  ClinicSeatsForm,
  ClubStatusControl,
  OrganizationContactForm,
  OrganizationPlanForm,
  OrganizationStatusControl,
  RescueAdminButton,
} from "./OrganizationControls";

export const metadata = { title: "Organisation · Super Admin" };

export default async function OrganizationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const [org, plans] = await withPlatform((db) => Promise.all([getOrganization(db, id), listPlans(db)]));
  if (!org) notFound();
  const seats = await withPlatform((db) => Promise.all(org.clubs.map((c) => getClinicSeats(db, c.id))));

  const isPlatformAdmin = operator.role === "platform_admin";
  const admins = isProvisionerConfigured() && isPlatformAdmin ? await withProvisioner((tx) => listOrgAdmins(tx, org.id)) : [];

  return (
    <PageShell width="default">
      <Link href="/platform/organizations" className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-900 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" /> All organisations
      </Link>

      <PageHeader
        icon={Building2}
        eyebrow={<span className="font-mono normal-case tracking-normal">{org.code}</span>}
        title={org.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={org.status === "active" ? "success" : "danger"}>{org.status}</StatusBadge>
            <span>Onboarded {formatDate(org.createdAt, PLATFORM_TIMEZONE)}</span>
          </span>
        }
        actions={isPlatformAdmin ? <OrganizationStatusControl id={org.id} name={org.name} status={org.status} /> : undefined}
      />

      {org.status === "suspended" && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          <p className="font-semibold">Suspended {formatDateTime(org.suspendedAt, PLATFORM_TIMEZONE)}</p>
          {org.suspendedReason && <p className="mt-1">{org.suspendedReason}</p>}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Plan" description={org.maxClubs ? `Up to ${org.maxClubs} clubs.` : "No limit on clubs."}>
          <DetailList
            items={[
              { label: "Current plan", value: org.planName ?? "No plan" },
              {
                label: "Modules",
                value: org.modules.length ? org.modules.map((m) => (isModuleKey(m) ? MODULES[m].name : m)).join(", ") : "Core only",
              },
            ]}
          />
          {isPlatformAdmin && (
            <div className="mt-5">
              <OrganizationPlanForm
                organizationId={org.id}
                planId={org.planId}
                plans={plans.filter((p) => p.isActive || p.id === org.planId).map((p) => ({ id: p.id, name: p.name, maxClubs: p.maxClubs }))}
              />
            </div>
          )}
        </Panel>
        <Panel title="Contact">
          <OrganizationContactForm organizationId={org.id} name={org.name} contactName={org.contactName} contactEmail={org.contactEmail} contactPhone={org.contactPhone} />
        </Panel>
      </div>

      <Panel flush title={`Clubs (${org.clubs.length})`} description="Club staff sign in at /login?club=<club code>.">
        <DataTable
          rows={org.clubs.map((c, i) => ({ ...c, seats: seats[i] }))}
          rowKey={(c) => c.id}
          columns={[
            {
              key: "name",
              header: "Club",
              cell: (c) => (
                <div>
                  <p className="font-semibold text-zinc-900 dark:text-zinc-100">{c.name}</p>
                  <p className="font-mono text-xs text-zinc-500">{c.code}</p>
                </div>
              ),
            },
            { key: "status", header: "Status", cell: (c) => <StatusBadge tone={c.status === "active" ? "success" : "danger"}>{c.status}</StatusBadge> },
            { key: "staff", header: "Active staff", hideOnMobile: true, cell: (c) => c.staffActive },
            { key: "members", header: "Members", hideOnMobile: true, cell: (c) => c.membersTotal.toLocaleString("en-IN") },
            { key: "activity", header: "Last activity", hideOnMobile: true, cell: (c) => formatRelative(c.lastActivityAt) },
            {
              key: "actions",
              header: "",
              cell: (c) =>
                isPlatformAdmin ? (
                  <div className="flex justify-end gap-2">
                    <FormDialog title={`Account limits · ${c.name}`} variant="secondary" size="sm" wide trigger="Limits">
                      {() => <ClinicSeatsForm clinicId={c.id} seats={c.seats} />}
                    </FormDialog>
                    <ClubStatusControl id={c.id} name={c.name} status={c.status} />
                  </div>
                ) : null,
            },
          ]}
        />
      </Panel>

      {isPlatformAdmin && (
        <Panel flush title="Admin panel users" description="Rescue issues a new one-time password when an admin is locked out.">
          <DataTable
            rows={admins}
            rowKey={(a) => a.id}
            columns={[
              {
                key: "name",
                header: "Admin",
                cell: (a) => (
                  <div>
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      {a.name} {a.isOwner && <StatusBadge tone="info">Owner</StatusBadge>}
                    </p>
                    <p className="text-xs text-zinc-500">{a.email}</p>
                  </div>
                ),
              },
              { key: "status", header: "Status", cell: (a) => <StatusBadge tone={a.status === "active" ? "success" : "neutral"}>{a.status}</StatusBadge> },
              { key: "login", header: "Last sign-in", hideOnMobile: true, cell: (a) => formatRelative(a.lastLoginAt) },
              {
                key: "rescue",
                header: "",
                cell: (a) => (
                  <div className="flex justify-end">
                    <RescueAdminButton organizationId={org.id} adminId={a.id} email={a.email} />
                  </div>
                ),
              },
            ]}
          />
        </Panel>
      )}
    </PageShell>
  );
}
