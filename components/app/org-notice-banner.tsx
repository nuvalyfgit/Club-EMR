// The organisation's account state, set by NuvaLyf in the Super Admin console:
// a notice to its admins, read-only mode, and reminders when the trial or the
// paid-up period is ending. Club staff see only read-only mode (it explains
// why changes are refused); admins see everything. Server component.
import { eq } from "drizzle-orm";
import { AlertTriangle, Info, Lock } from "lucide-react";
import { withAppConnection } from "@/lib/db";
import { organizations } from "@/lib/db/schema";
import { formatDate } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { cn } from "@/lib/utils";
import { needsRenewalReminder, subscriptionState, type SubscriptionState } from "@/features/platform/subscription-rules";
import { supportSentence } from "@/features/platform/support-contact";

type Audience = "admin" | "club";

function renewalText(state: SubscriptionState): string | null {
  switch (state.kind) {
    case "trial":
      return state.daysLeft === 0 ? "Your NuvaLyf trial ends today." : `Your NuvaLyf trial ends in ${state.daysLeft} day${state.daysLeft === 1 ? "" : "s"}, on ${formatDate(state.endsOn, "UTC")}.`;
    case "trial_ended":
      return `Your NuvaLyf trial ended on ${formatDate(state.endedOn, "UTC")}.`;
    case "paid":
      return state.daysLeft === 0 ? "Your NuvaLyf subscription is paid up to today." : `Your NuvaLyf subscription is paid up to ${formatDate(state.until, "UTC")} (${state.daysLeft} day${state.daysLeft === 1 ? "" : "s"} left).`;
    case "overdue":
      return `Your NuvaLyf subscription payment is overdue since ${formatDate(state.since, "UTC")}.`;
    default:
      return null;
  }
}

function Box({ tone, icon: Icon, title, children }: { tone: "info" | "warning" | "danger"; icon: typeof Info; title: string; children?: React.ReactNode }) {
  return (
    <div
      role={tone === "info" ? "status" : "alert"}
      className={cn(
        "flex items-start gap-3 rounded-2xl border p-4 text-sm",
        tone === "info" && "border-sky-200 bg-sky-50 text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300",
        tone === "warning" && "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300",
        tone === "danger" && "border-red-200 bg-red-50 text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400",
      )}
    >
      <Icon className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children && <div className="mt-1 whitespace-pre-line">{children}</div>}
      </div>
    </div>
  );
}

export async function OrgNoticeBanner({ organizationId, audience }: { organizationId: string; audience: Audience }) {
  let org: { status: string; timezone: string; notice: string | null; readOnly: boolean; paidUntil: string | null; trialEndsOn: string | null } | undefined;
  try {
    [org] = await withAppConnection((db) =>
      db
        .select({ status: organizations.status, timezone: organizations.timezone, notice: organizations.notice, readOnly: organizations.readOnly, paidUntil: organizations.paidUntil, trialEndsOn: organizations.trialEndsOn })
        .from(organizations)
        .where(eq(organizations.id, organizationId))
        .limit(1),
    );
  } catch {
    // A banner must never take the page down.
    return null;
  }
  if (!org) return null;

  const boxes: React.ReactNode[] = [];
  if (org.readOnly) {
    boxes.push(
      <Box key="ro" tone="danger" icon={Lock} title="Read-only: changes are paused">
        {audience === "admin"
          ? `NuvaLyf has made your organisation's account read-only. You can view and export, but not change anything. ${supportSentence()}`
          : "Your organisation's account is read-only for now. You can look things up, but not make changes. Please tell your manager."}
      </Box>,
    );
  }
  if (audience === "admin") {
    const state = subscriptionState({ status: org.status, readOnly: false, trialEndsOn: org.trialEndsOn, paidUntil: org.paidUntil }, todayInTimeZone(org.timezone));
    const text = needsRenewalReminder(state) ? renewalText(state) : null;
    if (text) {
      const lapsed = state.kind === "overdue" || state.kind === "trial_ended";
      boxes.push(
        <Box key="renew" tone={lapsed ? "danger" : "warning"} icon={AlertTriangle} title={text}>
          {lapsed ? `Please arrange payment to avoid interruption. ${supportSentence()}` : `To continue without interruption, arrange the next payment with NuvaLyf. ${supportSentence()}`}
        </Box>,
      );
    }
    if (org.notice?.trim()) {
      boxes.push(
        <Box key="notice" tone="info" icon={Info} title="Message from NuvaLyf">
          {org.notice.trim()}
        </Box>,
      );
    }
  }
  if (boxes.length === 0) return null;
  return <div className="mx-auto max-w-7xl space-y-3 px-6 pt-6 lg:px-10">{boxes}</div>;
}
