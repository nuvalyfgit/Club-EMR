import "server-only";

// Packages a member has bought, and the visit-credit engine behind them.
//
// Counters on the subscription row (allocated / consumed / reserved) are the
// fast path, guarded by CHECK constraints; every change also writes an
// append-only visit_credits row. Callers lock the subscription row first
// (lockSubscription) so concurrent check-ins cannot oversell a visit.
import { and, asc, desc, eq, gt, gte, inArray, lt, lte, ne, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { subscriptions, visitCredits } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { addDaysToDateString } from "@/lib/time";
import { carryOverVisits, planPackageStart } from "./billing-rules";
import { visitsRemaining } from "@/features/attendance/visit-rules";

export type Subscription = typeof subscriptions.$inferSelect;
export type PlanSnapshot = { name: string; price: string; paidVisits: number; freeVisits: number; validityDays: number; assessmentsIncluded: number };

export async function memberSubscriptions(tx: Tx, memberId: string): Promise<Subscription[]> {
  return tx.select().from(subscriptions).where(eq(subscriptions.memberId, memberId)).orderBy(desc(subscriptions.createdAt));
}

export async function lockSubscription(tx: Tx, id: string): Promise<Subscription> {
  const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.id, id)).for("update").limit(1);
  if (!row) throw new AppError("Package not found.");
  return row;
}

async function ledger(tx: Tx, row: { clinicId: string; subscriptionId: string; memberId: string; kind: string; visits: number; sessionId?: string | null; reason?: string | null; recordedBy?: string | null }) {
  await tx.insert(visitCredits).values({
    clinicId: row.clinicId,
    subscriptionId: row.subscriptionId,
    memberId: row.memberId,
    kind: row.kind,
    visits: row.visits,
    sessionId: row.sessionId ?? null,
    reason: row.reason ?? null,
    recordedBy: row.recordedBy ?? null,
  });
}

/** Holds one visit at check-in. */
export async function reserveVisit(tx: Tx, sub: Subscription, sessionId: string, actor: string | null) {
  if (visitsRemaining(sub) <= 0) throw new AppError("No visits left on this package.");
  await tx.update(subscriptions).set({ visitsReserved: sql`${subscriptions.visitsReserved} + 1`, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "reserve", visits: 1, sessionId, recordedBy: actor });
}

/** Uses up the held visit at check-out. */
export async function consumeVisit(tx: Tx, subscriptionId: string, sessionId: string, actor: string | null) {
  const sub = await lockSubscription(tx, subscriptionId);
  if (sub.visitsReserved <= 0) throw new AppError("This visit was not held on the package.");
  await tx
    .update(subscriptions)
    .set({ visitsReserved: sql`${subscriptions.visitsReserved} - 1`, visitsConsumed: sql`${subscriptions.visitsConsumed} + 1`, updatedAt: new Date() })
    .where(eq(subscriptions.id, sub.id));
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "consume", visits: 1, sessionId, recordedBy: actor });
}

/** Gives a held visit back (a check-in undone by reception). */
export async function releaseVisit(tx: Tx, subscriptionId: string, sessionId: string, actor: string | null, reason: string) {
  const sub = await lockSubscription(tx, subscriptionId);
  if (sub.visitsReserved <= 0) return;
  await tx.update(subscriptions).set({ visitsReserved: sql`${subscriptions.visitsReserved} - 1`, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "release", visits: 1, sessionId, reason, recordedBy: actor });
}

/** Gives back a visit already used (a closed visit reversed by a manager). */
export async function reverseConsumedVisit(tx: Tx, subscriptionId: string, sessionId: string, actor: string | null, reason: string) {
  const sub = await lockSubscription(tx, subscriptionId);
  if (sub.visitsConsumed <= 0) throw new AppError("No used visit to give back on this package.");
  await tx.update(subscriptions).set({ visitsConsumed: sql`${subscriptions.visitsConsumed} - 1`, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "reverse", visits: 1, sessionId, reason, recordedBy: actor });
}

/** A manual correction of a package's visits (Admin panel / manager), with a reason. */
export async function adjustVisits(tx: Tx, subscriptionId: string, delta: number, reason: string, actor: string | null) {
  const sub = await lockSubscription(tx, subscriptionId);
  const next = sub.visitsAllocated + delta;
  if (next < sub.visitsConsumed + sub.visitsReserved) throw new AppError("That would leave fewer visits than already used.");
  await tx.update(subscriptions).set({ visitsAllocated: next, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "adjust", visits: delta, reason, recordedBy: actor });
  return { before: sub.visitsAllocated, after: next };
}

/**
 * Settles packages whose last day has passed: marks them expired and, if the
 * member renewed before the end, carries unused visits into the renewal by
 * the club's rule. Idempotent; safe to call on every read that needs it.
 */
export async function settleExpired(tx: Tx, memberId: string, today: string, rules: RuleValues): Promise<void> {
  const ended = await tx
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, memberId), eq(subscriptions.status, "active"), lt(subscriptions.endsOn, today)))
    .orderBy(asc(subscriptions.endsOn))
    .for("update");
  for (const sub of ended) {
    const remaining = visitsRemaining(sub);
    let carried = 0;
    if (remaining > 0 && sub.endsOn) {
      // The renewal starting the next day, or within the club's grace days.
      const nextStart = addDaysToDateString(sub.endsOn, 1);
      const [successor] = await tx
        .select()
        .from(subscriptions)
        .where(
          and(
            eq(subscriptions.memberId, memberId),
            eq(subscriptions.status, "active"),
            gte(subscriptions.startsOn, nextStart),
            lte(subscriptions.startsOn, addDaysToDateString(nextStart, rules["packages.graceDays"])),
          ),
        )
        .orderBy(asc(subscriptions.startsOn))
        .for("update")
        .limit(1);
      if (successor) {
        carried = carryOverVisits({ remaining, expired: false, rule: rules["packages.carryOver"], max: rules["packages.carryOverMax"] });
        if (carried > 0) {
          await tx
            .update(subscriptions)
            .set({ visitsAllocated: sql`${subscriptions.visitsAllocated} + ${carried}`, carriedOver: sql`${subscriptions.carriedOver} + ${carried}`, updatedAt: new Date() })
            .where(eq(subscriptions.id, successor.id));
          await ledger(tx, { clinicId: sub.clinicId, subscriptionId: successor.id, memberId, kind: "carry_over", visits: carried, reason: "Unused visits from the previous package" });
          await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId, kind: "carry_over", visits: -carried, reason: "Moved to the renewal" });
        }
      }
    }
    const lost = remaining - carried;
    await tx
      .update(subscriptions)
      .set({ status: "expired", visitsAllocated: sql`${subscriptions.visitsAllocated} - ${carried}`, updatedAt: new Date() })
      .where(eq(subscriptions.id, sub.id));
    if (lost > 0) await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId, kind: "expire", visits: -lost, reason: "Package ended with visits unused" });
  }
}

/**
 * Activates a paid package: sets its validity (from the start date chosen when
 * it was sold, else by the renewal rule), allocates its visits and settles the
 * package running today (see planPackageStart).
 */
export async function activateSubscription(tx: Tx, subscriptionId: string, rules: RuleValues, today: string, actor: string | null): Promise<Subscription> {
  const sub = await lockSubscription(tx, subscriptionId);
  if (sub.status !== "pending_payment") return sub;
  const snapshot = sub.planSnapshot as PlanSnapshot;

  await settleExpired(tx, sub.memberId, today, rules);
  const others = await tx
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, sub.memberId), eq(subscriptions.status, "active")))
    .orderBy(desc(subscriptions.endsOn))
    .for("update");

  const base = { today, validityDays: snapshot.validityDays, rule: rules["packages.renewalStarts"], active: others };
  // The chosen date was checked when the package was sold. If it no longer
  // fits (the payment came after the package would have ended, or another
  // package was activated meanwhile), the renewal rule decides instead, so
  // taking the payment never fails.
  const chosen = sub.requestedStart ? planPackageStart({ ...base, requested: sub.requestedStart }) : null;
  const decided = chosen?.ok ? chosen : planPackageStart(base);
  if (!decided.ok) throw new AppError("Could not work out the package dates.");
  const { startsOn, endsOn, running } = decided.plan;
  const visits = snapshot.paidVisits + snapshot.freeVisits;

  let carried = 0;
  // Renewed a few days late: the visits the last package lost when it ended
  // still carry over within the club's grace days (once).
  const lapsed = await lapsedWithinGrace(tx, sub.memberId, startsOn, rules["packages.graceDays"]);
  let graceCarry: { from: Subscription; visits: number } | null = null;
  if (lapsed) {
    const visits = carryOverVisits({ remaining: visitsRemaining(lapsed), expired: false, rule: rules["packages.carryOver"], max: rules["packages.carryOverMax"] });
    if (visits > 0) graceCarry = { from: lapsed, visits };
  }
  const current = running ? others.find((o) => o.id === running.id) ?? null : null;
  if (current && running?.action === "replace_now") {
    const remaining = visitsRemaining(current);
    carried = carryOverVisits({ remaining, expired: false, rule: rules["packages.carryOver"], max: rules["packages.carryOverMax"] });
    const lost = remaining - carried;
    await tx
      .update(subscriptions)
      .set({ status: "expired", endsOn: current.endsOn && today < current.endsOn ? today : current.endsOn, visitsAllocated: current.visitsAllocated - remaining, updatedAt: new Date() })
      .where(eq(subscriptions.id, current.id));
    if (carried > 0) await ledger(tx, { clinicId: sub.clinicId, subscriptionId: current.id, memberId: sub.memberId, kind: "carry_over", visits: -carried, reason: "Moved to the renewal", recordedBy: actor });
    if (lost > 0) await ledger(tx, { clinicId: sub.clinicId, subscriptionId: current.id, memberId: sub.memberId, kind: "expire", visits: -lost, reason: "Replaced by an immediate renewal", recordedBy: actor });
  } else if (current && running?.action === "shorten") {
    // Stays in use until the day before; settleExpired then hands its unused
    // visits to this package, which starts the next day.
    await tx.update(subscriptions).set({ endsOn: running.endsOn, updatedAt: new Date() }).where(eq(subscriptions.id, current.id));
  }

  if (graceCarry) {
    await tx
      .update(subscriptions)
      .set({ visitsAllocated: sql`${subscriptions.visitsAllocated} - ${graceCarry.visits}`, updatedAt: new Date() })
      .where(eq(subscriptions.id, graceCarry.from.id));
    // Those visits were logged as lost when the package ended: log them back first.
    await ledger(tx, { clinicId: sub.clinicId, subscriptionId: graceCarry.from.id, memberId: sub.memberId, kind: "adjust", visits: graceCarry.visits, reason: "Restored: renewed within the grace days", recordedBy: actor });
    await ledger(tx, { clinicId: sub.clinicId, subscriptionId: graceCarry.from.id, memberId: sub.memberId, kind: "carry_over", visits: -graceCarry.visits, reason: "Moved to the renewal (within the grace days)", recordedBy: actor });
    carried += graceCarry.visits;
  }

  const [updated] = await tx
    .update(subscriptions)
    .set({
      status: "active",
      startsOn,
      endsOn,
      visitsAllocated: visits + carried,
      carriedOver: carried,
      assessmentsAllocated: snapshot.assessmentsIncluded,
      activatedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(subscriptions.id, sub.id))
    .returning();
  await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "allocate", visits, reason: snapshot.name, recordedBy: actor });
  if (carried > 0) await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "carry_over", visits: carried, reason: "Unused visits from the previous package", recordedBy: actor });
  return updated;
}

/**
 * A sold package starts at once; what is paid is tracked on its invoice,
 * apart from the package. Packages still waiting for payment from before
 * (the old "activate on payment" setting) are activated here: at the member's
 * next check-in, payment or profile view, and by the club's background job.
 * Voiding an invoice cancels its package, so none of these has a void invoice.
 */
export async function activatePending(tx: Tx, input: { memberId?: string; rules: RuleValues; today: string; actor: string | null; limit?: number }): Promise<number> {
  const rows = await tx
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.status, "pending_payment"), input.memberId ? eq(subscriptions.memberId, input.memberId) : undefined))
    .orderBy(asc(subscriptions.createdAt))
    .limit(input.limit ?? 200);
  for (const row of rows) await activateSubscription(tx, row.id, input.rules, input.today, input.actor);
  return rows.length;
}

/**
 * The member's package that ended (expired, with visits left) at most
 * `graceDays` days before `startsOn`, and has not already handed visits on.
 */
async function lapsedWithinGrace(tx: Tx, memberId: string, startsOn: string, graceDays: number): Promise<Subscription | null> {
  if (graceDays <= 0) return null;
  const [row] = await tx
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.memberId, memberId),
        eq(subscriptions.status, "expired"),
        lt(subscriptions.endsOn, startsOn),
        gte(subscriptions.endsOn, addDaysToDateString(startsOn, -1 - graceDays)),
        sql`${subscriptions.visitsAllocated} > ${subscriptions.visitsConsumed} + ${subscriptions.visitsReserved}`,
        sql`not exists (select 1 from app.visit_credits vc where vc.subscription_id = ${subscriptions.id} and vc.kind = 'carry_over' and vc.visits < 0)`,
      ),
    )
    .orderBy(desc(subscriptions.endsOn))
    .for("update")
    .limit(1);
  return row ?? null;
}

/** Days from `a` to `b` inclusive (both YYYY-MM-DD). */
function spanDays(a: string, b: string): number {
  return Math.round((Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10)) - Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10))) / 86_400_000) + 1;
}

/** Most days one freeze or one extension may add. */
export const MAX_FREEZE_DAYS = 180;

/** Packages starting after this one: moving its end date would overlap them. */
async function assertNothingAfter(tx: Tx, sub: Subscription) {
  const [later] = await tx
    .select({ id: subscriptions.id })
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, sub.memberId), ne(subscriptions.id, sub.id), inArray(subscriptions.status, ["active", "pending_payment"]), gt(subscriptions.startsOn, sub.startsOn ?? "0000-01-01")))
    .limit(1);
  if (later) throw new AppError("This member already has a package after this one. Change that package first.");
}

function assertActiveWithDates(sub: Subscription): asserts sub is Subscription & { startsOn: string; endsOn: string } {
  if (sub.status !== "active" || !sub.startsOn || !sub.endsOn) throw new AppError("Only an active package can be changed this way.");
}

/**
 * Freezes a package (illness, travel): no visits from `from` to `until`, and
 * the end date moves back by the same number of days.
 */
export async function freezePackage(tx: Tx, input: { subscriptionId: string; from: string; until: string; today: string }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  assertActiveWithDates(sub);
  if (sub.endsOn < input.today) throw new AppError("This package has already ended.");
  if (sub.pausedUntil && sub.pausedUntil >= input.today) throw new AppError("This package is already on hold. End that hold first.");
  if (input.from < input.today) throw new AppError("A hold cannot start in the past.", { from: "Today or later" });
  if (input.until < input.from) throw new AppError("The hold must end on or after its first day.", { until: "On or after the first day" });
  if (input.from > sub.endsOn) throw new AppError("The hold must start before the package ends.", { from: "Before the package ends" });
  const days = spanDays(input.from, input.until);
  if (days > MAX_FREEZE_DAYS) throw new AppError(`A hold can be at most ${MAX_FREEZE_DAYS} days.`, { until: `At most ${MAX_FREEZE_DAYS} days` });
  await assertNothingAfter(tx, sub);
  const endsOn = addDaysToDateString(sub.endsOn, days);
  await tx.update(subscriptions).set({ pausedFrom: input.from, pausedUntil: input.until, endsOn, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  return { before: sub.endsOn, after: endsOn, days };
}

/** Ends a hold early (from today): the end date comes forward by the days not used. */
export async function endFreeze(tx: Tx, input: { subscriptionId: string; today: string }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  assertActiveWithDates(sub);
  if (!sub.pausedFrom || !sub.pausedUntil || sub.pausedUntil < input.today) throw new AppError("This package is not on hold.");
  await assertNothingAfter(tx, sub);
  // Not started yet: drop it entirely. Running: it ends yesterday.
  const newUntil = sub.pausedFrom >= input.today ? null : addDaysToDateString(input.today, -1);
  const unused = newUntil ? spanDays(input.today, sub.pausedUntil) : spanDays(sub.pausedFrom, sub.pausedUntil);
  const endsOn = addDaysToDateString(sub.endsOn, -unused);
  await tx
    .update(subscriptions)
    .set({ pausedFrom: newUntil ? sub.pausedFrom : null, pausedUntil: newUntil, endsOn, updatedAt: new Date() })
    .where(eq(subscriptions.id, sub.id));
  return { before: sub.endsOn, after: endsOn };
}

/** Moves a package's end date later by `days` (goodwill, club closure). */
export async function extendPackage(tx: Tx, input: { subscriptionId: string; days: number; today: string }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  assertActiveWithDates(sub);
  if (input.days < 1 || input.days > MAX_FREEZE_DAYS) throw new AppError(`Extend by 1 to ${MAX_FREEZE_DAYS} days.`, { days: `1 to ${MAX_FREEZE_DAYS}` });
  await assertNothingAfter(tx, sub);
  const endsOn = addDaysToDateString(sub.endsOn, input.days);
  await tx.update(subscriptions).set({ endsOn, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  return { before: sub.endsOn, after: endsOn };
}

/**
 * Cancels a package: its remaining visits are removed (ledger row) and it
 * stops giving visits. Money is handled by the caller (refund, write-off).
 */
export async function cancelSubscription(tx: Tx, input: { subscriptionId: string; reason: string; actor: string | null }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  if (sub.status === "cancelled") throw new AppError("This package is already cancelled.");
  if (sub.visitsReserved > 0) throw new AppError("The member is checked in on this package. Check them out first.");
  const remaining = visitsRemaining(sub);
  await tx
    .update(subscriptions)
    .set({ status: "cancelled", cancelledAt: new Date(), cancelReason: input.reason, visitsAllocated: sub.visitsConsumed, updatedAt: new Date() })
    .where(eq(subscriptions.id, sub.id));
  if (remaining > 0 && sub.status === "active") {
    await ledger(tx, { clinicId: sub.clinicId, subscriptionId: sub.id, memberId: sub.memberId, kind: "expire", visits: -remaining, reason: `Cancelled: ${input.reason}`, recordedBy: input.actor });
  }
  return { sub, remaining };
}

/**
 * Changes when a package starts, while none of its visits are used: a package
 * waiting for payment just records the new date; an active one gets new dates.
 */
export async function changePackageStart(tx: Tx, input: { subscriptionId: string; startsOn: string; today: string; rules: RuleValues }) {
  const sub = await lockSubscription(tx, input.subscriptionId);
  if (sub.status !== "active" && sub.status !== "pending_payment") throw new AppError("Only an active or unpaid package can be moved.");
  if (sub.visitsConsumed > 0 || sub.visitsReserved > 0) throw new AppError("Visits have been used on this package, so its start date cannot change.");
  if (sub.pausedFrom) throw new AppError("This package has a hold. End the hold before moving it.");
  const snapshot = sub.planSnapshot as PlanSnapshot;
  const others = await tx
    .select({ id: subscriptions.id, startsOn: subscriptions.startsOn, endsOn: subscriptions.endsOn })
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, sub.memberId), eq(subscriptions.status, "active"), ne(subscriptions.id, sub.id)));
  const plan = planPackageStart({ today: input.today, validityDays: snapshot.validityDays, rule: input.rules["packages.renewalStarts"], requested: input.startsOn, active: others });
  if (!plan.ok) return { ok: false as const, refusal: plan.refusal };
  if (plan.plan.running) throw new AppError("Another package is running on that date. Choose a date after it ends.", { startsOn: "After the running package" });
  if (sub.status === "pending_payment") {
    await tx.update(subscriptions).set({ requestedStart: input.startsOn, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  } else {
    await tx.update(subscriptions).set({ startsOn: plan.plan.startsOn, endsOn: plan.plan.endsOn, requestedStart: input.startsOn, updatedAt: new Date() }).where(eq(subscriptions.id, sub.id));
  }
  return { ok: true as const, before: sub.startsOn ?? sub.requestedStart, startsOn: plan.plan.startsOn, endsOn: plan.plan.endsOn };
}

/** A package's credit history, newest first (the profile's "Visit history"). */
export async function packageLedger(tx: Tx, memberId: string, limit = 100) {
  return tx
    .select()
    .from(visitCredits)
    .where(eq(visitCredits.memberId, memberId))
    .orderBy(desc(visitCredits.createdAt))
    .limit(limit);
}

/** The package to show for a member: the running one, else the next to start, else the latest. */
export function displaySubscription(subs: Subscription[], today: string): Subscription | null {
  const active = subs.filter((s) => s.status === "active");
  const running = active.filter((s) => (!s.startsOn || s.startsOn <= today) && (!s.endsOn || s.endsOn >= today));
  running.sort((a, b) => (a.endsOn ?? "").localeCompare(b.endsOn ?? ""));
  if (running[0]) return running[0];
  const upcoming = active.filter((s) => s.startsOn && s.startsOn > today).sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""));
  if (upcoming[0]) return upcoming[0];
  return subs[0] ?? null;
}

/** Totals across a member's running and upcoming packages. */
export function visitSummary(subs: Subscription[], today: string) {
  const live = subs.filter((s) => s.status === "active" && (!s.endsOn || s.endsOn >= today));
  const allocated = live.reduce((n, s) => n + s.visitsAllocated, 0);
  const used = live.reduce((n, s) => n + s.visitsConsumed, 0);
  const held = live.reduce((n, s) => n + s.visitsReserved, 0);
  return { allocated, used, held, remaining: Math.max(0, allocated - used - held) };
}

export async function subscriptionsByIds(tx: Tx, ids: string[]) {
  if (ids.length === 0) return [];
  return tx.select().from(subscriptions).where(inArray(subscriptions.id, ids));
}
