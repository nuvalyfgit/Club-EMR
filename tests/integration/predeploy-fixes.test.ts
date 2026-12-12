// The pre-deployment fixes against a real Postgres:
//   1. one visit a day (reception and the member's phone), undone and reversed
//      visits not counted, and the club setting that turns it off;
//   2. approving a new member with reception's choice for today's visit;
//   3. a package is active when sold, whatever is paid, and a package left
//      waiting for payment by the old setting is started;
//   4. selling a package moves today's "to bill" visit onto it, so the member
//      leaves "Visits to bill".
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withClinic, withProvisioner, type Tx } from "@/lib/db";
import { subscriptions, visitSessions } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { loadRules, clubToday, getClub } from "@/features/clubs/club.service";
import { createMember, listMembers } from "@/features/members/members.service";
import { dayRange } from "@/features/club/day-range";
import { approveRequest, currentNotice, submitRegistration } from "@/features/members/registration.service";
import { listPlans, recordPayment, sellPackage, unbilledVisits } from "@/features/billing/billing.service";
import { cancelVisit, checkIn, checkOut, completedVisitToday, reverseVisit, VisitDoneError } from "@/features/attendance/attendance.service";
import { visitsRemaining } from "@/features/attendance/visit-rules";
import { packageStatus } from "@/features/attendance/visit-labels";
import { clubHousekeeping } from "@/features/jobs/housekeeping";
import { addDaysToDateString } from "@/lib/time";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const STAFF = randomUUID();
const staff = { type: "staff", id: STAFF } as const;
const member = { type: "member", id: null } as const;
const owner = ownerSql();
let clubId: string;

const inClub = <T,>(fn: (tx: Tx) => Promise<T>) => withClinic({ clinicId: clubId, userId: STAFF }, fn);

let mobileSeq = 0;
const mobile = () => `9195${String(Date.now() % 1_000_000).padStart(6, "0")}${String(mobileSeq++ % 100).padStart(2, "0")}`;

/** Club, rules, today, the 6-day plan and a fresh member. */
async function setup(tx: Tx, name: string) {
  const club = await getClub(tx, clubId);
  const rules = await loadRules(tx, clubId);
  const today = clubToday(club);
  const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
  const m = await createMember(tx, club, { fullName: name, mobile: mobile(), age: 30, weightKg: 70, sex: "female", source: "reception", createdBy: STAFF }, rules, today);
  return { club, rules, today, plan, m };
}

const subOf = async (tx: Tx, memberId: string) => (await tx.select().from(subscriptions).where(eq(subscriptions.memberId, memberId)))[0];
const visitOf = async (tx: Tx, visitId: string) => (await tx.select().from(visitSessions).where(eq(visitSessions.id, visitId)))[0];
const refused = (p: Promise<unknown>) => p.then(() => "allowed", (e: Error) => (e instanceof VisitDoneError ? `done: ${e.message}` : e.message));

beforeAll(async () => {
  const code = `fixes-${Date.now().toString(36)}`.slice(0, 30);
  const org = await withProvisioner((tx) =>
    onboardOrganization(tx, { name: "Org fixes", code, planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}.test` }, clubs: [{ name: "Club fixes", code: `${code}-c1` }] }, OPERATOR, META),
  );
  clubId = org.clubs[0].id;
});

afterAll(async () => {
  await owner.end();
});

describe("one visit a day (fix 1)", () => {
  it("is on by default and refuses a second check-in after check-out, on the phone and at reception", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Came Twice");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const opts = { memberId: m.id, today, rules, timeZone: club.timezone };
      const row = async () => (await listMembers(tx, { q: m.memberCode, today: dayRange(today, today, club.timezone), todayDate: today })).rows[0];
      const listedNew = await row();
      await checkIn(tx, { ...opts, source: "member", actor: member });
      const doneBefore = await completedVisitToday(tx, m.id, today, club.timezone);
      const listedInside = await row();
      await checkOut(tx, { memberId: m.id, source: "member", actor: member });
      const done = await completedVisitToday(tx, m.id, today, club.timezone);
      const listedDone = await row();
      const phone = await refused(checkIn(tx, { ...opts, source: "member", actor: member }));
      const desk = await refused(checkIn(tx, { ...opts, source: "reception", actor: staff }));
      const trial = await refused(checkIn(tx, { ...opts, source: "reception", actor: staff, billingOverride: "to_bill" }));
      const sub = await subOf(tx, m.id);
      return { rules, doneBefore, done, phone, desk, trial, sub, listedNew, listedInside, listedDone };
    });
    expect(r.rules["checkin.oncePerDay"]).toBe(true);
    expect(r.doneBefore).toBeNull(); // still inside: not complete yet
    expect(r.done).not.toBeNull();
    expect(r.phone).toBe("done: Today's visit has been completed. Your next check-in will be available tomorrow.");
    expect(r.desk).toMatch(/^done: This member's visit today is already complete/);
    expect(r.trial).toMatch(/^done: /); // a billed single visit is refused too
    expect(r.sub).toMatchObject({ visitsConsumed: 1, visitsReserved: 0 }); // nothing held by the refused tries
    // The Members list (reception's buttons): inside, then done for today.
    expect(r.listedNew).toMatchObject({ inside: false, doneToday: false, visitsTotal: 0, lastVisitAt: null });
    expect(r.listedInside).toMatchObject({ inside: true, doneToday: false, visitsToday: 1 });
    expect(r.listedDone).toMatchObject({ inside: false, doneToday: true, visitsTotal: 1 });
    expect(r.listedDone.lastVisitAt).toBeInstanceOf(Date);
  });

  it("does not count an undone check-in or a reversed visit", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Wrong Tap");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const opts = { memberId: m.id, source: "reception" as const, actor: staff, today, rules, timeZone: club.timezone };
      const first = await checkIn(tx, opts);
      await cancelVisit(tx, { visitId: first.visit.id, actor: staff, reason: "Wrong member", undoMinutes: 10, canOverride: false });
      const second = await checkIn(tx, opts);
      const out = await checkOut(tx, { memberId: m.id, source: "reception", actor: staff });
      await reverseVisit(tx, { visitId: out.visit.id, actor: staff, reason: "Checked in the wrong member" });
      const third = await checkIn(tx, opts);
      return { second, third };
    });
    expect(r.second.replayed).toBe(false);
    expect(r.third.replayed).toBe(false);
    expect(r.third.visit.status).toBe("open");
  });

  it("lets a member come again the same day when the club turns it off", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules: clubRules, today, plan, m } = await setup(tx, "Comes Twice");
      const rules = { ...clubRules, "checkin.oncePerDay": false };
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const opts = { memberId: m.id, source: "member" as const, actor: member, today, rules, timeZone: club.timezone };
      await checkIn(tx, opts);
      await checkOut(tx, { memberId: m.id, source: "member", actor: member });
      const again = await checkIn(tx, opts);
      return { again, sub: await subOf(tx, m.id) };
    });
    expect(r.again.replayed).toBe(false);
    expect(r.sub).toMatchObject({ visitsConsumed: 1, visitsReserved: 1 });
  });
});

describe("selling a package covers today's visit (fix 4)", () => {
  it("moves an open 'to bill' visit onto the package sold during it", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, "Buys Inside");
      const { visit } = await checkIn(tx, { memberId: m.id, source: "reception", actor: staff, today, rules, timeZone: club.timezone, billingOverride: "to_bill" });
      const listedBefore = (await unbilledVisits(tx, { memberId: m.id })).length;
      // Part paid: the package is active anyway (fix 3).
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: "500", method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const covered = await visitOf(tx, visit.id);
      const held = await subOf(tx, m.id);
      const listedAfter = (await unbilledVisits(tx, { memberId: m.id })).length;
      await checkOut(tx, { memberId: m.id, source: "reception", actor: staff });
      return { plan, sale, covered, held, used: await subOf(tx, m.id), listedBefore, listedAfter, today };
    });
    const total = r.plan.paidVisits + r.plan.freeVisits;
    expect(r.listedBefore).toBe(1);
    expect(r.sale).toMatchObject({ activated: true, coveredVisits: 1 });
    expect(r.covered).toMatchObject({ billingStatus: "covered", subscriptionId: r.held.id, status: "open" });
    expect(r.held).toMatchObject({ status: "active", visitsReserved: 1, visitsConsumed: 0 });
    expect(r.listedAfter).toBe(0);
    expect(r.used).toMatchObject({ visitsReserved: 0, visitsConsumed: 1 });
    expect(visitsRemaining(r.used)).toBe(total - 1);
    expect(packageStatus(r.used, r.today).label).toBe("Active");
  });

  it("moves today's closed 'to bill' visit too, but not one from an earlier day", async () => {
    // Yesterday's single visit (left open, so today's check-in closes it), then today's.
    const first = await inClub(async (tx) => {
      const { club, rules, today, m } = await setup(tx, "Bought After");
      const older = (await checkIn(tx, { memberId: m.id, source: "reception", actor: staff, today, rules, timeZone: club.timezone, billingOverride: "to_bill" })).visit;
      return { m, older, today };
    });
    await owner`update app.visit_sessions set check_in_at = ${new Date(`${addDaysToDateString(first.today, -1)}T10:00:00+05:30`)} where id = ${first.older.id}`;

    const r = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
      const opened = await checkIn(tx, { memberId: first.m.id, source: "reception", actor: staff, today: first.today, rules, timeZone: club.timezone, billingOverride: "to_bill" });
      expect(opened.closedStale?.id).toBe(first.older.id);
      await checkOut(tx, { memberId: first.m.id, source: "reception", actor: staff });
      const todaysId = opened.visit.id;
      const sale = await sellPackage(tx, { club, memberId: first.m.id, planId: plan.id, discount: "0", actor: staff, rules, today: first.today, canDiscountAbove: false });
      return { sale, older: await visitOf(tx, first.older.id), todays: await visitOf(tx, todaysId), sub: await subOf(tx, first.m.id), listed: await unbilledVisits(tx, { memberId: first.m.id }) };
    });
    expect(r.sale.coveredVisits).toBe(1);
    expect(r.todays).toMatchObject({ billingStatus: "covered", subscriptionId: r.sub.id, status: "closed" });
    expect(r.sub).toMatchObject({ status: "active", visitsConsumed: 1, visitsReserved: 0 });
    expect(r.older.billingStatus).toBe("to_bill"); // yesterday's single visit is still billed as one
    expect(r.listed.map((v) => v.id)).toEqual([first.older.id]);
  });
});

describe("packages start when sold (fix 3)", () => {
  /** A sold package put back to the old "waiting for payment" state. */
  async function waitingPackage(name: string, pay: boolean) {
    const made = await inClub(async (tx) => {
      const { club, rules, today, plan, m } = await setup(tx, name);
      const sale = await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: pay ? { amount: "100", method: "cash" } : undefined, actor: staff, rules, today, canDiscountAbove: false });
      return { m, sale, today, plan };
    });
    await owner`update app.subscriptions set status = 'pending_payment', starts_on = null, ends_on = null, activated_at = null where member_id = ${made.m.id}`;
    return made;
  }

  it("starts a waiting package when the member checks in", async () => {
    const w = await waitingPackage("Waited At Door", false);
    const r = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const before = await subOf(tx, w.m.id);
      const label = packageStatus(before, w.today).label;
      const { visit } = await checkIn(tx, { memberId: w.m.id, source: "member", actor: member, today: w.today, rules: await loadRules(tx, clubId), timeZone: club.timezone });
      return { label, visit, sub: await subOf(tx, w.m.id) };
    });
    expect(r.label).toBe("Waiting for payment");
    expect(r.visit.billingStatus).toBe("covered");
    expect(r.sub).toMatchObject({ status: "active", startsOn: w.today, visitsReserved: 1 });
    expect(r.sub.activatedAt).not.toBeNull();
  });

  it("starts a waiting package when a payment is taken, and in the nightly housekeeping", async () => {
    const paid = await waitingPackage("Paid Later", true);
    const nightly = await waitingPackage("Left Waiting", false);
    const r = await inClub(async (tx) => {
      const rules = await loadRules(tx, clubId);
      const payment = await recordPayment(tx, { invoiceId: paid.sale.invoiceId, payment: { amount: "100", method: "cash" }, actor: staff, rules, today: paid.today });
      const job = await clubHousekeeping(tx, clubId, new Date());
      return { payment, job, paid: await subOf(tx, paid.m.id), nightly: await subOf(tx, nightly.m.id) };
    });
    expect(r.payment).toMatchObject({ activated: true });
    expect(r.paid).toMatchObject({ status: "active", startsOn: paid.today });
    expect(r.nightly).toMatchObject({ status: "active", startsOn: nightly.today });
  });
});

describe("approving a new member (fix 2)", () => {
  async function approveWith(name: string, firstVisit: "to_bill" | "free_trial" | "none" | undefined, rule: "to_bill" | "free_trial" | "package_required") {
    return inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = { ...(await loadRules(tx, clubId)), "registration.approval": "reception" as const, "checkin.firstVisit": rule, "checkin.freeTrials": 1 };
      const today = clubToday(club);
      const notice = await currentNotice(tx, club.id, rules);
      const { request } = await submitRegistration(tx, club, { fullName: name, mobile: mobile(), age: 29, weightKg: 66, consent: true, noticeVersion: notice.version }, rules, today);
      const approved = await approveRequest(tx, club, request.id, staff, rules, today, {}, firstVisit);
      const visit = approved.visitId ? await visitOf(tx, approved.visitId) : null;
      return { ...approved, visit };
    });
  }

  it("checks in a paid single visit, a free trial or no visit, as reception chooses", async () => {
    const single = await approveWith("Pays Single", "to_bill", "package_required");
    const trial = await approveWith("Tries Free", "free_trial", "to_bill");
    const none = await approveWith("Not Here", "none", "free_trial");
    expect(single.visit).toMatchObject({ status: "open", billingStatus: "to_bill", memberId: single.member.id });
    expect(trial.visit).toMatchObject({ status: "open", billingStatus: "free_trial" });
    expect(none).toMatchObject({ visitOpened: false, visitId: null });
  });

  it("follows the club's first-visit rule when nobody chooses (automatic approval)", async () => {
    const byRule = await approveWith("Rule Trial", undefined, "free_trial");
    const needsPackage = await approveWith("Rule Package", undefined, "package_required");
    expect(byRule.visit?.billingStatus).toBe("free_trial");
    expect(needsPackage.visitOpened).toBe(false);
  });
});
