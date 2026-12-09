import { Check, Inbox, MessageSquareWarning, X } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { LiveRefresh } from "@/components/app/live-refresh";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";
import { formatDateTime, formatRelative } from "@/lib/format";
import { formatMobile } from "@/lib/phone";
import { findMembersByMobile } from "@/features/members/members.service";
import { listRequests, recentDecisions } from "@/features/members/registration.service";
import { REQUEST_STATUS_LABELS } from "@/features/members/member-rules";
import { withClub } from "@/features/club/page-data";
import { approveRequestAction, rejectRequestAction, requestCorrectionAction } from "@/features/club/members.actions";

export const metadata = { title: "Requests" };

export default async function RequestsPage() {
  const ctx = await requireClinic({ permission: "registrations:review" });
  const data = await withClub(ctx, async (tx, { club, rules }) => {
    const open = await listRequests(tx);
    const withMatches = await Promise.all(open.map(async (r) => ({ ...r, matches: (await findMembersByMobile(tx, r.mobile)).map((m) => m.memberCode) })));
    return { club, rules, open: withMatches, decided: await recentDecisions(tx, 15) };
  });
  const tz = data.club.timezone;
  const pending = data.open.filter((r) => r.status === "pending");
  const waiting = data.open.filter((r) => r.status === "correction_requested");

  return (
    <PageShell width="default">
      <LiveRefresh src="/api/live/club" />
      <PageHeader
        icon={Inbox}
        eyebrow={data.club.displayName}
        title="Registration requests"
        description={
          data.rules["registration.approval"] === "automatic"
            ? "This club approves new members automatically. Requests only wait here if something needs a check."
            : "New members who registered by scanning the club QR code. Approve to create their membership."
        }
      />

      <Panel flush title={`Waiting for you (${pending.length})`}>
        {pending.length === 0 ? (
          <div className="p-6 lg:p-8">
            <EmptyState icon={Inbox} title="No requests waiting" description="This page updates by itself when someone registers." />
          </div>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {pending.map((r) => (
              <li key={r.id} id={r.id} className="scroll-mt-24 px-6 py-5 lg:px-8">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <p className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">{r.fullName}</p>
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
                    {r.matches.length > 0 && (
                      <p className="pt-1">
                        <StatusBadge tone="warning">Mobile already used by {r.matches.join(", ")}</StatusBadge>
                      </p>
                    )}
                  </div>
                  <div className="flex flex-shrink-0 flex-wrap gap-2">
                    <ActionButton action={approveRequestAction} input={{ requestId: r.id }} variant="primary" successMessage={`${r.fullName} approved`}>
                      <Check className="h-4 w-4" /> Approve
                    </ActionButton>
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
                <span className="text-sm text-zinc-800 dark:text-zinc-200">{r.fullName}</span>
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
