import "server-only";

// Packages a member has bought, and the visit-credit engine behind them.
//
// Counters on the subscription row (allocated / consumed / reserved) are the
// fast path, guarded by CHECK constraints; every change also writes an
// append-only visit_credits row. Callers lock the subscription row first
// (lockSubscription) so concurrent check-ins cannot oversell a visit.
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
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
      const nextStart = addDaysToDateString(sub.endsOn, 1);
      const [successor] = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.memberId, memberId), eq(subscriptions.status, "active"), eq(subscriptions.startsOn, nextStart)))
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
