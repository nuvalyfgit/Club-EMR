import "server-only";

// Check-in and check-out. Both are safe to repeat: a double tap or a retry
// after a lost connection returns the same open visit, and the member row is
// locked first so two devices cannot open two visits or hold two credits.
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { members, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { addDaysToDateString, isValidTimeString, zonedTimeToUtc } from "@/lib/time";
import { decideCheckIn, durationMinutes, pickSubscription, visitsRemaining } from "./visit-rules";
import { formatDate } from "@/lib/format";
import { consumeVisit, lockSubscription, releaseVisit, reserveVisit, settleExpired } from "@/features/billing/subscriptions.service";

export type Visit = typeof visitSessions.$inferSelect;
export type Actor = { type: "staff" | "member" | "admin" | "system"; id: string | null };

export class NoPackageError extends AppError {
  constructor(message = "No visits are available on this member's package. Please see reception for a renewal or a single visit.") {
    super(message);
  }
}

async function lockMember(tx: Tx, memberId: string) {
  const [member] = await tx.select({ id: members.id, status: members.status, clinicId: members.clinicId }).from(members).where(eq(members.id, memberId)).for("update").limit(1);
  if (!member) throw new AppError("Member not found.");
  return member;
}

export async function openVisitFor(tx: Tx, memberId: string): Promise<Visit | null> {
  const [visit] = await tx.select().from(visitSessions).where(and(eq(visitSessions.memberId, memberId), eq(visitSessions.status, "open"))).limit(1);
  return visit ?? null;
}

export async function checkIn(
  tx: Tx,
  input: { memberId: string; source: "member" | "reception"; actor: Actor; today: string; rules: RuleValues; billingOverride?: "free_trial" | "to_bill" },
): Promise<{ visit: Visit; replayed: boolean }> {
  const member = await lockMember(tx, input.memberId);
  if (member.status !== "active") throw new AppError("This membership is not active. Please see reception.");

  const existing = await openVisitFor(tx, input.memberId);
  if (existing) return { visit: existing, replayed: true };

  await settleExpired(tx, input.memberId, input.today, input.rules);
  const subs = await tx
    .select()
    .from(subscriptions)
    .where(and(eq(subscriptions.memberId, input.memberId), eq(subscriptions.status, "active")))
    .for("update");
  const usable = input.billingOverride ? null : pickSubscription(subs, input.today);
  const decision = input.billingOverride
    ? ({ kind: "to_bill" } as const)
    : decideCheckIn({ usable, noPackageRule: input.rules["checkin.noPackage"], byReception: input.source === "reception" });
  if (decision.kind === "refuse") {
    // A package bought to start later: say when, rather than "renew".
    const next = subs
      .filter((s) => s.startsOn && s.startsOn > input.today && visitsRemaining(s) > 0)
      .sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""))[0];
    if (next?.startsOn) throw new NoPackageError(`This package starts on ${formatDate(next.startsOn, "UTC")}. Please see reception to visit before then.`);
    throw new NoPackageError();
  }

  const billingStatus = decision.kind === "covered" ? "covered" : input.billingOverride === "free_trial" ? "free_trial" : "to_bill";
  const [visit] = await tx
    .insert(visitSessions)
    .values({
      clinicId: member.clinicId,
      memberId: input.memberId,
      subscriptionId: decision.kind === "covered" ? decision.subscriptionId : null,
      billingStatus,
      checkInSource: input.source,
      checkInBy: input.actor.type === "member" ? null : input.actor.id,
    })
    .returning();

  if (decision.kind === "covered") {
    const sub = await lockSubscription(tx, decision.subscriptionId);
    await reserveVisit(tx, sub, visit.id, input.actor.id);
  }
  await notifyLive(tx, { c: member.clinicId, k: "visit", m: input.memberId });
  return { visit, replayed: false };
}

export async function checkOut(
  tx: Tx,
  input: { memberId: string; source: "member" | "reception" | "auto"; actor: Actor; reason?: string },
): Promise<{ visit: Visit; replayed: boolean }> {
  await lockMember(tx, input.memberId);
  const open = await openVisitFor(tx, input.memberId);
  if (!open) {
    // A repeated check-out (double tap) returns the visit just closed.
    const [recent] = await tx
      .select()
      .from(visitSessions)
      .where(and(eq(visitSessions.memberId, input.memberId), eq(visitSessions.status, "closed"), gte(visitSessions.checkOutAt, new Date(Date.now() - 2 * 60_000))))
      .orderBy(desc(visitSessions.checkOutAt))
      .limit(1);
    if (recent) return { visit: recent, replayed: true };
    throw new AppError("There is no open visit to check out.");
  }

  const now = new Date();
  if (open.billingStatus === "covered" && open.subscriptionId) {
    await consumeVisit(tx, open.subscriptionId, open.id, input.actor.id);
  }
  const [visit] = await tx
    .update(visitSessions)
    .set({
      status: "closed",
      checkOutAt: now,
      durationMinutes: durationMinutes(open.checkInAt, now),
      checkOutSource: input.source,
      checkOutBy: input.actor.type === "member" ? null : input.actor.id,
      closedReason: input.source === "member" ? "member" : input.source === "auto" ? "auto" : "reception",
      updatedAt: now,
    })
    .where(eq(visitSessions.id, open.id))
    .returning();
  await notifyLive(tx, { c: open.clinicId, k: "visit", m: input.memberId });
  return { visit, replayed: false };
}

/** Undoes a check-in made by mistake: the held visit goes back to the package. */
export async function cancelVisit(tx: Tx, input: { visitId: string; actor: Actor; reason: string }): Promise<Visit> {
  const [open] = await tx.select().from(visitSessions).where(eq(visitSessions.id, input.visitId)).for("update").limit(1);
  if (!open) throw new AppError("Visit not found.");
  if (open.status !== "open") throw new AppError("Only an open visit can be cancelled.");
  if (open.billingStatus === "covered" && open.subscriptionId) await releaseVisit(tx, open.subscriptionId, open.id, input.actor.id, input.reason);
  const now = new Date();
  const [visit] = await tx
    .update(visitSessions)
    .set({ status: "closed", checkOutAt: now, durationMinutes: 0, billingStatus: "waived", checkOutSource: "reception", checkOutBy: input.actor.id, closedReason: "cancelled", updatedAt: now })
    .where(eq(visitSessions.id, open.id))
    .returning();
  await notifyLive(tx, { c: open.clinicId, k: "visit", m: open.memberId });
  return visit;
}

export type OpenVisitRow = { id: string; memberId: string; memberCode: string; fullName: string; checkInAt: Date; billingStatus: string; checkInSource: string };

export async function listOpenVisits(tx: Tx): Promise<OpenVisitRow[]> {
  return tx
    .select({
      id: visitSessions.id,
      memberId: visitSessions.memberId,
      memberCode: members.memberCode,
      fullName: members.fullName,
      checkInAt: visitSessions.checkInAt,
      billingStatus: visitSessions.billingStatus,
      checkInSource: visitSessions.checkInSource,
    })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(eq(visitSessions.status, "open"))
    .orderBy(visitSessions.checkInAt);
}

export type VisitHistoryRow = OpenVisitRow & { checkOutAt: Date | null; durationMinutes: number | null; status: string; closedReason: string | null };

export async function listVisits(tx: Tx, range: { from: Date; to: Date }, memberId?: string, limit = 500): Promise<VisitHistoryRow[]> {
  return tx
    .select({
      id: visitSessions.id,
      memberId: visitSessions.memberId,
      memberCode: members.memberCode,
      fullName: members.fullName,
      checkInAt: visitSessions.checkInAt,
      checkOutAt: visitSessions.checkOutAt,
      durationMinutes: visitSessions.durationMinutes,
      status: visitSessions.status,
      closedReason: visitSessions.closedReason,
      billingStatus: visitSessions.billingStatus,
      checkInSource: visitSessions.checkInSource,
    })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(and(gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), memberId ? eq(visitSessions.memberId, memberId) : undefined))
    .orderBy(desc(visitSessions.checkInAt))
    .limit(limit);
}

/** Visits opened today that still need billing (no package covered them). */
export async function countToBill(tx: Tx): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(visitSessions).where(eq(visitSessions.billingStatus, "to_bill"));
  return Number(row?.n ?? 0);
}

/** The most recent closing time that has passed (club-local "HH:MM"), as an instant. */
export function lastClosingInstant(today: string, closingTime: string, timeZone: string, now = new Date()): Date {
  const todayClose = zonedTimeToUtc(today, closingTime, timeZone);
  return now >= todayClose ? todayClose : zonedTimeToUtc(addDaysToDateString(today, -1), closingTime, timeZone);
}

/**
 * The club's "close open visits at closing time" rule. There is no background
 * worker: this runs whenever a reception screen or the member page loads, and
 * closes visits opened before the last closing time, timed at that closing time.
 */
export async function autoCloseStale(tx: Tx, input: { rules: RuleValues; today: string; timeZone: string }): Promise<number> {
  if (!input.rules["checkin.autoClose"] || !isValidTimeString(input.rules["checkin.closingTime"])) return 0;
  const cutoff = lastClosingInstant(input.today, input.rules["checkin.closingTime"], input.timeZone);
  const stale = await tx
    .select()
    .from(visitSessions)
    .where(and(eq(visitSessions.status, "open"), lt(visitSessions.checkInAt, cutoff)))
    .for("update", { skipLocked: true })
    .limit(200);
  for (const open of stale) {
    if (open.billingStatus === "covered" && open.subscriptionId) await consumeVisit(tx, open.subscriptionId, open.id, null);
    await tx
      .update(visitSessions)
      .set({ status: "closed", checkOutAt: cutoff, durationMinutes: durationMinutes(open.checkInAt, cutoff), checkOutSource: "auto", closedReason: "auto", updatedAt: new Date() })
      .where(eq(visitSessions.id, open.id));
  }
  if (stale[0]) await notifyLive(tx, { c: stale[0].clinicId, k: "visit" });
  return stale.length;
}
