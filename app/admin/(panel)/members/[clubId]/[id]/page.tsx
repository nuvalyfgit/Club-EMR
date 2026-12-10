import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { User } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { recordAudit } from "@/lib/audit";
import { getRequestMeta } from "@/lib/request";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatMoney, toMinor } from "@/lib/money";
import { formatMobile } from "@/lib/phone";
import { memberProfile } from "@/features/members/members.service";
import { paymentStatus, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { inClub } from "@/features/admin/page-data";
import { AdjustVisitsDialog, RefundDialog, VoidInvoiceButton } from "@/components/admin/billing-tools";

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
              { label: "Status", value: member.status === "active" ? <StatusBadge tone="success">Active</StatusBadge> : <StatusBadge>{member.status}</StatusBadge> },
              { label: "Joined", value: formatDate(member.createdAt, tz) },
              { label: "Visits left", value: profile.summary.remaining },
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
            { key: "dates", header: "Valid", cell: (s) => (s.startsOn ? `${formatDate(s.startsOn, tz)} – ${formatDate(s.endsOn, tz)}` : s.requestedStart && s.status === "pending_payment" ? `From ${formatDate(s.requestedStart, tz)}, once paid` : "Not started") },
            { key: "visits", header: "Used / total", align: "right", cell: (s) => `${s.visitsConsumed} / ${s.visitsAllocated}` },
            { key: "status", header: "Status", cell: (s) => <StatusBadge tone={s.status === "active" ? "success" : "neutral"}>{s.status}</StatusBadge> },
            { key: "adjust", header: "", align: "right", cell: (s) => (s.status === "active" || s.status === "pending" ? <AdjustVisitsDialog clubId={club.id} subscriptionId={s.id} /> : null) },
          ]}
        />
      </Panel>

      <Panel flush title="Invoices">
        <DataTable
          rows={profile.invoices}
          rowKey={(i) => i.id}
          empty={<EmptyState icon={User} title="No invoices" />}
          columns={[
            { key: "n", header: "Invoice", cell: (i) => <span><span className="font-mono text-xs">{i.number}</span><span className="block text-xs text-zinc-500">{i.description}</span></span> },
            { key: "d", header: "Date", hideOnMobile: true, cell: (i) => formatDate(i.issuedAt, tz) },
            { key: "t", header: "Total", align: "right", cell: (i) => money(i.total) },
            { key: "s", header: "Status", cell: (i) => { const st = paymentStatus(i); return <StatusBadge tone={st === "paid" ? "success" : st === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[st]}</StatusBadge>; } },
            {
              key: "a",
              header: "",
              align: "right",
              cell: (i) =>
                i.status === "void" ? null : (
                  <span className="flex justify-end gap-1.5">
                    {toMinor(i.amountPaid) > 0 && <RefundDialog clubId={club.id} invoiceId={i.id} number={i.number} maxAmount={i.amountPaid} />}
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
            { key: "b", header: "Billing", hideOnMobile: true, cell: (v) => v.billingStatus.replace("_", " ") },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
