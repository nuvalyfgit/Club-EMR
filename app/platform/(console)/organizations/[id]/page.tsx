import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Building2, Download, ReceiptIndianRupee as Receipt } from "lucide-react";
import { z } from "zod";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { DataTable } from "@/components/app/data-table";
import { StatusBadge } from "@/components/app/status-badge";
import { buttonClass } from "@/components/app/buttons";
import { requireOperator } from "@/lib/auth/platform-session";
import { isProvisionerConfigured, withPlatform, withProvisioner } from "@/lib/db";
import { getOrganization, listOrganizationPayments } from "@/features/platform/organizations.service";
import { listPlans } from "@/features/platform/plans.service";
import { activeAdminCounts, listOrgAdmins } from "@/features/platform/onboarding.service";
import { getClinicSeats } from "@/features/platform/seats.service";
import { BILLING_CYCLES, PAYMENT_METHODS, nextBillingPeriod, subscriptionLabel, subscriptionState, type BillingCycle } from "@/features/platform/subscription-rules";
import { MODULES, isModuleKey } from "@/lib/access/modules";
import { formatDate, formatDateTime, formatRelative, PLATFORM_TIMEZONE } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { todayInTimeZone } from "@/lib/time";
import { timezoneOptions } from "@/lib/timezones";
import {
  AddOwnerDialog,
  AppointOwnerDialog,
  ChangeAdminEmailDialog,
  ClinicSeatsDialog,
  ClubStatusControl,
  OrganizationAccountForm,
  OrganizationContactForm,
  OrganizationPlanForm,
  OrganizationStatusControl,
  RecordPaymentDialog,
  RescueAdminButton,
  SendInviteButton,
} from "./OrganizationControls";

export const metadata = { title: "Organisation · Super Admin" };

const moduleName = (m: string) => (isModuleKey(m) ? MODULES[m].name : m);

export default async function OrganizationDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const operator = await requireOperator();
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const [org, plans, payments] = await withPlatform((db) => Promise.all([getOrganization(db, id), listPlans(db), listOrganizationPayments(db, id)]));
  if (!org) notFound();
  const seats = await withPlatform((db) => Promise.all(org.clubs.map((c) => getClinicSeats(db, c.id))));

  const isPlatformAdmin = operator.role === "platform_admin";
  const provisioner = isProvisionerConfigured();
  const [admins, activeCounts] =
    provisioner && isPlatformAdmin
      ? await withProvisioner(async (tx) => [await listOrgAdmins(tx, org.id), await activeAdminCounts(tx, [org.id])] as const)
      : [[], null];
  const activeAdmins = activeCounts ? (activeCounts.get(org.id) ?? 0) : org.adminsTotal;

  const today = todayInTimeZone(org.timezone);
  const sub = subscriptionState(org, today);
  const subLabel = subscriptionLabel(sub);
  const cycle = (org.billingCycle as BillingCycle | null) ?? null;
  const period = nextBillingPeriod(org.paidUntil, cycle, today);
  const methodLabel = (m: string) => PAYMENT_METHODS.find((p) => p.value === m)?.label ?? m;
  const moduleNames = Object.fromEntries(plans.flatMap((p) => p.modules).map((m) => [m, moduleName(m)]));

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
            <StatusBadge tone={org.status === "active" ? "success" : "danger"}>{org.status === "active" ? "Active" : "Suspended"}</StatusBadge>
            {org.status === "active" && <StatusBadge tone={subLabel.tone}>{subLabel.text}</StatusBadge>}
            {!org.planId && <StatusBadge tone="warning">No plan</StatusBadge>}
            <span>Onboarded {formatDate(org.createdAt, PLATFORM_TIMEZONE)}</span>
          </span>
        }
        actions={
          <>
            <a href={`/api/platform/organizations/${org.id}/export`} className={buttonClass("secondary", "md")}>
              <Download className="h-4 w-4" aria-hidden /> Export
            </a>
            {isPlatformAdmin && <OrganizationStatusControl id={org.id} name={org.name} status={org.status} />}
          </>
        }
      />

      {org.status === "suspended" && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
          <p className="font-semibold">Suspended {formatDateTime(org.suspendedAt, PLATFORM_TIMEZONE)}</p>
          {org.suspendedReason && <p className="mt-1">{org.suspendedReason}</p>}
          <p className="mt-2 text-xs">
            Members&apos; packages keep running down while the organisation is suspended. Extending them on restore is done per member from the Admin panel (the console has no access to member data).
          </p>
        </div>
      )}
      {org.status === "active" && org.readOnly && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <p className="font-semibold">Read-only</p>
          <p className="mt-1">Admins and staff can view and export but cannot change anything. Members can still check in. Turn it off in Account below, or when recording a payment.</p>
        </div>
      )}
      {!org.planId && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
          <p className="font-semibold">No plan</p>
          <p className="mt-1">This organisation has no limits and every optional module off. Choose a plan below.</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Plan"
          description={[org.maxClubs ? `Up to ${org.maxClubs} clubs` : "No limit on clubs", org.maxAdmins ? `up to ${org.maxAdmins} admin users` : "no limit on admin users"].join(", ") + "."}
        >
          <DetailList
            items={[
              { label: "Current plan", value: org.planName ?? "No plan" },
              { label: "Modules", value: org.modules.length ? org.modules.map(moduleName).join(", ") : "Core only" },
              { label: "Clubs", value: org.maxClubs ? `${org.clubs.length} of ${org.maxClubs}` : org.clubs.length },
              { label: "Active admin users", value: org.maxAdmins ? `${activeAdmins} of ${org.maxAdmins}` : activeAdmins },
            ]}
          />
          {isPlatformAdmin && (
            <div className="mt-5">
              <OrganizationPlanForm
                organizationId={org.id}
                planId={org.planId}
                plans={plans.map((p) => ({ id: p.id, name: p.name, maxClubs: p.maxClubs, maxAdmins: p.maxAdmins, modules: p.modules, isActive: p.isActive }))}
                usage={{ clubs: org.clubs.length, admins: activeAdmins }}
                moduleNames={moduleNames}
              />
            </div>
          )}
        </Panel>
        <Panel title="Contact">
          <OrganizationContactForm organizationId={org.id} name={org.name} contactName={org.contactName} contactEmail={org.contactEmail} contactPhone={org.contactPhone} />
        </Panel>
      </div>

      <Panel
        flush
        title="Subscription with NuvaLyf"
        description={
          org.planPrice
            ? `${formatMoney(org.planPrice, "INR")} ${BILLING_CYCLES.find((c) => c.value === cycle)?.label.toLowerCase() ?? "(billing cycle not set on the plan)"}.`
            : "The plan has no price set."
        }
        actions={isPlatformAdmin ? <RecordPaymentDialog organizationId={org.id} defaultAmount={org.planPrice} period={period} readOnly={org.readOnly} /> : undefined}
      >
        <div className="px-6 pb-4 lg:px-8">
          <DetailList
            items={[
              { label: "State", value: <StatusBadge tone={subLabel.tone}>{subLabel.text}</StatusBadge> },
              { label: "Trial ends", value: org.trialEndsOn ? formatDate(org.trialEndsOn, "UTC") : "No trial" },
              { label: "Paid up to", value: org.paidUntil ? formatDate(org.paidUntil, "UTC") : "Nothing recorded" },
              { label: "Next period", value: `${formatDate(period.from, "UTC")} to ${formatDate(period.to, "UTC")}` },
            ]}
          />
        </div>
        <DataTable
          rows={payments}
          rowKey={(p) => p.id}
          empty={<EmptyState icon={Receipt} title="No payments recorded" description="Payments the organisation makes to NuvaLyf appear here." />}
          columns={[
            { key: "date", header: "Recorded", cell: (p) => formatDate(p.createdAt, PLATFORM_TIMEZONE) },
            { key: "amount", header: "Amount", align: "right", cell: (p) => <span className="font-medium tabular-nums">{formatMoney(p.amount, "INR")}</span> },
            { key: "period", header: "Period", cell: (p) => `${formatDate(p.periodFrom, "UTC")} – ${formatDate(p.periodTo, "UTC")}` },
            {
              key: "method",
              header: "Method",
              hideOnMobile: true,
              cell: (p) => (
                <span>
                  {methodLabel(p.method)}
                  {p.reference && <span className="block font-mono text-xs text-zinc-500">{p.reference}</span>}
                </span>
              ),
            },
            { key: "by", header: "Recorded by", hideOnMobile: true, cell: (p) => p.recordedByName ?? "—" },
          ]}
        />
      </Panel>

      {isPlatformAdmin && (
        <Panel title="Account" description="What the organisation's admins see, read-only mode, time zone and trial.">
          <OrganizationAccountForm
            organizationId={org.id}
            notice={org.notice}
            readOnly={org.readOnly}
            timezone={org.timezone}
            trialEndsOn={org.trialEndsOn}
            timezones={timezoneOptions(org.timezone)}
          />
        </Panel>
      )}

      <Panel flush title={`Clubs (${org.clubs.length})`} description="Club staff sign in at /login?club=<club code>.">
        <DataTable
          rows={org.clubs.map((c, i) => ({ ...c, seats: seats[i] }))}
          rowKey={(c) => c.id}
          empty={<EmptyState icon={Building2} title="No clubs" description="Clubs are added from the organisation's Admin panel." />}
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
            {
              key: "status",
              header: "Status",
              cell: (c) =>
                c.status === "active" ? (
                  <StatusBadge tone="success">Active</StatusBadge>
                ) : c.status === "closed" ? (
                  <span title={c.closedReason ? `Deleted by the owner: ${c.closedReason}` : "Deleted by the owner"}>
                    <StatusBadge tone="neutral">Deleted</StatusBadge>
                    {c.closedAt && <span className="block text-xs text-zinc-500">{formatDateTime(c.closedAt, PLATFORM_TIMEZONE)}</span>}
                  </span>
                ) : (
                  <span title={c.suspendedReason ?? undefined}>
                    <StatusBadge tone="danger">Suspended</StatusBadge>
                    <span className="block text-xs text-zinc-500">{c.suspendedBy === "organization" ? "by the owner" : "by NuvaLyf"}</span>
                  </span>
                ),
            },
            { key: "staff", header: "Active staff", hideOnMobile: true, cell: (c) => c.staffActive },
            { key: "members", header: "Members", hideOnMobile: true, cell: (c) => c.membersTotal.toLocaleString("en-IN") },
            { key: "activity", header: "Last activity", hideOnMobile: true, cell: (c) => formatRelative(c.lastActivityAt) },
            {
              key: "actions",
              header: "",
              cell: (c) =>
                isPlatformAdmin ? (
                  <div className="flex justify-end gap-2">
                    <ClinicSeatsDialog clinicId={c.id} name={c.name} seats={c.seats} />
                    <ClubStatusControl id={c.id} name={c.name} status={c.status} />
                  </div>
                ) : null,
            },
          ]}
        />
      </Panel>

      {isPlatformAdmin && (
        <Panel
          flush
          title="Admin panel users"
          description="Rescue issues a new one-time password when an admin is locked out. Email changes the sign-in address; Make owner hands over the organisation."
          actions={provisioner ? <AddOwnerDialog organizationId={org.id} /> : undefined}
        >
          <DataTable
            rows={admins}
            rowKey={(a) => a.id}
            empty={
              <EmptyState
                icon={Building2}
                title={provisioner ? "No admin users" : "Admin users are not available"}
                description={provisioner ? "Add an owner so someone can run this organisation." : "PROVISIONER_DATABASE_URL is not configured on this server."}
              />
            }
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
              { key: "status", header: "Status", cell: (a) => <StatusBadge tone={a.status === "active" ? "success" : "neutral"}>{a.status === "active" ? "Active" : "Disabled"}</StatusBadge> },
              { key: "login", header: "Last sign-in", hideOnMobile: true, cell: (a) => formatRelative(a.lastLoginAt) },
              {
                key: "actions",
                header: "",
                cell: (a) => (
                  <div className="flex flex-wrap justify-end gap-1">
                    {a.status === "active" && !a.lastLoginAt && <SendInviteButton organizationId={org.id} adminId={a.id} email={a.email} />}
                    <ChangeAdminEmailDialog organizationId={org.id} adminId={a.id} email={a.email} />
                    {a.status === "active" && !a.isOwner && <AppointOwnerDialog organizationId={org.id} adminId={a.id} email={a.email} />}
                    <RescueAdminButton organizationId={org.id} adminId={a.id} email={a.email} disabled={a.status !== "active"} />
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
