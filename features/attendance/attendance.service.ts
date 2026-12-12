import "server-only";

// Check-in and check-out. Both are safe to repeat: a double tap or a retry
// after a lost connection returns the same open visit, and the member row is
// locked first so two devices cannot open two visits or hold two credits.
import { and, asc, desc, eq, gte, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { invoices, members, subscriptions, visitSessions } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { AppError } from "@/lib/errors";
import { notifyLive } from "@/lib/live";
import { toMinor } from "@/lib/money";
import { addDaysToDateString, isValidTimeString, toZonedDateTime, zonedTimeToUtc } from "@/lib/time";
import { decideCheckIn, durationMinutes, openedOnEarlierDay, pickSubscription, staleCloseInstant, visitsRemaining, withinHours } from "./visit-rules";
import { formatDate } from "@/lib/format";
import { dayRange } from "@/features/club/day-range";
import { activatePending, consumeVisit, lockSubscription, releaseVisit, reserveVisit, reverseConsumedVisit, settleExpired } from "@/features/billing/subscriptions.service";

export type Visit = typeof visitSessions.$inferSelect;
export type Actor = { type: "staff" | "member" | "admin" | "system"; id: string | null };

/** Check-in refused because no package can give a visit. The message depends on who is reading it. */
export class NoPackageError extends AppError {
  constructor(message = "No visits are available on this member's package. Please see reception for a renewal or a single visit.") {
    super(message);
  }
}

const MEMBER_NO_PACKAGE = "You have no visits available right now. Please see reception to renew your package or pay for a single visit.";

/** The member's visit for today is complete (the club's one-visit-a-day rule). */
export class VisitDoneError extends AppError {
  constructor(byMember: boolean) {
    super(byMember ? "Today's visit has been completed. Your next check-in will be available tomorrow." : "This member's visit today is already complete. The next check-in is available tomorrow.");
  }
}

/** A visit that counts: not undone at the desk and not reversed by a manager. */
const countedVisit = and(isNull(visitSessions.reversedAt), or(isNull(visitSessions.closedReason), ne(visitSessions.closedReason, "cancelled")));

/**
 * The member's completed visit today (club-local day), if any: checked in
 * today and checked out, not undone or reversed. With the one-visit-a-day
 * rule, no second check-in is allowed until tomorrow.
 */
export async function completedVisitToday(tx: Tx, memberId: string, today: string, timeZone: string): Promise<Visit | null> {
  const range = dayRange(today, today, timeZone);
  const [visit] = await tx
    .select()
    .from(visitSessions)
    .where(and(eq(visitSessions.memberId, memberId), eq(visitSessions.status, "closed"), gte(visitSessions.checkInAt, range.from), lt(visitSessions.checkInAt, range.to), countedVisit))
    .orderBy(desc(visitSessions.checkOutAt))
    .limit(1);
  return visit ?? null;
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

/** Free trial visits a member has had (an undone trial still counts as given). */
export async function freeTrialsUsed(tx: Tx, memberId: string): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(visitSessions)
    .where(and(eq(visitSessions.memberId, memberId), eq(visitSessions.billingStatus, "free_trial")));
  return Number(row?.n ?? 0);
}

/** What a member owes in total and past its due date (YYYY-MM-DD `today`), as decimal strings. */
export async function memberDues(tx: Tx, memberId: string, today: string): Promise<{ total: string; overdue: string }> {
  const [row] = await tx
    .select({
      total: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}), 0)::numeric(12,2)::text`,
      overdue: sql<string>`coalesce(sum(${invoices.total} - ${invoices.amountPaid} - ${invoices.writtenOff}) filter (where ${invoices.dueOn} < ${today}::date), 0)::numeric(12,2)::text`,
    })
    .from(invoices)
    .where(and(eq(invoices.memberId, memberId), eq(invoices.status, "issued"), sql`${invoices.amountPaid} + ${invoices.writtenOff} < ${invoices.total}`));
  return { total: row?.total ?? "0.00", overdue: row?.overdue ?? "0.00" };
}

/** Closes a visit left open from an earlier day at that day's closing time; its held visit is used. */
async function closeStaleVisit(tx: Tx, open: Visit, closeAt: Date) {
  if (open.billingStatus === "covered" && open.subscriptionId) await consumeVisit(tx, open.subscriptionId, open.id, null);
  await tx
    .update(visitSessions)
    .set({ status: "closed", checkOutAt: closeAt, durationMinutes: durationMinutes(open.checkInAt, closeAt), checkOutSource: "auto", closedReason: "auto", updatedAt: new Date() })
    .where(eq(visitSessions.id, open.id));
}

export type CheckInResult = {
  visit: Visit;
  replayed: boolean;
  /** A visit left open from an earlier day that was closed first. */
  closedStale: Visit | null;
  /** What the member owes past its due date, when the club warns about it (decimal string, "0.00" when nothing). */
  overdue: string;
};

export async function checkIn(
  tx: Tx,
  input: {
    memberId: string;
    source: "member" | "reception";
    actor: Actor;
    today: string;
    rules: RuleValues;
    /** The club's time zone: a visit left open from an earlier day is closed first. */
    timeZone: string;
    billingOverride?: "free_trial" | "to_bill";
    /** Test hook: the current instant. */
    now?: Date;
  },
): Promise<CheckInResult> {
  const byMember = input.source === "member";
  const member = await lockMember(tx, input.memberId);
  if (member.status !== "active") throw new AppError(byMember ? "Your membership is not active. Please see reception." : "This member is not active.");

  let closedStale: Visit | null = null;
  const existing = await openVisitFor(tx, input.memberId);
  if (existing) {
    // Today's open visit: a double tap or a retry returns it.
    if (!openedOnEarlierDay(existing.checkInAt, input.today, input.timeZone)) return { visit: existing, replayed: true, closedStale: null, overdue: "0.00" };
    // A forgotten check-out from an earlier day: close it at that day's closing time, then check in today.
    await closeStaleVisit(tx, existing, staleCloseInstant(existing.checkInAt, input.rules["checkin.closingTime"], input.timeZone));
    closedStale = existing;
  }

  // One visit a day: checked out today means no new check-in until tomorrow (reception and the QR page alike).
  if (input.rules["checkin.oncePerDay"] && (await completedVisitToday(tx, input.memberId, input.today, input.timeZone))) {
    throw new VisitDoneError(byMember);
  }

  if (byMember && input.rules["checkin.memberHoursOnly"]) {
    const nowTime = toZonedDateTime(input.now ?? new Date(), input.timeZone).time;
    if (!withinHours(nowTime, input.rules["checkin.openingTime"], input.rules["checkin.closingTime"])) {
      throw new AppError(`The club is closed now. Check-in is open from ${input.rules["checkin.openingTime"]} to ${input.rules["checkin.closingTime"]}.`);
    }
  }

  let overdue = "0.00";
  if (input.rules["checkin.dues"] !== "off") {
    overdue = (await memberDues(tx, input.memberId, input.today)).overdue;
    if (byMember && input.rules["checkin.dues"] === "block" && toMinor(overdue) > 0) {
      throw new AppError("You have a balance past its due date. Please see reception to check in.");
    }
  }

  if (input.billingOverride === "free_trial") {
    const allowed = input.rules["checkin.freeTrials"];
    const used = await freeTrialsUsed(tx, input.memberId);
    if (used >= allowed) {
      throw new AppError(allowed === 0 ? "This club does not give free trial visits." : `This member has already had ${used} free trial visit${used === 1 ? "" : "s"} (the club allows ${allowed}).`);
    }
  }

  await settleExpired(tx, input.memberId, input.today, input.rules);
  await activatePending(tx, { memberId: input.memberId, rules: input.rules, today: input.today, actor: input.actor.id });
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
    // A package bought to start later, or one that is frozen: say when, rather than "renew".
    const next = subs
      .filter((s) => s.startsOn && s.startsOn > input.today && visitsRemaining(s) > 0)
      .sort((a, b) => (a.startsOn ?? "").localeCompare(b.startsOn ?? ""))[0];
    const day = (d: string) => formatDate(d, "UTC");
    if (next?.startsOn) {
      throw new NoPackageError(byMember ? `Your package starts on ${day(next.startsOn)}. Please see reception to visit before then.` : `This package starts on ${day(next.startsOn)}.`);
    }
    const frozen = subs.find((s) => s.pausedFrom && s.pausedUntil && s.pausedFrom <= input.today && s.pausedUntil >= input.today);
    if (frozen?.pausedUntil) {
      throw new NoPackageError(byMember ? `Your package is on hold until ${day(frozen.pausedUntil)}. Please see reception to visit before then.` : `This package is on hold until ${day(frozen.pausedUntil)}.`);
    }
    throw new NoPackageError(byMember ? MEMBER_NO_PACKAGE : undefined);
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
  return { visit, replayed: false, closedStale, overdue };
}

export async function checkOut(
  tx: Tx,
  input: {
    memberId: string;
    source: "member" | "reception" | "auto";
    actor: Actor;
    reason?: string;
    /**
     * With the club's day and time zone, a visit left open from an earlier day
     * is closed at that day's closing time instead of now (a 20-hour visit
     * would skew the averages).
     */
    club?: { today: string; timeZone: string; closingTime: string };
    /** "forgotten": reception closes a visit nobody checked out; its length is unknown and left out of averages. */
    mode?: "now" | "forgotten";
  },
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
  return { visit: await closeVisit(tx, open, input), replayed: false };
}

async function closeVisit(tx: Tx, open: Visit, input: { source: "member" | "reception" | "auto"; actor: Actor; club?: { today: string; timeZone: string; closingTime: string }; mode?: "now" | "forgotten" }): Promise<Visit> {
  const stale = input.club ? openedOnEarlierDay(open.checkInAt, input.club.today, input.club.timeZone) : false;
  const forgotten = input.mode === "forgotten";
  const closeAt = stale && input.club ? staleCloseInstant(open.checkInAt, input.club.closingTime, input.club.timeZone) : new Date();
  if (open.billingStatus === "covered" && open.subscriptionId) {
    await consumeVisit(tx, open.subscriptionId, open.id, input.actor.id);
  }
  const [visit] = await tx
    .update(visitSessions)
    .set({
      status: "closed",
      checkOutAt: closeAt,
      durationMinutes: forgotten ? null : durationMinutes(open.checkInAt, closeAt),
      checkOutSource: input.source,
      checkOutBy: input.actor.type === "member" ? null : input.actor.id,
      closedReason: forgotten ? "forgotten" : stale ? "auto" : input.source === "member" ? "member" : input.source === "auto" ? "auto" : "reception",
      updatedAt: new Date(),
    })
    .where(eq(visitSessions.id, open.id))
    .returning();
  await notifyLive(tx, { c: open.clinicId, k: "visit", m: open.memberId });
  return visit;
}

/**
 * Reception closes every visit past the overdue time that nobody checked out:
 * their length is unknown, so it is left out of the averages. Visits from an
 * earlier day close at that day's closing time.
 */
export async function closeOverdueVisits(tx: Tx, input: { actor: Actor; overdueHours: number; club: { today: string; timeZone: string; closingTime: string } }): Promise<number> {
  const cutoff = new Date(Date.now() - input.overdueHours * 3600_000);
  const overdue = await tx.select().from(visitSessions).where(and(eq(visitSessions.status, "open"), lt(visitSessions.checkInAt, cutoff))).for("update", { skipLocked: true }).limit(200);
  for (const open of overdue) {
    const stale = openedOnEarlierDay(open.checkInAt, input.club.today, input.club.timeZone);
    await closeVisit(tx, open, { source: "reception", actor: input.actor, club: input.club, mode: stale ? "now" : "forgotten" });
  }
  return overdue.length;
}

/**
 * Undoes a check-in made by mistake: the held visit goes back to the package.
 * Within the club's time limit anyone who checks members in can undo; after
 * it, only staff allowed to override (`canOverride`).
 */
export async function cancelVisit(tx: Tx, input: { visitId: string; actor: Actor; reason: string; undoMinutes: number; canOverride: boolean }): Promise<Visit> {
  const [open] = await tx.select().from(visitSessions).where(eq(visitSessions.id, input.visitId)).for("update").limit(1);
  if (!open) throw new AppError("Visit not found.");
  if (open.status !== "open") throw new AppError("Only an open visit can be undone. A Club Manager can reverse a closed visit.");
  const ageMinutes = (Date.now() - open.checkInAt.getTime()) / 60_000;
  if (!input.canOverride && ageMinutes > input.undoMinutes) {
    throw new AppError(`A check-in can be undone within ${input.undoMinutes} minutes. Ask a Club Manager.`);
  }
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

/**
 * Reverses a closed visit (checked in by mistake, wrong member): a package
 * visit goes back to its package with a ledger row; a visit still to bill is
 * waived. The visit stays on record, marked reversed with the reason.
 */
export async function reverseVisit(tx: Tx, input: { visitId: string; actor: Actor; reason: string }): Promise<Visit> {
  const [row] = await tx.select().from(visitSessions).where(eq(visitSessions.id, input.visitId)).for("update").limit(1);
  if (!row) throw new AppError("Visit not found.");
  if (row.status !== "closed") throw new AppError("This visit is still open: undo the check-in instead.");
  if (row.reversedAt || row.closedReason === "cancelled") throw new AppError("This visit was already undone.");
  if (row.billingStatus === "billed" || row.invoiceId) throw new AppError("This visit has an invoice: void or refund the invoice instead.");
  if (row.billingStatus === "covered" && row.subscriptionId) await reverseConsumedVisit(tx, row.subscriptionId, row.id, input.actor.id, input.reason);
  const [visit] = await tx
    .update(visitSessions)
    .set({ billingStatus: "waived", reversedAt: new Date(), reversedBy: input.actor.id, reverseReason: input.reason, updatedAt: new Date() })
    .where(eq(visitSessions.id, row.id))
    .returning();
  await notifyLive(tx, { c: row.clinicId, k: "visit", m: row.memberId });
  return visit;
}

export type OpenVisitRow = { id: string; memberId: string; memberCode: string; fullName: string; checkInAt: Date; billingStatus: string; checkInSource: string; invoiceId: string | null };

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
      invoiceId: visitSessions.invoiceId,
    })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(eq(visitSessions.status, "open"))
    .orderBy(visitSessions.checkInAt);
}

export type VisitHistoryRow = OpenVisitRow & { checkOutAt: Date | null; durationMinutes: number | null; status: string; closedReason: string | null; reversedAt: Date | null; reverseReason: string | null };

export type VisitFilter = { memberId?: string; billing?: "covered" | "to_bill" | "billed" | "free_trial" | "waived"; source?: "member" | "reception"; state?: "open" | "closed" };

function visitWhere(range: { from: Date; to: Date }, filter: VisitFilter) {
  return and(
    gte(visitSessions.checkInAt, range.from),
    lt(visitSessions.checkInAt, range.to),
    filter.memberId ? eq(visitSessions.memberId, filter.memberId) : undefined,
    filter.billing ? eq(visitSessions.billingStatus, filter.billing) : undefined,
    filter.source ? eq(visitSessions.checkInSource, filter.source) : undefined,
    filter.state ? eq(visitSessions.status, filter.state) : undefined,
  );
}

export async function listVisits(tx: Tx, range: { from: Date; to: Date }, filter: VisitFilter = {}, limit = 500, offset = 0): Promise<VisitHistoryRow[]> {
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
      invoiceId: visitSessions.invoiceId,
      reversedAt: visitSessions.reversedAt,
      reverseReason: visitSessions.reverseReason,
    })
    .from(visitSessions)
    .innerJoin(members, eq(members.id, visitSessions.memberId))
    .where(visitWhere(range, filter))
    .orderBy(desc(visitSessions.checkInAt))
    .limit(limit)
    .offset(offset);
}

/** Rows `listVisits` would return without a limit (for paging). */
export async function countVisits(tx: Tx, range: { from: Date; to: Date }, filter: VisitFilter = {}): Promise<number> {
  const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(visitSessions).where(visitWhere(range, filter));
  return Number(row?.n ?? 0);
}

/** Totals for a range, computed in the database (not from a capped list). Undone visits are left out. */
export async function visitTotals(tx: Tx, range: { from: Date; to: Date }, filter: VisitFilter = {}) {
  const [row] = await tx
    .select({
      visits: sql<number>`count(*)::int`,
      members: sql<number>`count(distinct ${visitSessions.memberId})::int`,
      avgMinutes: sql<number | null>`round(avg(${visitSessions.durationMinutes}) filter (where ${visitSessions.status} = 'closed'))::int`,
      open: sql<number>`count(*) filter (where ${visitSessions.status} = 'open')::int`,
    })
    .from(visitSessions)
    .where(and(visitWhere(range, filter), isNull(visitSessions.reversedAt), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`));
  return { visits: Number(row?.visits ?? 0), members: Number(row?.members ?? 0), avgMinutes: row?.avgMinutes == null ? null : Number(row.avgMinutes), open: Number(row?.open ?? 0) };
}

/**
 * A package sold while today's visit waits to be billed covers that visit: it
 * moves onto the package (the visit held while the member is inside, used
 * once they have left), leaves "Visits to bill" and is never billed. Only
 * today's visits with no invoice, and only while a package can give a visit
 * today (one starting later leaves the visit to bill). Returns how many moved.
 */
export async function coverTodaysUnbilledVisits(tx: Tx, input: { memberId: string; today: string; timeZone: string; actor: string | null }): Promise<number> {
  const range = dayRange(input.today, input.today, input.timeZone);
  const waiting = await tx
    .select()
    .from(visitSessions)
    .where(
      and(
        eq(visitSessions.memberId, input.memberId),
        eq(visitSessions.billingStatus, "to_bill"),
        isNull(visitSessions.invoiceId),
        isNull(visitSessions.reversedAt),
        gte(visitSessions.checkInAt, range.from),
        lt(visitSessions.checkInAt, range.to),
      ),
    )
    .orderBy(asc(visitSessions.checkInAt))
    .for("update");
  let covered = 0;
  for (const visit of waiting) {
    const subs = await tx
      .select()
      .from(subscriptions)
      .where(and(eq(subscriptions.memberId, input.memberId), eq(subscriptions.status, "active")))
      .for("update");
    const usable = pickSubscription(subs, input.today);
    if (!usable) break;
    await tx.update(visitSessions).set({ billingStatus: "covered", subscriptionId: usable.id, updatedAt: new Date() }).where(eq(visitSessions.id, visit.id));
    await reserveVisit(tx, usable, visit.id, input.actor);
    if (visit.status === "closed") await consumeVisit(tx, usable.id, visit.id, input.actor);
    covered += 1;
  }
  if (covered > 0) await notifyLive(tx, { c: waiting[0].clinicId, k: "visit", m: input.memberId });
  return covered;
}

/** Visits that still need billing: no package covered them and no invoice was raised yet. */
export async function countToBill(tx: Tx): Promise<number> {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(visitSessions)
    .where(and(eq(visitSessions.billingStatus, "to_bill"), isNull(visitSessions.invoiceId)));
  return Number(row?.n ?? 0);
}

/** The most recent closing time that has passed (club-local "HH:MM"), as an instant. */
export function lastClosingInstant(today: string, closingTime: string, timeZone: string, now = new Date()): Date {
  const todayClose = zonedTimeToUtc(today, closingTime, timeZone);
  return now >= todayClose ? todayClose : zonedTimeToUtc(addDaysToDateString(today, -1), closingTime, timeZone);
}

/**
 * The club's "close open visits at closing time" rule. Runs from the
 * background jobs (lib/jobs) and whenever a reception screen loads, and closes
 * visits opened before the last closing time, timed at that closing time.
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
  for (const open of stale) await closeStaleVisit(tx, open, cutoff);
  if (stale[0]) await notifyLive(tx, { c: stale[0].clinicId, k: "visit" });
  return stale.length;
}

/** A member's most recent visits, newest first (member page and profile). */
export async function recentVisitsFor(tx: Tx, memberId: string, limit = 10) {
  return tx
    .select({
      id: visitSessions.id,
      checkInAt: visitSessions.checkInAt,
      checkOutAt: visitSessions.checkOutAt,
      durationMinutes: visitSessions.durationMinutes,
      status: visitSessions.status,
      billingStatus: visitSessions.billingStatus,
      closedReason: visitSessions.closedReason,
      reversedAt: visitSessions.reversedAt,
    })
    .from(visitSessions)
    .where(and(eq(visitSessions.memberId, memberId), isNotNull(visitSessions.checkInAt)))
    .orderBy(desc(visitSessions.checkInAt))
    .limit(limit);
}
