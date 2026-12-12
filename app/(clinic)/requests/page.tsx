import Link from "next/link";
import { Avatar } from "@/components/app/avatar";
import { Inbox, MessageSquareWarning, X } from "lucide-react";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatMoney } from "@/lib/money";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { findMembersByMobile } from "@/features/members/members.service";
import { listRequests, recentDecisions } from "@/features/members/registration.service";
import { REQUEST_STATUS_LABELS } from "@/features/members/member-rules";
import { withClub } from "@/features/club/page-data";
import { HEALTH_FLAGS } from "@/features/member/health-flags";
import { rejectRequestAction, requestCorrectionAction } from "@/features/club/members.actions";
import { listPlans } from "@/features/billing/billing.service";
import { heardFromText } from "@/features/members/heard-from";
import { ApproveControls, type ApproveOptions, type FirstVisitChoice } from "./ApproveControls";

const HEALTH_LABEL: Record<string, string> = Object.fromEntries(HEALTH_FLAGS.map((f) => [f.key, f.en]));

export const metadata = { title: "Requests" };

export default async function RequestsPage() {
  const ctx = await requireClinic({ permission: "registrations:review" });
  const data = await withClub(ctx, async (tx, { club, rules }) => {
    const open = await listRequests(tx);
    const withMatches = await Promise.all(open.map(async (r) => ({ ...r, matches: (await findMembersByMobile(tx, r.mobile)).map((m) => ({ id: m.id, code: m.memberCode, name: m.fullName })) })));
    const hasPlans = can(ctx, "billing:manage") ? (await listPlans(tx)).length > 0 : false;
    return { club, rules, hasPlans, open: withMatches, decided: await recentDecisions(tx, 15) };
  });
  // What reception may choose for a new member's first visit (bug fix 2). The
  // club's "first visit" rule only picks the default.
  const rule = data.rules["checkin.firstVisit"];
  const canCheckIn = can(ctx, "attendance:manage");
  const canTrial = can(ctx, "attendance:free_trial") && data.rules["checkin.freeTrials"] > 0;
  const preferred: FirstVisitChoice = rule === "package_required" ? "package" : rule === "free_trial" && canTrial ? "trial" : "single";
  const approve: ApproveOptions = {
    canSell: data.hasPlans,
    canCheckIn,
    canTrial,
    singlePrice: formatMoney(String(data.rules["billing.singleVisitPrice"]), data.club.currency).replace(/\.00$/, ""), // "₹250", as at the desk
    defaultChoice: preferred,
  };
  const tz = data.club.timezone;
  const pending = data.open.filter((r) => r.status === "pending");
  const waiting = data.open.filter((r) => r.status === "correction_requested");

  return (
    <PageShell width="default">
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={Inbox}
        title="Requests"
        description={
          data.rules["registration.approval"] === "automatic"
            ? "This club approves new members automatically. Requests only wait here if something needs a check."
            : "People who scanned the club QR code to join."
        }
      />

      <Panel flush title={`Waiting for you (${pending.length})`}>
        {pending.length === 0 ? (
          <div className="p-6 lg:p-8">
            <EmptyState icon={Inbox} title="All caught up" description="New registrations appear here on their own, with a soft chime." />
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {pending.map((r) => (
              <li key={r.id} id={r.id} className="scroll-mt-24 px-6 py-5 lg:px-8">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="flex items-center gap-3 text-lg font-semibold text-zinc-900 dark:text-zinc-100">
                      <Avatar name={r.fullName} />
                      {r.fullName}
                    </p>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      {formatMobile(r.mobile)}
                      {r.age !== null && ` · ${r.age} yrs`}
                      {r.sex && ` · ${r.sex}`}
                      {r.weightKg && ` · ${Number(r.weightKg)} kg`}
                      {r.heightCm && ` · ${Number(r.heightCm)} cm`}
                    </p>
                    <p className="text-xs text-zinc-500" title={formatDateTime(r.submittedAt, tz)}>
                      Registered {formatRelative(r.submittedAt)} · consent notice v{r.noticeVersion}
                    </p>
                    {(r.referredBy || r.heardFrom || r.extra?.dateOfBirth || r.details) && (
                      <dl className="grid gap-x-6 gap-y-1 pt-1 text-sm text-zinc-700 sm:grid-cols-2 dark:text-zinc-300">
                        {r.extra?.dateOfBirth && <Detail label="Date of birth" value={formatDate(r.extra.dateOfBirth, "UTC")} />}
                        {(r.heardFrom || r.referredBy) && <Detail label="Heard about us" value={heardFromText(r.heardFrom, r.referredBy) ?? ""} />}
                        {r.details?.emergencyName && <Detail label="Emergency contact" value={`${r.details.emergencyName}${r.details.emergencyMobile ? `, ${formatMobile(r.details.emergencyMobile)}` : ""}`} />}
                        {r.details?.guardianName && (
                          <Detail
                            label="Parent or guardian"
                            value={`${r.details.guardianName}${r.details.guardianMobile ? `, ${formatMobile(r.details.guardianMobile)}` : ""}${r.extra?.guardianConsent === "yes" ? " (consented)" : ""}`}
                          />
                        )}
                        {(r.details?.health?.length || r.details?.healthNote) && (
                          <Detail label="Health" value={[...(r.details?.health ?? []).map((h) => HEALTH_LABEL[h] ?? h), r.details?.healthNote].filter(Boolean).join(", ")} warn />
                        )}
                      </dl>
                    )}
                    {r.matches.length > 0 && (
                      <p className="flex flex-wrap items-center gap-2 pt-1 text-sm">
                        <StatusBadge tone="warning">Mobile already used</StatusBadge>
                        {r.matches.map((m) => (
                          <Link key={m.id} href={`/members/${m.id}`} className="text-(--accent-text) hover:underline">
                            {m.name} ({m.code})
                          </Link>
                        ))}
                        <span className="text-xs text-zinc-500">Same person? Reject this request and use the existing member.</span>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 flex-wrap gap-2">
                    <ApproveControls requestId={r.id} fullName={r.fullName} options={approve} />
                    <ReasonDialog
                      action={requestCorrectionAction}
                      hidden={{ requestId: r.id }}
                      field="note"
                      label="What should they correct?"
                      placeholder="e.g. Please enter your full name as on your ID."
                      trigger={
                        <>
                          <MessageSquareWarning className="h-4 w-4" /> Ask to correct
                        </>
                      }
                      title={`Ask ${r.fullName} to correct the form`}
                      description="They see your note on their phone and can send the form again."
                      submitLabel="Send note"
                      successMessage="Note sent"
                    />
                    <ReasonDialog
                      action={rejectRequestAction}
                      hidden={{ requestId: r.id }}
                      trigger={
                        <>
                          <X className="h-4 w-4" /> Reject
                        </>
                      }
                      title={`Reject ${r.fullName}?`}
                      description="They see that the request was not accepted and are asked to speak to reception."
                      submitLabel="Reject"
                      successMessage="Request rejected"
                      destructive
                    />
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {waiting.length > 0 && (
        <Panel flush title="Waiting for the member" description="You asked these people to correct their form.">
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {waiting.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 px-6 py-4 lg:px-8">
                <div className="min-w-0">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">{r.fullName}</p>
                  <p className="truncate text-xs text-zinc-500">Note: {r.correctionNote}</p>
                </div>
                <ReasonDialog action={rejectRequestAction} hidden={{ requestId: r.id }} trigger="Reject" title={`Reject ${r.fullName}?`} submitLabel="Reject" successMessage="Request rejected" destructive />
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel flush title="Recent decisions">
        {data.decided.length === 0 ? (
          <p className="px-6 py-6 text-sm text-zinc-500 lg:px-8">No decisions yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {data.decided.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 px-6 py-3 lg:px-8">
                {r.memberId ? (
                  <Link href={`/members/${r.memberId}`} className="text-sm text-zinc-800 hover:underline dark:text-zinc-200">
                    {r.fullName}
                  </Link>
                ) : (
                  <span className="text-sm text-zinc-800 dark:text-zinc-200">{r.fullName}</span>
                )}
                <span className="flex items-center gap-3 text-xs text-zinc-500">
                  {r.reviewedAt && formatRelative(r.reviewedAt)}
                  <StatusBadge tone={r.status === "approved" ? "success" : "danger"}>{REQUEST_STATUS_LABELS[r.status] ?? r.status}</StatusBadge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageShell>
  );
}

function Detail({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex gap-2">
      <dt className="text-zinc-500">{label}:</dt>
      <dd className={warn ? "font-medium text-amber-700 dark:text-amber-400" : undefined}>{value}</dd>
    </div>
  );
}
