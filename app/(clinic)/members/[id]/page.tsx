import Link from "next/link";
import { notFound } from "next/navigation";
import { Apple, DoorOpen, LogIn, LogOut, MessageCircle, Smartphone, UserCircle } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { ConfirmAction } from "@/components/app/dialogs";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { recordAudit } from "@/lib/audit";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { currencySymbol } from "@/lib/currency";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { getRequestMeta } from "@/lib/request";
import { daysBetween, formatDuration, memberAlerts, visitsRemaining } from "@/features/attendance/visit-rules";
import { listPlans } from "@/features/billing/billing.service";
import { balanceDue, paymentStatus, planPackageStart, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { ageToday } from "@/features/members/member-rules";
import { memberProfile } from "@/features/members/members.service";
import { withClub } from "@/features/club/page-data";
import { cancelVisitAction, checkInAction, checkOutAction } from "@/features/club/attendance.actions";
import { forgetDevicesAction } from "@/features/club/members.actions";
import { EditMemberDialog, SellPackageDialog } from "../MemberForms";

export const metadata = { title: "Member" };

const SUB_TONE: Record<string, BadgeTone> = { active: "success", pending_payment: "warning", expired: "neutral", cancelled: "danger" };
const SUB_LABEL: Record<string, string> = { active: "Active", pending_payment: "Awaiting payment", expired: "Expired", cancelled: "Cancelled" };
const BILLING_LABEL: Record<string, string> = { covered: "Package", to_bill: "To bill", billed: "Billed", free_trial: "Free trial", waived: "Waived" };

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "members:read" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const meta = await getRequestMeta();

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const profile = await memberProfile(tx, id, today, rules);
    if (!profile) return null;
    await recordAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "MEMBER_VIEWED", targetType: "member", targetId: id, memberId: id, meta });
    const plans = can(ctx, "billing:manage") ? await listPlans(tx) : [];
    return { club, rules, today, profile, plans };
  });
  if (!data) notFound();

  const { club, rules, today, profile } = data;
  const { member, current, summary, openVisit } = profile;
  const tz = club.timezone;
  const age = ageToday({ age: member.age, ageRecordedOn: member.ageRecordedOn, dateOfBirth: member.dateOfBirth }, today);
  const alerts = memberAlerts({ sub: current, today, expiryDays: rules["alerts.expiryDays"], lowVisits: rules["alerts.lowVisits"], daysUntil: (d) => daysBetween(today, d) });
  const canAttend = can(ctx, "attendance:manage") && member.status === "active";
  const showNutrition = ctx.modules.has("nutrition") && can(ctx, "nutrition:read");
  const money = (v: string) => formatMoney(v, club.currency);
  const hasPackage = current && current.status === "active" && (!current.startsOn || current.startsOn <= today) && (!current.endsOn || current.endsOn >= today);
  // The sell dialog's default start: today, or after the running package by the club's renewal rule.
  const activeSubs = profile.subscriptions.filter((s) => s.status === "active");
  const startDefault = planPackageStart({ today, validityDays: 1, rule: rules["packages.renewalStarts"], active: activeSubs });
  const runningSub = activeSubs.find((s) => (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today));

  return (
    <PageShell width="default">
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={UserCircle}
        eyebrow={<span className="font-mono">{member.memberCode}</span>}
        title={member.fullName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {openVisit ? <StatusBadge tone="success">Inside since {formatTime(openVisit.checkInAt, tz)}</StatusBadge> : null}
            {member.status !== "active" && <StatusBadge tone={member.status === "blocked" ? "danger" : "neutral"}>{member.status}</StatusBadge>}
            {alerts.map((a) => (
              <StatusBadge key={a.kind} tone={a.kind === "expiring" || a.kind === "low_visits" ? "warning" : "neutral"}>
                {a.text}
              </StatusBadge>
            ))}
          </span>
        }
        actions={
          <>
            {canAttend &&
              (openVisit ? (
                <ActionButton action={checkOutAction} input={{ memberId: member.id }} variant="primary" size="md" successMessage="Checked out">
                  <LogOut className="h-4 w-4" /> Check out
                </ActionButton>
              ) : (
                <>
                  <ActionButton action={checkInAction} input={{ memberId: member.id }} variant="primary" size="md" successMessage={hasPackage ? "Checked in" : "Checked in: visit marked to bill"}>
                    <LogIn className="h-4 w-4" /> Check in
                  </ActionButton>
                  {!hasPackage && (
                    <ActionButton action={checkInAction} input={{ memberId: member.id, billingOverride: "free_trial" }} variant="secondary" size="md" successMessage="Checked in as a free trial">
                      Free trial visit
                    </ActionButton>
                  )}
                </>
              ))}
            {can(ctx, "billing:manage") && data.plans.length > 0 && member.status !== "blocked" && (
              <SellPackageDialog
                memberId={member.id}
                plans={data.plans.map((p) => ({ id: p.id, name: p.name, price: p.price, paidVisits: p.paidVisits, freeVisits: p.freeVisits, validityDays: p.validityDays }))}
                methods={rules["billing.methods"]}
                referenceRequired={rules["billing.referenceRequired"]}
                currencySymbol={currencySymbol(club.currency)}
                discountNote={`Up to ${can(ctx, "billing:discount") ? rules["billing.discountManager"] : rules["billing.discountReception"]}% with a reason.`}
                today={today}
                defaultStart={startDefault.ok ? startDefault.plan.startsOn : today}
                runningEndsOn={runningSub?.endsOn ?? null}
                label={hasPackage ? "Renew" : "Sell package"}
              />
            )}
          </>
        }
      />

      <div className="grid gap-8 lg:grid-cols-5">
        <Panel title="Package" className="lg:col-span-3">
          {current ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{(current.planSnapshot as { name?: string }).name ?? "Package"}</p>
                  <p className="text-sm text-zinc-500">
                    {current.startsOn ? `${formatDate(current.startsOn, tz)} to ${formatDate(current.endsOn, tz)}` : current.requestedStart ? `From ${formatDate(current.requestedStart, tz)}, once paid` : "Starts once paid"}
                  </p>
                </div>
                <StatusBadge tone={current.endsOn && current.endsOn < today ? "neutral" : current.status === "active" && current.startsOn && current.startsOn > today ? "warning" : SUB_TONE[current.status]}>
                  {current.status === "active" && current.endsOn && current.endsOn < today
                    ? "Ended"
                    : current.status === "active" && current.startsOn && current.startsOn > today
                      ? "Not started yet"
                      : SUB_LABEL[current.status]}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-3 gap-3 text-center">
                {[
                  { label: "Visits left", value: visitsRemaining(current) },
                  { label: "Used", value: current.visitsConsumed },
                  { label: "Of", value: current.visitsAllocated },
                ].map((s) => (
                  <div key={s.label} className="rounded-2xl bg-zinc-50 py-4 dark:bg-zinc-800/60">
                    <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">{s.value}</p>
                    <p className="text-xs text-zinc-500">{s.label}</p>
                  </div>
                ))}
              </div>
              {summary.remaining !== visitsRemaining(current) && <p className="text-sm text-zinc-500">{summary.remaining} visits left across all running and upcoming packages.</p>}
              {current.carriedOver > 0 && <p className="text-sm text-zinc-500">Includes {current.carriedOver} visits carried over.</p>}
            </div>
          ) : (
            <EmptyState icon={DoorOpen} title="No package" description="Sell a package, or check the member in and bill the visit." />
          )}
        </Panel>

        <Panel
          title="Details"
          className="lg:col-span-2"
          actions={
            can(ctx, "members:write") ? (
              <EditMemberDialog
                member={{ id: member.id, fullName: member.fullName, mobile: member.mobile, email: member.email, sex: member.sex, dateOfBirth: member.dateOfBirth, age, heightCm: member.heightCm, notes: member.notes, status: member.status }}
              />
            ) : undefined
          }
        >
          <DetailList
            items={[
              {
                label: "Mobile",
                value: (
                  <a href={whatsappLink(member.mobile, `Hello ${member.fullName.split(" ")[0]},`)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 hover:underline">
                    {formatMobile(member.mobile)} <MessageCircle className="h-3.5 w-3.5 text-zinc-400" />
                  </a>
                ),
              },
              { label: "Age", value: age !== null ? `${age} years` : null },
              { label: "Sex", value: member.sex },
              { label: "Weight / height", value: [member.weightKg && `${Number(member.weightKg)} kg`, member.heightCm && `${Number(member.heightCm)} cm`].filter(Boolean).join(" · ") || null },
              { label: "Email", value: member.email },
              { label: "Member since", value: formatDate(member.createdAt, tz) },
              ...(showNutrition ? [{ label: "Next assessment", value: member.nextAssessmentOn ? formatDate(member.nextAssessmentOn, tz) : "Not set" }] : []),
            ]}
          />
          {member.notes && <p className="mt-5 whitespace-pre-wrap rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{member.notes}</p>}
        </Panel>
      </div>

      <Panel flush title="Visits" description="The latest 30.">
        <DataTable
          rows={profile.visits}
          rowKey={(v) => v.id}
          empty={<EmptyState icon={DoorOpen} title="No visits yet" />}
          columns={[
            { key: "in", header: "Checked in", cell: (v) => formatDateTime(v.checkInAt, tz) },
            { key: "out", header: "Out", hideOnMobile: true, cell: (v) => (v.checkOutAt ? formatTime(v.checkOutAt, tz) : v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : "—") },
            { key: "dur", header: "Time", hideOnMobile: true, cell: (v) => (v.durationMinutes !== null && v.closedReason !== "cancelled" ? formatDuration(v.durationMinutes) : "—") },
            {
              key: "bill",
              header: "Billing",
              cell: (v) =>
                v.closedReason === "cancelled" ? (
                  <StatusBadge>Cancelled</StatusBadge>
                ) : (
                  <StatusBadge tone={v.billingStatus === "to_bill" ? "warning" : v.billingStatus === "covered" ? "accent" : "neutral"}>{BILLING_LABEL[v.billingStatus] ?? v.billingStatus}</StatusBadge>
                ),
            },
            {
              key: "act",
              header: "",
              align: "right",
              cell: (v) =>
                v.status === "open" && can(ctx, "attendance:manage") ? (
                  <ReasonDialog action={cancelVisitAction} hidden={{ visitId: v.id }} trigger="Undo check-in" title="Undo this check-in?" description="For a check-in made by mistake. A held package visit goes back to the package." submitLabel="Undo check-in" successMessage="Check-in undone" />
                ) : v.billingStatus === "to_bill" && !v.invoiceId && can(ctx, "billing:manage") ? (
                  <ButtonLink href="/billing?tab=unbilled" variant="ghost" size="sm">
                    Bill
                  </ButtonLink>
                ) : null,
            },
          ]}
        />
      </Panel>

      {can(ctx, "billing:read") && (
        <Panel flush title="Invoices">
          <DataTable
            rows={profile.invoices}
            rowKey={(i) => i.id}
            empty={<p className="px-6 py-2 text-sm text-zinc-500 lg:px-8">No invoices yet.</p>}
            columns={[
              {
                key: "no",
                header: "Invoice",
                cell: (i) => (
                  <Link href={`/billing/${i.id}`} className="hover:underline">
                    <span className="font-mono text-sm">{i.number}</span>
                    <span className="block text-xs text-zinc-500">{i.description}</span>
                  </Link>
                ),
              },
              { key: "date", header: "Date", hideOnMobile: true, cell: (i) => formatDate(i.issuedAt, tz) },
              { key: "total", header: "Total", align: "right", cell: (i) => money(i.total) },
              { key: "due", header: "Due", align: "right", hideOnMobile: true, cell: (i) => (i.status === "void" ? "—" : money(balanceDue(i))) },
              {
                key: "status",
                header: "",
                align: "right",
                cell: (i) => {
                  const s = paymentStatus(i);
                  return <StatusBadge tone={s === "paid" ? "success" : s === "void" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[s]}</StatusBadge>;
                },
              },
            ]}
          />
        </Panel>
      )}

      {profile.subscriptions.length > 1 && (
        <Panel flush title="Package history">
          <DataTable
            rows={profile.subscriptions}
            rowKey={(s) => s.id}
            columns={[
              { key: "name", header: "Package", cell: (s) => (s.planSnapshot as { name?: string }).name ?? "Package" },
              { key: "dates", header: "Dates", hideOnMobile: true, cell: (s) => (s.startsOn ? `${formatDate(s.startsOn, tz)} – ${formatDate(s.endsOn, tz)}` : s.requestedStart && s.status === "pending_payment" ? `From ${formatDate(s.requestedStart, tz)}, once paid` : "Not started") },
              { key: "visits", header: "Visits", cell: (s) => `${s.visitsConsumed} / ${s.visitsAllocated}` },
              { key: "status", header: "", align: "right", cell: (s) => <StatusBadge tone={SUB_TONE[s.status]}>{SUB_LABEL[s.status] ?? s.status}</StatusBadge> },
            ]}
          />
        </Panel>
      )}

      {showNutrition && (
        <Panel
          flush
          title="Nutrition assessments"
          actions={
            can(ctx, "nutrition:write") ? (
              <ButtonLink href={`/nutrition/new?member=${member.id}`} size="sm">
                <Apple className="h-4 w-4" /> New assessment
              </ButtonLink>
            ) : undefined
          }
        >
          {profile.assessments.length === 0 ? (
            <p className="px-6 py-4 text-sm text-zinc-500 lg:px-8">No assessments yet. The first one becomes the baseline for later comparisons.</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {profile.assessments.map((a, i) => (
                <li key={a.id}>
                  <Link href={`/nutrition/${a.id}`} className="flex items-center justify-between px-6 py-3 hover:bg-zinc-50 lg:px-8 dark:hover:bg-zinc-800/40">
                    <span className="text-sm text-zinc-800 dark:text-zinc-200">
                      {formatDate(a.assessedOn, tz)}
                      {i === profile.assessments.length - 1 && <StatusBadge className="ml-2">Baseline</StatusBadge>}
                    </span>
                    <span className="text-sm text-zinc-500">
                      {Number(a.weightKg)} kg · BMI {Number(a.bmi)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      )}

      {can(ctx, "members:write") && (
        <Panel title="Phones" description="Phones that remember this member open their status page straight away.">
          <ConfirmAction
            action={forgetDevicesAction}
            input={{ memberId: member.id }}
            trigger={
              <>
                <Smartphone className="h-4 w-4" /> Forget all phones
              </>
            }
            title="Forget all phones?"
            description="Every phone that remembers this member must enter the mobile number again. Use this if a phone was lost or shared."
            confirmLabel="Forget phones"
            successMessage="Phones forgotten"
          />
        </Panel>
      )}
      <p className="text-center text-xs text-zinc-400">
        <Link href="/members" className={buttonClass("ghost", "sm")}>
          Back to members
        </Link>
      </p>
    </PageShell>
  );
}
