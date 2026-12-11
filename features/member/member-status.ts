// What the member's own page says about their package (pure, unit tested).
// One package at a time: "3 of 10 used · 7 left" for the package in use, an
// upcoming renewal on its own line, and plain words when nothing is usable.
import { daysBetween, isPaused, isUsable, pickSubscription, visitsRemaining, type SubscriptionState } from "@/features/attendance/visit-rules";

export type MemberSub = SubscriptionState & { planSnapshot: unknown; invoiceId: string | null; createdAt?: Date | string | null };

type Named = { name: string };
export type PackageView =
  | (Named & { kind: "running"; used: number; total: number; left: number; inUse: boolean; freeVisits: number; validUntil: string | null })
  | (Named & { kind: "upcoming"; startsOn: string; validUntil: string | null; total: number })
  | (Named & { kind: "paused"; pausedUntil: string; left: number })
  | (Named & { kind: "used_up"; validUntil: string | null })
  | (Named & { kind: "unpaid"; balance: string | null })
  | (Named & { kind: "ended"; endedOn: string })
  | { kind: "none" };

export type NextPackage = { name: string; startsOn: string; visits: number } | null;

export type PackageAlert = { key: "alertEndsToday" | "alertEndsTomorrow" | "alertEndsIn" | "alertNoVisits" | "alertVisitLeft" | "alertVisitsLeft"; n?: number };

function nameOf(sub: MemberSub): string {
  return (sub.planSnapshot as { name?: string } | null)?.name ?? "Package";
}

function freeOf(sub: MemberSub): number {
  const n = (sub.planSnapshot as { freeVisits?: number } | null)?.freeVisits;
  return typeof n === "number" && n > 0 ? n : 0;
}

/**
 * `unpaid`: what is still owed on the invoice of a package waiting for
 * payment (decimal string), by subscription id.
 */
export function packageView(subs: MemberSub[], today: string, unpaid: Map<string, string> = new Map()): { view: PackageView; next: NextPackage } {
  const active = subs.filter((s) => s.status === "active");
  const running = pickSubscription(active, today);
  const laterThan = (s: MemberSub, day: string) => !!s.startsOn && s.startsOn > day;

  if (running) {
    const after = running.endsOn ?? today;
    const next = active
      .filter((s) => s.id !== running.id && laterThan(s, today) && (s.startsOn ?? "") >= after)
      .sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""))[0];
    return {
      view: {
        kind: "running",
        name: nameOf(running),
        used: running.visitsConsumed + running.visitsReserved,
        total: running.visitsAllocated,
        left: visitsRemaining(running),
        inUse: running.visitsReserved > 0,
        freeVisits: freeOf(running),
        validUntil: running.endsOn,
      },
      next: next?.startsOn ? { name: nameOf(next), startsOn: next.startsOn, visits: next.visitsAllocated } : null,
    };
  }

  const current = active.find((s) => (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today));
  if (current && isPaused(current, today) && current.pausedUntil) {
    return { view: { kind: "paused", name: nameOf(current), pausedUntil: current.pausedUntil, left: visitsRemaining(current) }, next: null };
  }
  const upcoming = active.filter((s) => laterThan(s, today) && visitsRemaining(s) > 0).sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""))[0];
  if (upcoming?.startsOn) {
    return { view: { kind: "upcoming", name: nameOf(upcoming), startsOn: upcoming.startsOn, validUntil: upcoming.endsOn, total: upcoming.visitsAllocated }, next: null };
  }
  if (current && visitsRemaining(current) === 0) {
    return { view: { kind: "used_up", name: nameOf(current), validUntil: current.endsOn }, next: null };
  }
  const waiting = subs.filter((s) => s.status === "pending_payment").at(-1);
  if (waiting) return { view: { kind: "unpaid", name: nameOf(waiting), balance: unpaid.get(waiting.id) ?? null }, next: null };

  const ended = subs
    .filter((s) => (s.status === "expired" || s.status === "active") && s.endsOn && s.endsOn < today)
    .sort((a, b) => (b.endsOn ?? "").localeCompare(a.endsOn ?? ""))[0];
  if (ended?.endsOn) return { view: { kind: "ended", name: nameOf(ended), endedOn: ended.endsOn }, next: null };
  return { view: { kind: "none" }, next: null };
}

/** Running-out alerts for the package in use (the club's alert rules). */
export function packageAlerts(view: PackageView, today: string, rules: { expiryDays: number; lowVisits: number }): PackageAlert[] {
  if (view.kind !== "running") return [];
  const alerts: PackageAlert[] = [];
  if (view.validUntil) {
    const days = daysBetween(today, view.validUntil);
    if (days <= rules.expiryDays) alerts.push(days <= 0 ? { key: "alertEndsToday" } : days === 1 ? { key: "alertEndsTomorrow" } : { key: "alertEndsIn", n: days });
  }
  if (view.left <= rules.lowVisits) alerts.push(view.left === 0 ? { key: "alertNoVisits" } : view.left === 1 ? { key: "alertVisitLeft" } : { key: "alertVisitsLeft", n: view.left });
  return alerts;
}

/** True when online check-in can work today: a usable package, or the club bills a single visit. */
export function canSelfCheckIn(subs: SubscriptionState[], today: string, noPackageRule: string): boolean {
  return subs.some((s) => isUsable(s, today)) || noPackageRule === "bill_single";
}

/** "upi://pay?..." intent for paying the club (amount as a 2-decimal string). */
export function upiLink(input: { upiId: string; payee: string; amount: string; note: string }): string {
  const q = new URLSearchParams({ pa: input.upiId, pn: input.payee.slice(0, 50), am: input.amount, cu: "INR", tn: input.note.slice(0, 50) });
  return `upi://pay?${q.toString()}`;
}

/** Weight change from the first to the latest assessment, rounded to 0.1 kg (negative = lost). */
export function weightProgress(weights: { assessedOn: string; weightKg: number }[]): { first: number; latest: number; change: number } | null {
  if (weights.length < 2) return null;
  const sorted = [...weights].sort((a, b) => a.assessedOn.localeCompare(b.assessedOn));
  const first = sorted[0].weightKg;
  const latest = sorted[sorted.length - 1].weightKg;
  const diff = latest - first;
  // Half away from zero, so a 3.25 kg loss reads like a 3.25 kg gain (3.3).
  const change = (Math.sign(diff) * Math.round(Math.abs(diff) * 10 + 1e-9)) / 10;
  return { first, latest, change: change === 0 ? 0 : change };
}

/** The age a date of birth gives on `today` (both YYYY-MM-DD), or null for an impossible date. */
export function ageFromDob(dob: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob) || dob > today) return null;
  const [y, m, d] = dob.split("-").map(Number);
  const [ty, tm, td] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  let age = ty - y;
  if (tm < m || (tm === m && td < d)) age -= 1;
  return age;
}

/** Re-exported for the member page ("N days ago"). */
export { daysBetween };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a well-formed UUID (route ids are checked before they reach the database). */
export function isUuid(value: string): boolean {
  return UUID.test(value);
}
