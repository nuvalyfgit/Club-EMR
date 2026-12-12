// The gap-fix flows against a real Postgres: forgotten check-outs, free-trial
// limits, dues at check-in, refunds and write-offs, payment reversal,
// collecting dues, package cancel / hold / extend, visit reversal and the
// renewal grace days for leftover visits.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withClinic, withProvisioner, type Tx } from "@/lib/db";
import { invoices, subscriptions, visitCredits, visitSessions, payments } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { loadRules, clubToday, getClub } from "@/features/clubs/club.service";
import { createMember } from "@/features/members/members.service";
import { cancelPackage, cancellationQuote, collectDues, listPlans, refundPayment, reversePayment, sellPackage } from "@/features/billing/billing.service";
import { endFreeze, extendPackage, freezePackage } from "@/features/billing/subscriptions.service";
import { checkIn, checkOut, memberDues, reverseVisit } from "@/features/attendance/attendance.service";
import { addDaysToDateString } from "@/lib/time";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const STAFF = randomUUID();
const OTHER_STAFF = randomUUID();
const staff = { type: "staff", id: STAFF } as const;
const member = { type: "member", id: null } as const;
const owner = ownerSql();
let clubId: string;

const inClub = <T,>(fn: (tx: Tx) => Promise<T>) => withClinic({ clinicId: clubId, userId: STAFF }, fn);

let mobileSeq = 0;
const mobile = () => `9197${String(Date.now() % 1_000_000).padStart(6, "0")}${String(mobileSeq++ % 100).padStart(2, "0")}`;

/** Club, rules, today, the 6-day plan and a fresh member. */
async function setup(tx: Tx, name: string) {
  const club = await getClub(tx, clubId);
  const rules = await loadRules(tx, clubId);
  const today = clubToday(club);
  const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
  const m = await createMember(tx, club, { fullName: name, mobile: mobile(), age: 30, weightKg: 70, sex: "male", source: "reception", createdBy: STAFF }, rules, today);
  return { club, rules, today, plan, m };
}

beforeAll(async () => {
  const code = `gaps-${Date.now().toString(36)}`.slice(0, 30);
  const org = await withProvisioner((tx) =>
    onboardOrganization(tx, { name: "Org gaps", code, planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}.test` }, clubs: [{ name: "Club gaps", code: `${code}-c1` }] }, OPERATOR, META),
  );
  clubId = org.clubs[0].id;
});

afterAll(async () => {
  await owner.end();
});

describe("visits", () => {
  it("closes a visit left open from an earlier day at that day's closing time, then checks in", async () => {
    const first = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Forgot Checkout");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const { visit } = await checkIn(tx, { memberId: m.id, source: "member", actor: member, today, rules, timeZone: club.timezone });
      return { m, visit, today, closing: rules["checkin.closingTime"] };
    });
    const yesterday = addDaysToDateString(first.today, -1);
    const checkInAt = new Date(`${yesterday}T10:00:00+05:30`);
    await owner`update app.visit_sessions set check_in_at = ${checkInAt} where id = ${first.visit.id}`;

    const r = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const again = await checkIn(tx, { memberId: first.m.id, source: "member", actor: member, today: first.today, rules, timeZone: club.timezone });
      const [old] = await tx.select().from(visitSessions).where(eq(visitSessions.id, first.visit.id));
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, first.m.id));
      return { again, old, sub };
    });
    expect(r.again.replayed).toBe(false);
    expect(r.again.closedStale?.id).toBe(first.visit.id);
    expect(r.old).toMatchObject({ status: "closed", closedReason: "auto" });
    const expectedClose = first.closing > "10:00" ? new Date(`${yesterday}T${first.closing}:00+05:30`) : new Date(`${yesterday}T23:59:00+05:30`);
    expect(r.old.checkOutAt?.toISOString()).toBe(expectedClose.toISOString());
    expect(r.sub).toMatchObject({ visitsConsumed: 1, visitsReserved: 1 });
  });

  it("limits free trial visits per member by the club's rule", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules: clubRules, today, m } = await setup(tx, "Trial Twice");
      const rules = { ...clubRules, "checkin.oncePerDay": false }; // two visits in one test day
      const opts = { memberId: m.id, source: "reception" as const, actor: staff, today, timeZone: club.timezone, billingOverride: "free_trial" as const };
      const first = await checkIn(tx, { ...opts, rules: { ...rules, "checkin.freeTrials": 1 } });
      await checkOut(tx, { memberId: m.id, source: "reception", actor: staff });
      const second = await checkIn(tx, { ...opts, rules: { ...rules, "checkin.freeTrials": 1 } }).then(() => "allowed", (e: Error) => e.message);
      const none = await checkIn(tx, { ...opts, rules: { ...rules, "checkin.freeTrials": 0 } }).then(() => "allowed", (e: Error) => e.message);
      return { first, second, none };
    });
    expect(r.first.visit.billingStatus).toBe("free_trial");
    expect(r.second).toMatch(/already had 1 free trial visit/);
    expect(r.none).toMatch(/does not give free trial/);
  });

  it("warns reception and, when the club blocks, stops a member with an overdue balance", async () => {
    const first = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Owes Money");
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, dueOn: today, discount: "0", payment: { amount: "100", method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      return { m, sale, today };
    });
    await owner`update app.invoices set due_on = ${addDaysToDateString(first.today, -1)} where id = ${first.sale.invoiceId}`;
    const r = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const opts = { memberId: first.m.id, actor: member, today: first.today, timeZone: club.timezone };
      const blocked = await checkIn(tx, { ...opts, source: "member", rules: { ...rules, "checkin.dues": "block" } }).then(() => "allowed", (e: Error) => e.message);
      const desk = await checkIn(tx, { ...opts, source: "reception", actor: staff, rules: { ...rules, "checkin.dues": "block" } });
      const dues = await memberDues(tx, first.m.id, first.today);
      return { blocked, desk, dues };
    });
    expect(r.blocked).toMatch(/balance past its due date/);
    expect(Number(r.desk.overdue)).toBeGreaterThan(0);
    expect(r.dues.overdue).toBe(r.desk.overdue);
  });

  it("reverses a closed package visit once, giving the visit back", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Wrong Member");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      await checkIn(tx, { memberId: m.id, source: "reception", actor: staff, today, rules, timeZone: club.timezone });
      const out = await checkOut(tx, { memberId: m.id, source: "reception", actor: staff });
      const reversed = await reverseVisit(tx, { visitId: out.visit.id, actor: staff, reason: "Checked in the wrong member" });
      const twice = await reverseVisit(tx, { visitId: out.visit.id, actor: staff, reason: "again" }).then(() => "allowed", (e: Error) => e.message);
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      const ledger = await tx.select().from(visitCredits).where(eq(visitCredits.memberId, m.id));
      return { reversed, twice, sub, ledger };
    });
    expect(r.reversed).toMatchObject({ billingStatus: "waived", reverseReason: "Checked in the wrong member" });
    expect(r.reversed.reversedAt).not.toBeNull();
    expect(r.twice).toMatch(/already undone/);
    expect(r.sub).toMatchObject({ visitsConsumed: 0, visitsReserved: 0 });
    expect(r.ledger.map((l) => l.kind)).toContain("reverse");
  });

  it("closes a forgotten visit without a length", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Left Quietly");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      await checkIn(tx, { memberId: m.id, source: "reception", actor: staff, today, rules, timeZone: club.timezone });
      return checkOut(tx, { memberId: m.id, source: "reception", actor: staff, mode: "forgotten", club: { today, timeZone: club.timezone, closingTime: rules["checkin.closingTime"] } });
    });
    expect(r.visit).toMatchObject({ status: "closed", closedReason: "forgotten", durationMinutes: null });
  });
});

describe("money", () => {
  it("a refund with write-off is not a due; a correction without it is", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Refunded");
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      await refundPayment(tx, { invoiceId: sale.invoiceId, amount: "100", method: "cash", reason: "Goodwill", actor: staff, writeOff: true });
      const afterWriteOff = await memberDues(tx, m.id, today);
      await refundPayment(tx, { invoiceId: sale.invoiceId, amount: "50", method: "cash", reason: "Entered twice", actor: staff, writeOff: false });
      const afterCorrection = await memberDues(tx, m.id, today);
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, sale.invoiceId));
      const tooMuch = await refundPayment(tx, { invoiceId: sale.invoiceId, amount: invoice.total, method: "cash", reason: "x", actor: staff, writeOff: true }).then(() => "allowed", (e: Error) => e.message);
      return { plan, afterWriteOff, afterCorrection, invoice, tooMuch };
    });
    expect(r.afterWriteOff.total).toBe("0.00");
    expect(r.afterCorrection.total).toBe("50.00");
    expect(r.invoice).toMatchObject({ amountPaid: (Number(r.plan.price) - 150).toFixed(2), writtenOff: "100.00" });
    expect(r.tooMuch).toMatch(/more than was paid/);
  });

  it("reverses a payment once, only by the staff who took it unless allowed", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Wrong Amount");
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const [payment] = await tx.select().from(payments).where(eq(payments.invoiceId, sale.invoiceId));
      const dayStart = new Date(Date.now() - 3600_000);
      const notMine = await reversePayment(tx, { paymentId: payment.id, reason: "x", actor: { type: "staff", id: OTHER_STAFF }, dayStart, anyone: false }).then(() => "allowed", (e: Error) => e.message);
      await reversePayment(tx, { paymentId: payment.id, reason: "Should have been UPI", actor: staff, dayStart, anyone: false });
      const twice = await reversePayment(tx, { paymentId: payment.id, reason: "x", actor: staff, dayStart, anyone: true }).then(() => "allowed", (e: Error) => e.message);
      const dues = await memberDues(tx, m.id, today);
      return { plan, notMine, twice, dues };
    });
    expect(r.notMine).toMatch(/only reverse a payment you recorded/);
    expect(r.twice).toMatch(/already reversed/);
    expect(r.dues.total).toBe(Number(r.plan.price).toFixed(2));
  });

  it("collects one payment across a member's dues, oldest first", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Two Dues");
      const older = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, dueOn: addDaysToDateString(today, 2), discount: "0", actor: staff, rules, today, canDiscountAbove: false });
      const newer = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, dueOn: addDaysToDateString(today, 9), discount: "0", actor: staff, rules, today, canDiscountAbove: false });
      const price = Number(plan.price);
      const tooMuch = await collectDues(tx, { memberId: m.id, payment: { amount: String(price * 3), method: "cash" }, actor: staff, rules, today }).then(() => "allowed", (e: Error) => e.message);
      const result = await collectDues(tx, { memberId: m.id, payment: { amount: String(price + 100), method: "upi", reference: "UPI-123" }, actor: staff, rules, today });
      const [a] = await tx.select().from(invoices).where(eq(invoices.id, older.invoiceId));
      const [b] = await tx.select().from(invoices).where(eq(invoices.id, newer.invoiceId));
      return { price, tooMuch, result, a, b };
    });
    expect(r.tooMuch).toMatch(/owes .* in all/);
    expect(r.result.paid).toHaveLength(2);
    expect(r.a.amountPaid).toBe(r.price.toFixed(2));
    expect(r.b.amountPaid).toBe("100.00");
    expect(r.result.remaining).toBe((r.price - 100).toFixed(2));
  });

  it("cancels a package: refund, the unpaid rest written off, no due left", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Leaving Club");
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, dueOn: addDaysToDateString(today, 5), discount: "0", payment: { amount: "500", method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      const quote = await cancellationQuote(tx, sub.id);
      const tooMuch = await cancelPackage(tx, { subscriptionId: sub.id, reason: "x", refund: { amount: "900", method: "cash" }, actor: staff }).then(() => "allowed", (e: Error) => e.message);
      const done = await cancelPackage(tx, { subscriptionId: sub.id, reason: "Moving city", refund: { amount: "200", method: "cash" }, actor: staff });
      const [after] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub.id));
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, sale.invoiceId));
      const dues = await memberDues(tx, m.id, today);
      return { plan, quote, tooMuch, done, after, invoice, dues };
    });
    const price = Number(r.plan.price);
    expect(r.quote).toMatchObject({ paid: "500.00", owed: (price - 500).toFixed(2) });
    expect(r.tooMuch).toMatch(/At most 500.00 was paid/);
    expect(r.done).toMatchObject({ refunded: "200.00", writtenOff: (price - 500).toFixed(2) });
    expect(r.after).toMatchObject({ status: "cancelled", visitsAllocated: 0 });
    expect(r.invoice).toMatchObject({ amountPaid: "300.00", writtenOff: (price - 300).toFixed(2) });
    expect(r.dues.total).toBe("0.00");
  });
});

describe("package changes", () => {
  it("puts a package on hold, ends the hold, and extends it", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Travelling");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      const past = await freezePackage(tx, { subscriptionId: sub.id, from: addDaysToDateString(today, -1), until: today, today }).then(() => "allowed", (e: Error) => e.message);
      const hold = await freezePackage(tx, { subscriptionId: sub.id, from: today, until: addDaysToDateString(today, 4), today });
      const blocked = await checkIn(tx, { memberId: m.id, source: "member", actor: member, today, rules, timeZone: club.timezone }).then(() => "allowed", (e: Error) => e.message);
      const ended = await endFreeze(tx, { subscriptionId: sub.id, today });
      const extended = await extendPackage(tx, { subscriptionId: sub.id, days: 3, today });
      const [after] = await tx.select().from(subscriptions).where(eq(subscriptions.id, sub.id));
      return { sub, past, hold, blocked, ended, extended, after };
    });
    const end = r.sub.endsOn!;
    expect(r.past).toMatch(/cannot start in the past/);
    expect(r.hold).toMatchObject({ before: end, after: addDaysToDateString(end, 5), days: 5 });
    expect(r.blocked).toMatch(/on hold until/);
    expect(r.ended).toMatchObject({ after: end }); // the hold had not started yet: dropped
    expect(r.extended.after).toBe(addDaysToDateString(end, 3));
    expect(r.after).toMatchObject({ pausedFrom: null, pausedUntil: null, endsOn: addDaysToDateString(end, 3) });
  });

  it("carries leftover visits into a renewal made within the grace days, once", async () => {
    const first = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Renewed Late");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      return { m, sub, today, plan };
    });
    // The package ended two days ago with all its visits unused.
    await owner`update app.subscriptions set starts_on = ${addDaysToDateString(first.today, -12)}, ends_on = ${addDaysToDateString(first.today, -2)} where id = ${first.sub.id}`;
    const r = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = { ...(await loadRules(tx, clubId)), "packages.carryOver": "carry", "packages.graceDays": 3 };
      await sellPackage(tx, { club, memberId: first.m.id, planId: first.plan.id, discount: "0", payment: { amount: first.plan.price, method: "cash" }, actor: staff, rules, today: first.today, canDiscountAbove: false });
      const subs = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, first.m.id)).orderBy(subscriptions.createdAt);
      const oldLedger = await tx.select().from(visitCredits).where(eq(visitCredits.subscriptionId, first.sub.id));
      return { subs, oldLedger };
    });
    const [old, renewal] = r.subs;
    const visits = first.sub.visitsAllocated;
    expect(old).toMatchObject({ status: "expired", visitsAllocated: 0 }); // nothing left to carry a second time
    expect(renewal).toMatchObject({ status: "active", carriedOver: visits, visitsAllocated: visits * 2 });
    const sum = (kind: string) => r.oldLedger.filter((l) => l.kind === kind).reduce((n, l) => n + l.visits, 0);
    expect(sum("expire") + sum("adjust") + sum("carry_over")).toBe(-visits);
  });
});
