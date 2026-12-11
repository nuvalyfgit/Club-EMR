// Pure rules for NuvaLyf's own subscription with each client organisation and
// for plan limits. No database access: shared by the console, the banners and
// the unit tests.
import { addDaysToDateString, isValidDateString } from "@/lib/time";

export type BillingCycle = "monthly" | "quarterly" | "yearly";
export const BILLING_CYCLES: { value: BillingCycle; label: string; months: number }[] = [
  { value: "monthly", label: "Monthly", months: 1 },
  { value: "quarterly", label: "Quarterly", months: 3 },
  { value: "yearly", label: "Yearly", months: 12 },
];

export const PAYMENT_METHODS = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "upi", label: "UPI" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
  { value: "other", label: "Other" },
] as const;
export type OrgPaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

/** Days before a trial end or paid-up date when admins start seeing a reminder. */
export const RENEWAL_WARNING_DAYS = 7;

/** Whole days from `a` to `b` (both YYYY-MM-DD); negative when `b` is earlier. */
export function daysFrom(a: string, b: string): number {
  const ms = Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10));
  return Math.round(ms / 86_400_000);
}

/** `date` plus whole months, clamped to the last day of a shorter month (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsToDateString(date: string, months: number): string {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7) - 1 + months;
  const d = +date.slice(8, 10);
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return `${year}-${String(month + 1).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * The period a new payment covers by default: from the day after the paid-up
 * date (or today, when nothing is paid or it lapsed) for one billing cycle.
 */
export function nextBillingPeriod(paidUntil: string | null, cycle: BillingCycle | null, today: string): { from: string; to: string } {
  const from = paidUntil && paidUntil >= today ? addDaysToDateString(paidUntil, 1) : today;
  const months = BILLING_CYCLES.find((c) => c.value === cycle)?.months ?? 1;
  return { from, to: addDaysToDateString(addMonthsToDateString(from, months), -1) };
}

/** The paid-up date after a payment for `periodTo`: never moves backwards. */
export function paidUntilAfter(current: string | null, periodTo: string): string {
  return current && current > periodTo ? current : periodTo;
}

export type SubscriptionInput = {
  status: string;
  readOnly: boolean;
  trialEndsOn: string | null;
  paidUntil: string | null;
};

export type SubscriptionState =
  | { kind: "suspended" }
  | { kind: "read_only" }
  | { kind: "overdue"; since: string; days: number }
  | { kind: "trial"; endsOn: string; daysLeft: number }
  | { kind: "trial_ended"; endedOn: string; days: number }
  | { kind: "paid"; until: string; daysLeft: number }
  | { kind: "untracked" };

/**
 * Where an organisation stands with NuvaLyf today. A paid-up date wins over a
 * trial; with neither, billing is not tracked (organisations onboarded before
 * this existed, or given the product free).
 */
export function subscriptionState(org: SubscriptionInput, today: string): SubscriptionState {
  if (org.status === "suspended") return { kind: "suspended" };
  if (org.readOnly) return { kind: "read_only" };
  if (org.paidUntil && isValidDateString(org.paidUntil)) {
    if (org.paidUntil >= today) return { kind: "paid", until: org.paidUntil, daysLeft: daysFrom(today, org.paidUntil) };
    // A trial still running after a lapsed payment is unusual; the payment decides.
    return { kind: "overdue", since: addDaysToDateString(org.paidUntil, 1), days: daysFrom(org.paidUntil, today) };
  }
  if (org.trialEndsOn && isValidDateString(org.trialEndsOn)) {
    if (org.trialEndsOn >= today) return { kind: "trial", endsOn: org.trialEndsOn, daysLeft: daysFrom(today, org.trialEndsOn) };
    return { kind: "trial_ended", endedOn: org.trialEndsOn, days: daysFrom(org.trialEndsOn, today) };
  }
  return { kind: "untracked" };
}

/** Whether admins should see a reminder (ending soon, or already lapsed). */
export function needsRenewalReminder(state: SubscriptionState): boolean {
  if (state.kind === "overdue" || state.kind === "trial_ended") return true;
  if (state.kind === "trial" || state.kind === "paid") return state.daysLeft <= RENEWAL_WARNING_DAYS;
  return false;
}

/** Short label for console tables. */
export function subscriptionLabel(state: SubscriptionState): { text: string; tone: "success" | "warning" | "danger" | "info" | "neutral" } {
  switch (state.kind) {
    case "suspended":
      return { text: "Suspended", tone: "danger" };
    case "read_only":
      return { text: "Read-only", tone: "danger" };
    case "overdue":
      return { text: `Overdue ${state.days} day${state.days === 1 ? "" : "s"}`, tone: "danger" };
    case "trial":
      return { text: state.daysLeft === 0 ? "Trial ends today" : `Trial · ${state.daysLeft} day${state.daysLeft === 1 ? "" : "s"} left`, tone: state.daysLeft <= RENEWAL_WARNING_DAYS ? "warning" : "info" };
    case "trial_ended":
      return { text: "Trial ended", tone: "danger" };
    case "paid":
      return { text: state.daysLeft <= RENEWAL_WARNING_DAYS ? `Renews in ${state.daysLeft} day${state.daysLeft === 1 ? "" : "s"}` : "Paid", tone: state.daysLeft <= RENEWAL_WARNING_DAYS ? "warning" : "success" };
    case "untracked":
      return { text: "Not tracked", tone: "neutral" };
  }
}

export type PlanLimits = { maxClubs: number | null; maxAdmins: number | null };
export type OrgUsage = { clubs: number; admins: number };

/** What an organisation already has beyond a plan's limits (empty when it fits). */
export function planLimitProblems(limits: PlanLimits, usage: OrgUsage): string[] {
  const problems: string[] = [];
  if (limits.maxClubs !== null && usage.clubs > limits.maxClubs) problems.push(`${usage.clubs} clubs, the plan allows ${limits.maxClubs}`);
  if (limits.maxAdmins !== null && usage.admins > limits.maxAdmins) problems.push(`${usage.admins} active admin users, the plan allows ${limits.maxAdmins}`);
  return problems;
}

export type PlanSummary = PlanLimits & { id: string; name: string; modules: string[] };

/** What moving an organisation from one plan to another changes. */
export function planChangeDiff(current: PlanSummary | null, next: PlanSummary, usage: OrgUsage) {
  const before = new Set(current?.modules ?? []);
  const after = new Set(next.modules);
  return {
    modulesLost: [...before].filter((m) => !after.has(m)),
    modulesGained: [...after].filter((m) => !before.has(m)),
    problems: planLimitProblems(next, usage),
  };
}

/**
 * Organisations a plan edit would leave over its new limits. The edit is
 * refused while any exist: move them to another plan first.
 */
export function organizationsOverLimits(limits: PlanLimits, orgs: { name: string; clubs: number; admins: number }[]): string[] {
  return orgs.flatMap((o) => {
    const problems = planLimitProblems(limits, { clubs: o.clubs, admins: o.admins });
    return problems.length ? [`${o.name}: ${problems.join("; ")}`] : [];
  });
}
