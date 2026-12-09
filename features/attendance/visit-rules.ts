// Pure rules for check-in and check-out (unit tested).

export type SubscriptionState = {
  id: string;
  status: string;
  startsOn: string | null;
  endsOn: string | null;
  visitsAllocated: number;
  visitsConsumed: number;
  visitsReserved: number;
};

export function visitsRemaining(s: Pick<SubscriptionState, "visitsAllocated" | "visitsConsumed" | "visitsReserved">): number {
  return Math.max(0, s.visitsAllocated - s.visitsConsumed - s.visitsReserved);
}

/** A subscription that can give a visit today. */
export function isUsable(s: SubscriptionState, today: string): boolean {
  return s.status === "active" && (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today) && visitsRemaining(s) > 0;
}

/** The subscription a check-in should use: the one that ends first among usable ones. */
export function pickSubscription<T extends SubscriptionState>(subs: T[], today: string): T | null {
  const usable = subs.filter((s) => isUsable(s, today));
  usable.sort((a, b) => (a.endsOn ?? "9999-12-31").localeCompare(b.endsOn ?? "9999-12-31"));
  return usable[0] ?? null;
}

export type CheckInDecision =
  | { kind: "covered"; subscriptionId: string }
  | { kind: "to_bill" }
  | { kind: "refuse"; reason: "no_package" };

/** What a check-in does, by the club's rule for members without a usable package. */
export function decideCheckIn(input: { usable: { id: string } | null; noPackageRule: string; byReception: boolean }): CheckInDecision {
  if (input.usable) return { kind: "covered", subscriptionId: input.usable.id };
  // Reception can always let someone in and bill the visit.
  if (input.byReception || input.noPackageRule === "bill_single") return { kind: "to_bill" };
  return { kind: "refuse", reason: "no_package" };
}

export function durationMinutes(checkInAt: Date, checkOutAt: Date): number {
  return Math.max(0, Math.round((checkOutAt.getTime() - checkInAt.getTime()) / 60000));
}

export function isOverdue(checkInAt: Date, overdueHours: number, now = new Date()): boolean {
  return now.getTime() - checkInAt.getTime() > overdueHours * 3600_000;
}

/** "1 h 25 min", "40 min". */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export type MemberAlert = { kind: "expiring" | "low_visits" | "expired" | "no_package"; text: string };

/** Alerts shown to reception and on the member's own page. */
export function memberAlerts(input: { sub: SubscriptionState | null; today: string; expiryDays: number; lowVisits: number; daysUntil: (d: string) => number }): MemberAlert[] {
  const { sub } = input;
  if (!sub) return [{ kind: "no_package", text: "No active package" }];
  const alerts: MemberAlert[] = [];
  if (sub.endsOn && sub.endsOn < input.today) {
    alerts.push({ kind: "expired", text: "Package expired" });
    return alerts;
  }
  if (sub.endsOn) {
    const days = input.daysUntil(sub.endsOn);
    if (days <= input.expiryDays) alerts.push({ kind: "expiring", text: days === 0 ? "Package ends today" : days === 1 ? "Package ends tomorrow" : `Package ends in ${days} days` });
  }
  const left = visitsRemaining(sub);
  if (left <= input.lowVisits) alerts.push({ kind: "low_visits", text: left === 0 ? "No visits left" : `${left} visit${left === 1 ? "" : "s"} left` });
  return alerts;
}

/** Whole days from `today` to `date` (both YYYY-MM-DD). */
export function daysBetween(today: string, date: string): number {
  const a = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10));
  const b = Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10));
  return Math.round((b - a) / 86400000);
}
