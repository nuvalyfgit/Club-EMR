import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { User } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { hasAdminPermission } from "@/lib/access/admin-permissions";
import { recordAudit } from "@/lib/audit";
import { getRequestMeta } from "@/lib/request";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney, toMinor } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { memberProfile } from "@/features/members/members.service";
import { CONSENT_PURPOSES, CONSENT_PURPOSE_LABELS } from "@/features/members/privacy.service";
import { balanceDue, paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { MEMBER_STATUS_LABELS, memberStatusTone, SUBSCRIPTION_STATUS_LABELS, visitBillingLabel, visitBillingTone } from "@/features/attendance/visit-labels";
import { inClub } from "@/features/admin/page-data";
import { PackageMenu, RefundDialog, VoidInvoiceButton, WriteOffButton } from "@/components/admin/billing-tools";
import { MemberPrivacyTools, type ConsentState } from "@/components/app/privacy-tools";
import { adminAnonymiseMemberAction, adminWithdrawConsentAction } from "@/features/admin/org-admin.actions";

export const metadata = { title: "Member" };

export default async function AdminMemberPage({ params }: { params: Promise<{ clubId: string; id: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const { clubId, id } = await params;
  const club = ctx.clubs.find((c) => c.id === clubId);
  if (!club || !/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const meta = await getRequestMeta();

  const data = await inClub(ctx, club, async (tx, scope) => {
    const profile = await memberProfile(tx, id, scope.today, scope.rules);
    if (profile) await recordAudit(tx, { clinicId: club.id, actorType: "admin", actorUserId: ctx.id, action: "MEMBER_VIEWED", targetType: "member", targetId: id, memberId: id, meta });
    return { profile, scope };
  });
  if (!data.profile) notFound();
  const { profile, scope } = data;
  const { member } = profile;
  const tz = scope.club.timezone;
  const money = (v: string) => formatMoney(v, scope.club.currency);
  const canFinance = hasAdminPermission(ctx, "finance");
  const canPackages = hasAdminPermission(ctx, "packages");
  const canSettings = hasAdminPermission(ctx, "settings");
  const erased = Boolean(member.anonymizedAt);

  // The newest consent per purpose (the table is append-only).
  const consents: ConsentState[] = CONSENT_PURPOSES.map((purpose) => {
    const last = profile.consents.find((c) => c.purpose === purpose);
    return { purpose, label: CONSENT_PURPOSE_LABELS[purpose], granted: last ? last.granted : null, at: last ? formatDateTime(last.createdAt, tz) : null };
  });

  return (
    <PageShell>
      <PageHeader
        icon={User}
        eyebrow={<Link href="/admin/members" className="hover:underline">Members · {scope.club.displayName}</Link>}
        title={member.fullName}
        description={<span className="font-mono">{member.memberCode}</span>}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Profile">
          <DetailList
            items={[
              { label: "Mobile", value: formatMobile(member.mobile) },
              { label: "Status", value: <StatusBadge tone={memberStatusTone(member.status)}>{MEMBER_STATUS_LABELS[member.status] ?? member.status}</StatusBadge> },
              { label: "Joined", value: formatDate(member.createdAt, tz) },
              { label: "Visits left", value: profile.summary.remaining },
              {
                label: "Owes",
                value:
                  toMinor(profile.dues.total) > 0 ? (
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      {money(profile.dues.total)}
                      {profile.dues.overdue && <StatusBadge tone="danger" className="ml-2">Overdue</StatusBadge>}
                    </span>
                  ) : (
                    <span className="text-zinc-500">Nothing</span>
                  ),
              },
            ]}
          />
        </Panel>
        <Panel title="Nutrition">
          {ctx.canViewNutrition ? (
            profile.assessments.length ? (
              <ul className="space-y-1 text-sm">
                {profile.assessments.slice(0, 6).map((a) => (
                  <li key={a.id} className="flex justify-between">
                    <span>{formatDate(a.assessedOn, tz)}</span>
                    <span className="text-zinc-500">{a.weightKg} kg · BMI {a.bmi ?? "—"}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-zinc-500">No assessments yet.</p>
            )
          ) : (
            <p className="text-sm text-zinc-500">{profile.assessments.length} assessment{profile.assessments.length === 1 ? "" : "s"}. Details are visible to admins with nutrition access.</p>
          )}
        </Panel>
      </div>

      <Panel flush title="Packages">
        <DataTable
          rows={profile.subscriptions}
          rowKey={(s) => s.id}
          empty={<EmptyState icon={User} title="No packages" />}
          columns={[
            { key: "name", header: "Package", cell: (s) => String((s.planSnapshot as { name?: string }).name ?? "Package") },
            {
              key: "dates",
              header: "Valid",
              cell: (s) => (
                <span className="text-sm">
                  {s.startsOn ? `${formatDate(s.startsOn, tz)} – ${formatDate(s.endsOn, tz)}` : s.requestedStart && s.status === "pending_payment" ? `From ${formatDate(s.requestedStart, tz)}, once paid` : "Not started"}
                  {s.pausedFrom && s.pausedUntil && s.pausedUntil >= scope.today && <span className="block text-xs text-amber-700 dark:text-amber-400">On hold {formatDate(s.pausedFrom, tz)} – {formatDate(s.pausedUntil, tz)}</span>}
                </span>
              ),
            },
            { key: "visits", header: "Used / total", align: "right", cell: (s) => `${s.visitsConsumed} / ${s.visitsAllocated}` },
            { key: "status", header: "Status", cell: (s) => <StatusBadge tone={s.status === "active" ? "success" : s.status === "pending_payment" ? "warning" : "neutral"}>{SUBSCRIPTION_STATUS_LABELS[s.status] ?? s.status}</StatusBadge> },
            {
              key: "manage",
              header: "",
              align: "right",
              cell: (s) =>
                canPackages && !erased ? (
                  <PackageMenu
                    clubId={club.id}
                    subscriptionId={s.id}
                    status={s.status}
                    paused={Boolean(s.pausedUntil && s.pausedUntil >= scope.today)}
                    started={Boolean(s.startsOn && s.startsOn <= scope.today)}
                    today={scope.today}
                    canRefund={canFinance}
                    currency={scope.club.currency}
                  />
                ) : null,
            },
          ]}
        />
      </Panel>

      <Panel flush title="Invoices" description={toMinor(profile.dues.total) > 0 ? `Owed in all: ${money(profile.dues.total)}` : undefined}>
        <DataTable
          rows={profile.invoices}
          rowKey={(i) => i.id}
          empty={<EmptyState icon={User} title="No invoices" />}
          columns={[
            { key: "n", header: "Invoice", cell: (i) => <span><span className="font-mono text-xs">{i.number}</span><span className="block text-xs text-zinc-500">{i.description}</span></span> },
            { key: "d", header: "Date", hideOnMobile: true, cell: (i) => formatDate(i.issuedAt, tz) },
            { key: "t", header: "Total", align: "right", cell: (i) => money(i.total) },
            { key: "o", header: "Owed", align: "right", cell: (i) => (i.status === "void" || toMinor(balanceDue(i)) === 0 ? <span className="text-zinc-400">—</span> : money(balanceDue(i))) },
            { key: "s", header: "Status", cell: (i) => { const st = paymentStatus(i); return <StatusBadge tone={st === "paid" ? "success" : st === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[st]}</StatusBadge>; } },
            {
              key: "a",
              header: "",
              align: "right",
              cell: (i) =>
                i.status === "void" || !canFinance ? null : (
                  <span className="flex justify-end gap-1.5">
                    {toMinor(i.amountPaid) > 0 && <RefundDialog clubId={club.id} invoiceId={i.id} number={i.number} maxAmount={i.amountPaid} />}
                    {toMinor(i.amountPaid) > 0 && toMinor(balanceDue(i)) > 0 && <WriteOffButton clubId={club.id} invoiceId={i.id} number={i.number} owed={money(balanceDue(i))} />}
                    {toMinor(i.amountPaid) === 0 && <VoidInvoiceButton clubId={club.id} invoiceId={i.id} number={i.number} />}
                  </span>
                ),
            },
          ]}
        />
      </Panel>

      <Panel flush title="Recent visits">
        <DataTable
          rows={profile.visits}
          rowKey={(v) => v.id}
          empty={<EmptyState icon={User} title="No visits yet" />}
          columns={[
            { key: "in", header: "Checked in", cell: (v) => formatDateTime(v.checkInAt, tz) },
            { key: "out", header: "Checked out", cell: (v) => (v.checkOutAt ? formatDateTime(v.checkOutAt, tz) : <StatusBadge tone="success">Inside</StatusBadge>) },
            { key: "b", header: "Billing", hideOnMobile: true, cell: (v) => <StatusBadge tone={visitBillingTone(v.billingStatus)}>{visitBillingLabel(v.billingStatus)}</StatusBadge> },
          ]}
        />
      </Panel>

      <Panel title="Privacy" description="Consents the member gave, a copy of their data, and erasing them on request.">
        <MemberPrivacyTools
          memberId={member.id}
          memberName={member.fullName}
          consents={consents}
          erased={erased}
          hidden={{ clubId: club.id }}
          withdrawAction={canSettings ? adminWithdrawConsentAction : undefined}
          eraseAction={ctx.isOwner ? adminAnonymiseMemberAction : undefined}
          exportHref={ctx.isOwner ? `/api/admin/members/${club.id}/${member.id}/export` : undefined}
        />
      </Panel>
    </PageShell>
  );
}
