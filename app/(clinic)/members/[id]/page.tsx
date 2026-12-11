import Link from "next/link";
import { notFound } from "next/navigation";
import { Apple, DoorOpen, History, LogOut, MessageCircle, PhoneCall, UserCircle } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { ButtonLink, buttonClass } from "@/components/app/buttons";
import { DataTable } from "@/components/app/data-table";
import { LiveRefresh } from "@/components/app/live-refresh";
import { DetailList, EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { recordViewAudit } from "@/lib/audit";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { currencySymbol } from "@/lib/currency";
import { formatDate, formatDateTime, formatRelative, formatTime } from "@/lib/format";
import { formatMoney } from "@/lib/money";
import { formatMobile, whatsappLink } from "@/lib/phone";
import { addDaysToDateString, toZonedDateTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { getRequestMeta } from "@/lib/request";
import { daysBetween, formatDuration, memberAlerts, visitsRemaining } from "@/features/attendance/visit-rules";
import { freeTrialsUsed } from "@/features/attendance/attendance.service";
import { MEMBER_STATUS_LABELS, memberStatusTone, SUBSCRIPTION_STATUS_LABELS, VISIT_CLOSED_LABELS, visitBillingLabel, visitBillingTone } from "@/features/attendance/visit-labels";
import { cancellationQuote, listPlans } from "@/features/billing/billing.service";
import { balanceDue, paymentStatus, planPackageStart, PAYMENT_STATUS_LABELS } from "@/features/billing/billing-rules";
import { packageLedger } from "@/features/billing/subscriptions.service";
import { ageToday } from "@/features/members/member-rules";
import { memberProfile } from "@/features/members/members.service";
import { FOLLOWUP_CHANNEL_LABELS, FOLLOWUP_TOPIC_LABELS, memberFollowupLog, type FollowupChannel, type FollowupTopic } from "@/features/club/renewals.service";
import { withClub } from "@/features/club/page-data";
import { cancelVisitAction, checkOutAction } from "@/features/club/attendance.actions";
import { BillVisitDialog } from "../../billing/BillingForms";
import { CollectDuesDialog } from "../../billing/BillingForms";
import { FollowupDialog } from "../../renewals/FollowupDialog";
import { BodyDialog, EditMemberDialog, SellPackageDialog } from "../MemberForms";
import { CheckInButton, MemberMoreActions, PackageActions, type BillingSetup } from "./ProfileActions";
import { MemberPrivacyTools, type ConsentState } from "@/components/app/privacy-tools";
import { CONSENT_PURPOSES, CONSENT_PURPOSE_LABELS } from "@/features/members/privacy.service";
import { anonymiseMemberAction, withdrawConsentAction } from "@/features/club/members.actions";

export const metadata = { title: "Member" };

const SUB_TONE: Record<string, BadgeTone> = { active: "success", pending_payment: "warning", expired: "neutral", cancelled: "danger" };
const LEDGER_LABELS: Record<string, string> = {
  allocate: "Package visits added",
  reserve: "Held at check-in",
  consume: "Used",
  release: "Check-in undone",
  reverse: "Visit reversed",
  carry_over: "Carried over",
  expire: "Lost when the package ended",
  adjust: "Adjusted",
};

type Snapshot = { name?: string; paidVisits?: number; freeVisits?: number };

export default async function MemberPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "members:read" });
  const { id } = await params;
  const query = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const meta = await getRequestMeta();
  const canBillRead = can(ctx, "billing:read");
  const canSell = can(ctx, "billing:manage");
  const canAdjust = can(ctx, "packages:adjust");

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const profile = await memberProfile(tx, id, today, rules);
    if (!profile) return null;
    await recordViewAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "MEMBER_VIEWED", targetType: "member", targetId: id, memberId: id, meta });
    const plans = canSell ? await listPlans(tx) : [];
    const managed = profile.subscriptions.find((s) => s.status === "active" && (!s.endsOn || s.endsOn >= today)) ?? profile.subscriptions.find((s) => s.status === "pending_payment") ?? null;
    return {
      club,
      rules,
      today,
      profile,
      plans,
      managed,
      quote: managed && canAdjust ? await cancellationQuote(tx, managed.id) : null,
      trialsUsed: await freeTrialsUsed(tx, id),
      ledger: await packageLedger(tx, id, 30),
      followups: await memberFollowupLog(tx, id, 10),
    };
  });
  if (!data) notFound();

  const { club, rules, today, profile } = data;
  const { member, current, summary, openVisit } = profile;
  const tz = club.timezone;
  const symbol = currencySymbol(club.currency);
  const age = ageToday({ age: member.age, ageRecordedOn: member.ageRecordedOn, dateOfBirth: member.dateOfBirth }, today);
  const alerts = memberAlerts({ sub: current, today, expiryDays: rules["alerts.expiryDays"], lowVisits: rules["alerts.lowVisits"], daysUntil: (d) => daysBetween(today, d) });
  const active = member.status === "active";
  const canAttend = can(ctx, "attendance:manage");
  const showNutrition = ctx.modules.has("nutrition") && can(ctx, "nutrition:read");
  const money = (v: string) => formatMoney(v, club.currency);
  const hasPackage = !!current && current.status === "active" && (!current.startsOn || current.startsOn <= today) && (!current.endsOn || current.endsOn >= today) && !(current.pausedFrom && current.pausedUntil && current.pausedFrom <= today && current.pausedUntil >= today) && visitsRemaining(current) > 0;
  const activeSubs = profile.subscriptions.filter((s) => s.status === "active");
  const runningSub = activeSubs.find((s) => (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today));
  // BL-3: a member with no visits left renews from today; otherwise the club's renewal rule decides.
  const startDefault = runningSub && visitsRemaining(runningSub) === 0 ? { ok: true as const, plan: { startsOn: today } } : planPackageStart({ today, validityDays: 1, rule: rules["packages.renewalStarts"], active: activeSubs });
  const discountLimit = can(ctx, "billing:discount") ? rules["billing.discountManager"] : rules["billing.discountReception"];
  const billing: BillingSetup | null = canSell
    ? {
        price: String(rules["billing.singleVisitPrice"]),
        currencySymbol: symbol,
        tax: { enabled: rules["billing.taxEnabled"], rate: rules["billing.taxRate"], inclusive: rules["billing.taxInclusive"] },
        methods: rules["billing.methods"],
        referenceRequired: rules["billing.referenceRequired"],
        discountLimit,
        canDiscountAbove: can(ctx, "billing:discount"),
        today,
        dueDays: rules["billing.dueDays"],
      }
    : null;
  const owes = Number(profile.dues.total) > 0;
  const openDay = openVisit ? toZonedDateTime(openVisit.checkInAt, tz).date : null;
  const snapshot = (current?.planSnapshot ?? {}) as Snapshot;
  const visitsFrom = addDaysToDateString(today, -366) > toZonedDateTime(member.createdAt, tz).date ? addDaysToDateString(today, -366) : toZonedDateTime(member.createdAt, tz).date;

  const sellDialog =
    canSell && data.plans.length > 0 && member.status !== "blocked" ? (
      <SellPackageDialog
        memberId={member.id}
        plans={data.plans.map((p) => ({ id: p.id, name: p.name, price: p.price, paidVisits: p.paidVisits, freeVisits: p.freeVisits, validityDays: p.validityDays }))}
        methods={rules["billing.methods"]}
        referenceRequired={rules["billing.referenceRequired"]}
        currencySymbol={symbol}
        today={today}
        defaultStart={startDefault.ok ? startDefault.plan.startsOn : today}
        runningEndsOn={runningSub?.endsOn ?? null}
        tax={{ enabled: rules["billing.taxEnabled"], rate: rules["billing.taxRate"], inclusive: rules["billing.taxInclusive"] }}
        activation={{ rule: rules["billing.activation"], percent: rules["billing.activationPercent"] }}
        label={runningSub ? "Renew" : "Sell package"}
        discountLimit={discountLimit}
        canDiscountAbove={can(ctx, "billing:discount")}
        dueDays={rules["billing.dueDays"]}
        defaultOpen={query.renew === "1"}
      />
    ) : null;
  // BP-3: say why a main action is missing instead of hiding it.
  const blockedReason = !active ? `${MEMBER_STATUS_LABELS[member.status] ?? member.status} members cannot check in.` : canSell && data.plans.length === 0 ? "No packages are set up for this club. Ask head office." : null;

  return (
    <PageShell width="default">
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={UserCircle}
        eyebrow={<span className="font-mono">{member.memberCode}</span>}
        title={member.fullName}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {openVisit ? <StatusBadge tone="success">Inside since {openDay === today ? formatTime(openVisit.checkInAt, tz) : formatDateTime(openVisit.checkInAt, tz)}</StatusBadge> : null}
            {!active && <StatusBadge tone={memberStatusTone(member.status)}>{MEMBER_STATUS_LABELS[member.status] ?? member.status}</StatusBadge>}
            {canBillRead && owes && (
              <StatusBadge tone={profile.dues.overdue ? "danger" : "warning"}>
                Due {money(profile.dues.total)}
                {profile.dues.overdue ? " · overdue" : ""}
              </StatusBadge>
            )}
            {canSell && owes && (
              <CollectDuesDialog memberId={member.id} memberName={member.fullName} total={profile.dues.total} totalText={money(profile.dues.total)} methods={rules["billing.methods"]} referenceRequired={rules["billing.referenceRequired"]} variant="secondary" />
            )}
            {alerts.map((a) => (
              <StatusBadge key={a.kind} tone={a.kind === "expiring" || a.kind === "low_visits" ? "warning" : "neutral"}>
                {a.text}
              </StatusBadge>
            ))}
          </span>
        }
        actions={
          <>
            {canAttend && active && openVisit && (
              <ActionButton action={checkOutAction} input={{ memberId: member.id }} variant="primary" size="md" successMessage="Checked out">
                <LogOut className="h-4 w-4" /> Check out
              </ActionButton>
            )}
            {canAttend && active && !openVisit && (hasPackage || !sellDialog) && <CheckInButton memberId={member.id} memberName={member.fullName} hasPackage={hasPackage} billing={billing} />}
            {sellDialog}
            {canAttend && active && !openVisit && !hasPackage && sellDialog && (
              // One primary action (BP-1): with no package, Sell is primary and a billed check-in is secondary.
              <CheckInButton memberId={member.id} memberName={member.fullName} hasPackage={false} billing={billing} />
            )}
            {blockedReason && <span className="text-sm text-zinc-500">{blockedReason}</span>}
            <MemberMoreActions
              memberId={member.id}
              memberName={member.fullName}
              status={member.status}
              freeTrial={canAttend && can(ctx, "attendance:free_trial") && !hasPackage && !openVisit ? { allowed: rules["checkin.freeTrials"], used: data.trialsUsed } : null}
              canStatus={can(ctx, "members:status")}
              canWrite={can(ctx, "members:write")}
            />
          </>
        }
      />

      <div className="grid gap-8 lg:grid-cols-5">
        <Panel
          title="Package"
          className="lg:col-span-3"
          actions={
            data.managed && data.quote ? (
              <PackageActions
                pkg={{
                  id: data.managed.id,
                  name: (data.managed.planSnapshot as Snapshot).name ?? "Package",
                  status: data.managed.status,
                  startsOn: data.managed.startsOn,
                  endsOn: data.managed.endsOn,
                  pausedFrom: data.managed.pausedFrom,
                  pausedUntil: data.managed.pausedUntil,
                  visitsConsumed: data.managed.visitsConsumed,
                  visitsReserved: data.managed.visitsReserved,
                  remaining: visitsRemaining(data.managed),
                }}
                quote={data.quote}
                plans={data.plans.map((p) => ({ id: p.id, name: p.name, price: p.price }))}
                canAdjust={canAdjust}
                canRefund={can(ctx, "billing:void")}
                canSell={canSell}
                today={today}
                currencySymbol={symbol}
                methods={rules["billing.methods"]}
                referenceRequired={rules["billing.referenceRequired"]}
                dueDays={rules["billing.dueDays"]}
              />
            ) : undefined
          }
        >
          {current ? (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{snapshot.name ?? "Package"}</p>
                  <p className="text-sm text-zinc-500">
                    {current.startsOn ? `${formatDate(current.startsOn, "UTC")} to ${formatDate(current.endsOn, "UTC")}` : current.requestedStart ? `From ${formatDate(current.requestedStart, "UTC")}, once paid` : "Starts once paid"}
                  </p>
                </div>
                <StatusBadge tone={current.endsOn && current.endsOn < today ? "neutral" : current.status === "active" && current.startsOn && current.startsOn > today ? "warning" : SUB_TONE[current.status]}>
                  {current.status === "active" && current.endsOn && current.endsOn < today
                    ? "Ended"
                    : current.status === "active" && current.startsOn && current.startsOn > today
                      ? "Not started yet"
                      : SUBSCRIPTION_STATUS_LABELS[current.status] ?? current.status}
                </StatusBadge>
              </div>
              <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
                {[
                  { label: "Left", value: visitsRemaining(current) },
                  { label: "Used", value: current.visitsConsumed },
                  { label: "In use now", value: current.visitsReserved },
                  { label: snapshot.freeVisits ? `Total (incl. ${snapshot.freeVisits} free)` : "Total", value: current.visitsAllocated },
                ].map((s) => (
                  <div key={s.label} className="rounded-2xl bg-zinc-50 py-4 dark:bg-zinc-800/60">
                    <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-50">{s.value}</p>
                    <p className="text-xs text-zinc-500">{s.label}</p>
                  </div>
                ))}
              </div>
              {current.pausedFrom && current.pausedUntil && current.pausedUntil >= today && (
                <p className="rounded-xl bg-sky-50 px-4 py-2 text-sm text-sky-800 dark:bg-sky-950/40 dark:text-sky-300">
                  On hold {formatDate(current.pausedFrom, "UTC")} to {formatDate(current.pausedUntil, "UTC")}. No visits during the hold.
                </p>
              )}
              {current.status === "active" && current.startsOn && current.startsOn > today && (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  Starts on {formatDate(current.startsOn, "UTC")}. A visit before then is billed as a single visit{canAdjust ? ", or change the start date under Manage" : ""}.
                </p>
              )}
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
            <span className="flex gap-1">
              {can(ctx, "members:body") && <BodyDialog member={{ id: member.id, age, heightCm: member.heightCm, weightKg: member.weightKg }} />}
              {can(ctx, "members:write") && (
                <EditMemberDialog
                  member={{ id: member.id, fullName: member.fullName, mobile: member.mobile, email: member.email, sex: member.sex, dateOfBirth: member.dateOfBirth, age, heightCm: member.heightCm, notes: member.notes }}
                  canMobile={can(ctx, "members:status")}
                  canBody={can(ctx, "members:body")}
                />
              )}
            </span>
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
              { label: "Sex", value: member.sex ? member.sex[0].toUpperCase() + member.sex.slice(1) : null },
              { label: "Weight / height", value: [member.weightKg && `${Number(member.weightKg)} kg`, member.heightCm && `${Number(member.heightCm)} cm`].filter(Boolean).join(" · ") || null },
              { label: "Email", value: member.email },
              { label: "Member since", value: formatDate(member.createdAt, tz) },
              ...(member.referredBy ? [{ label: "Invited by", value: member.referredBy }] : []),
              ...(member.details?.guardianName ? [{ label: "Parent or guardian", value: `${member.details.guardianName}${member.details.guardianMobile ? ` · ${formatMobile(member.details.guardianMobile)}` : ""}` }] : []),
              ...(member.details?.emergencyName ? [{ label: "Emergency contact", value: `${member.details.emergencyName}${member.details.emergencyMobile ? ` · ${formatMobile(member.details.emergencyMobile)}` : ""}` }] : []),
              ...(showNutrition ? [{ label: "Next assessment", value: member.nextAssessmentOn ? formatDate(member.nextAssessmentOn, "UTC") : "Not set" }] : []),
              {
                label: "Privacy consent",
                value: profile.consents.find((c) => c.purpose === "data_collection")
                  ? (() => {
                      const c = profile.consents.find((x) => x.purpose === "data_collection")!;
                      return c.granted ? `Given ${formatDate(c.createdAt, tz)} (notice v${c.noticeVersion}${c.source === "reception" ? ", at the desk" : ""})` : `Withdrawn ${formatDate(c.createdAt, tz)}`;
                    })()
                  : <span className="text-amber-700 dark:text-amber-400">Not recorded</span>,
              },
            ]}
          />
          {member.notes && <p className="mt-5 whitespace-pre-wrap rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">{member.notes}</p>}
        </Panel>
      </div>

      <Panel
        flush
        title="Visits"
        description={profile.counts.visits > profile.visits.length ? `The latest ${profile.visits.length} of ${profile.counts.visits}.` : undefined}
        actions={
          profile.counts.visits > profile.visits.length && can(ctx, "attendance:read") ? (
            <ButtonLink href={`/attendance?member=${member.id}&from=${visitsFrom}&to=${today}`} variant="secondary" size="sm">
              See all visits
            </ButtonLink>
          ) : undefined
        }
      >
        <DataTable
          rows={profile.visits}
          rowKey={(v) => v.id}
          empty={<EmptyState icon={DoorOpen} title="No visits yet" />}
          columns={[
            { key: "in", header: "Checked in", cell: (v) => formatDateTime(v.checkInAt, tz) },
            { key: "out", header: "Out", hideOnMobile: true, cell: (v) => (v.checkOutAt ? formatTime(v.checkOutAt, tz) : v.status === "open" ? <StatusBadge tone="success">Inside</StatusBadge> : "—") },
            { key: "dur", header: "Time", hideOnMobile: true, cell: (v) => (v.durationMinutes !== null && v.closedReason !== "cancelled" ? formatDuration(v.durationMinutes) : v.closedReason === "forgotten" ? VISIT_CLOSED_LABELS.forgotten : "—") },
            {
              key: "bill",
              header: "Billing",
              cell: (v) =>
                v.closedReason === "cancelled" ? (
                  <StatusBadge>Undone</StatusBadge>
                ) : v.reversedAt ? (
                  <StatusBadge tone="danger">Reversed</StatusBadge>
                ) : (
                  <StatusBadge tone={visitBillingTone(v.billingStatus)}>{visitBillingLabel(v.billingStatus)}</StatusBadge>
                ),
            },
            {
              key: "act",
              header: <span className="sr-only">Actions</span>,
              align: "right",
              cell: (v) => (
                <span className="flex flex-wrap justify-end gap-1">
                  {v.billingStatus === "to_bill" && !v.invoiceId && !v.reversedAt && billing && <BillVisitDialog visitId={v.id} memberName={member.fullName} {...billing} variant="ghost" />}
                  {v.status === "open" && canAttend && (
                    <ReasonDialog action={cancelVisitAction} hidden={{ visitId: v.id }} trigger="Undo check-in" title="Undo this check-in?" description={`For a check-in made by mistake, within ${rules["checkin.undoMinutes"]} minutes (later, a Club Manager). A held package visit goes back to the package.`} submitLabel="Undo check-in" successMessage="Check-in undone" />
                  )}
                </span>
              ),
            },
          ]}
        />
      </Panel>

      {canBillRead && (
        <div id="invoices" className="scroll-mt-24">
          <Panel
            flush
            title="Invoices"
            description={owes ? `${money(profile.dues.total)} still owed.` : undefined}
            actions={
              profile.counts.invoices > profile.invoices.length ? (
                <ButtonLink href={`/billing?tab=invoices&member=${member.id}`} variant="secondary" size="sm">
                  See all invoices
                </ButtonLink>
              ) : undefined
            }
          >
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
                {
                  key: "due",
                  header: "Due",
                  align: "right",
                  cell: (i) =>
                    i.status === "void" || Number(balanceDue(i)) <= 0 ? (
                      "—"
                    ) : (
                      <span>
                        <span className="font-semibold text-amber-700 dark:text-amber-400">{money(balanceDue(i))}</span>
                        {i.dueOn && <span className={cn("block text-xs", i.dueOn < today ? "text-red-600 dark:text-red-400" : "text-zinc-500")}>by {formatDate(i.dueOn, "UTC")}</span>}
                      </span>
                    ),
                },
                {
                  key: "status",
                  header: <span className="sr-only">Status</span>,
                  align: "right",
                  cell: (i) => {
                    const s = paymentStatus(i);
                    return <StatusBadge tone={s === "paid" ? "success" : s === "void" || s === "closed" ? "neutral" : "warning"}>{PAYMENT_STATUS_LABELS[s]}</StatusBadge>;
                  },
                },
              ]}
            />
          </Panel>
        </div>
      )}

      {profile.subscriptions.length > 1 && (
        <Panel flush title="Package history">
          <DataTable
            rows={profile.subscriptions}
            rowKey={(s) => s.id}
            empty={<p className="text-sm text-zinc-500">No earlier packages.</p>}
            columns={[
              { key: "name", header: "Package", cell: (s) => (s.planSnapshot as Snapshot).name ?? "Package" },
              { key: "dates", header: "Dates", hideOnMobile: true, cell: (s) => (s.startsOn ? `${formatDate(s.startsOn, "UTC")} – ${formatDate(s.endsOn, "UTC")}` : s.requestedStart && s.status === "pending_payment" ? `From ${formatDate(s.requestedStart, "UTC")}, once paid` : "Not started") },
              { key: "visits", header: "Used / total", cell: (s) => `${s.visitsConsumed} / ${s.visitsAllocated}` },
              { key: "status", header: <span className="sr-only">Status</span>, align: "right", cell: (s) => <StatusBadge tone={SUB_TONE[s.status]}>{SUBSCRIPTION_STATUS_LABELS[s.status] ?? s.status}</StatusBadge> },
            ]}
          />
        </Panel>
      )}

      {data.ledger.length > 0 && (
        <Panel flush title="Visit history" description="Every change to the member's package visits, newest first.">
          <DataTable
            rows={data.ledger}
            rowKey={(l) => l.id}
            empty={<p className="text-sm text-zinc-500">No visit changes yet.</p>}
            columns={[
              { key: "when", header: "When", cell: (l) => formatDateTime(l.createdAt, tz) },
              { key: "what", header: "What", cell: (l) => LEDGER_LABELS[l.kind] ?? l.kind },
              { key: "visits", header: "Visits", align: "right", cell: (l) => <span className="tabular-nums">{l.visits > 0 && ["allocate", "carry_over", "adjust", "release", "reverse"].includes(l.kind) ? `+${l.visits}` : l.visits}</span> },
              { key: "why", header: "Note", hideOnMobile: true, cell: (l) => <span className="text-xs text-zinc-500">{l.reason ?? ""}</span> },
            ]}
          />
        </Panel>
      )}

      <Panel
        flush
        title="Follow-ups"
        description="Calls and messages about renewals, dues or visits."
        actions={can(ctx, "members:write") ? <FollowupDialog memberId={member.id} memberName={member.fullName} today={today} variant="secondary" /> : undefined}
      >
        {data.followups.length === 0 ? (
          <p className="px-6 py-4 text-sm text-zinc-500 lg:px-8">No follow-ups yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.followups.map((f) => (
              <li key={f.id} className="flex items-start gap-3 px-6 py-3 lg:px-8">
                <PhoneCall className="mt-0.5 h-4 w-4 shrink-0 text-zinc-400" aria-hidden />
                <div className="min-w-0 text-sm">
                  <p className="text-zinc-800 dark:text-zinc-200">
                    {FOLLOWUP_TOPIC_LABELS[f.topic as FollowupTopic] ?? f.topic} · {FOLLOWUP_CHANNEL_LABELS[f.channel as FollowupChannel] ?? f.channel}
                    <span className="text-zinc-500"> · {formatRelative(f.createdAt)}</span>
                  </p>
                  {f.note && <p className="text-zinc-600 dark:text-zinc-400">{f.note}</p>}
                  {f.nextOn && <p className="text-xs text-zinc-500">Try again on {formatDate(f.nextOn, "UTC")}</p>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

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
                      {formatDate(a.assessedOn, "UTC")}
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

      {can(ctx, "members:privacy") && (
        <Panel title="Privacy" description="Consents the member gave, a copy of their data, and erasing them on request.">
          <MemberPrivacyTools
            memberId={member.id}
            memberName={member.fullName}
            consents={CONSENT_PURPOSES.map((purpose): ConsentState => {
              const last = profile.consents.find((c) => c.purpose === purpose);
              return { purpose, label: CONSENT_PURPOSE_LABELS[purpose], granted: last ? last.granted : null, at: last ? formatDateTime(last.createdAt, tz) : null };
            })}
            erased={Boolean(member.anonymizedAt)}
            withdrawAction={withdrawConsentAction}
            eraseAction={anonymiseMemberAction}
            exportHref={`/api/club/members/${member.id}/export`}
          />
        </Panel>
      )}

      <p className="text-center text-xs text-zinc-400">
        <Link href="/members" className={buttonClass("ghost", "sm")}>
          <History className="h-4 w-4" aria-hidden /> Back to members
        </Link>
      </p>
    </PageShell>
  );
}
