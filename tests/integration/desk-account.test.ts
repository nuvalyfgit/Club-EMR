// The manager's second list against a real Postgres:
//   - editing your own profile needs your password; a new email is confirmed again;
//   - "ending soon" is one definition: the dashboard, Renewals and the Members
//     filter list the same members, and a package past its end is "ended";
//   - "How did you hear about us?" is asked at registration and kept on the member.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { withClinic, withProvisioner, type Tx } from "@/lib/db";
import { members, users } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { loadRules, clubToday, getClub } from "@/features/clubs/club.service";
import { createMember, listMembers } from "@/features/members/members.service";
import { approveRequest, currentNotice, submitRegistration } from "@/features/members/registration.service";
import { listPlans, sellPackage } from "@/features/billing/billing.service";
import { countEndingSoon, renewalAlerts } from "@/features/club/dashboard.service";
import { lapsedMembers } from "@/features/club/renewals.service";
import { createStaff } from "@/features/staff/staff.service";
import { checkOwnPassword, updateOwnStaffProfile } from "@/features/auth/account.service";
import { addDaysToDateString } from "@/lib/time";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const STAFF = randomUUID();
const staff = { type: "staff", id: STAFF } as const;
const owner = ownerSql();
let clubId: string;

const inClub = <T,>(fn: (tx: Tx) => Promise<T>) => withClinic({ clinicId: clubId, userId: STAFF }, fn);
const refusal = (p: Promise<unknown>) => p.then(() => "allowed", (e: Error) => e.message);

let mobileSeq = 0;
const mobile = () => `9194${String(Date.now() % 1_000_000).padStart(6, "0")}${String(mobileSeq++ % 100).padStart(2, "0")}`;

beforeAll(async () => {
  const code = `desk-${Date.now().toString(36)}`.slice(0, 30);
  const org = await withProvisioner((tx) =>
    onboardOrganization(tx, { name: "Org desk", code, planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}.test` }, clubs: [{ name: "Club desk", code: `${code}-c1` }] }, OPERATOR, META),
  );
  clubId = org.clubs[0].id;
});

afterAll(async () => {
  await owner.end();
});

describe("my account", () => {
  it("edits name, mobile and email only with the current password; a new email is confirmed again", async () => {
    const r = await inClub(async (tx) => {
      const email = `rita.${Date.now()}@desk.test`;
      const { id, oneTimePassword } = await createStaff(tx, clubId, { firstName: "Rita", lastName: "Desk", email, roleKeys: ["reception"] }, STAFF);
      await tx.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, id));
      const [before] = await tx.select().from(users).where(eq(users.id, id));
      const wrongCheck = await refusal(checkOwnPassword(tx, id, "not-my-password"));
      const rightCheck = await refusal(checkOwnPassword(tx, id, oneTimePassword));
      const wrongSave = await refusal(updateOwnStaffProfile(tx, { userId: id, currentPassword: "nope", firstName: "X", lastName: "Y", phone: null, email }));
      const nameOnly = await updateOwnStaffProfile(tx, { userId: id, currentPassword: oneTimePassword, firstName: "Rita", lastName: "Sharma", phone: "+91 98450 11111", email });
      const [afterName] = await tx.select().from(users).where(eq(users.id, id));
      const newEmail = await updateOwnStaffProfile(tx, { userId: id, currentPassword: oneTimePassword, firstName: "Rita", lastName: "Sharma", phone: "+91 98450 11111", email: `RITA.new.${Date.now()}@desk.test` });
      const [afterEmail] = await tx.select().from(users).where(eq(users.id, id));
      const unchanged = await updateOwnStaffProfile(tx, { userId: id, currentPassword: oneTimePassword, firstName: "Rita", lastName: "Sharma", phone: "+91 98450 11111", email: afterEmail.email });
      return { before, wrongCheck, rightCheck, wrongSave, nameOnly, afterName, newEmail, afterEmail, unchanged };
    });
    expect(r.wrongCheck).toBe("That password is not right.");
    expect(r.rightCheck).toBe("allowed");
    expect(r.wrongSave).toBe("That password is not right.");
    expect(r.nameOnly).toMatchObject({ changed: ["lastName", "phone"], emailChanged: false, sessionVersion: r.before.sessionVersion });
    expect(r.afterName).toMatchObject({ lastName: "Sharma", phone: "+91 98450 11111" });
    expect(r.afterName.emailVerifiedAt).not.toBeNull(); // the same email stays confirmed
    expect(r.newEmail).toMatchObject({ changed: ["email"], emailChanged: true, sessionVersion: r.before.sessionVersion + 1 });
    expect(r.afterEmail.email).toMatch(/^rita\.new\./); // stored in lower case
    expect(r.afterEmail.emailVerifiedAt).toBeNull(); // confirmed again with a code
    expect(r.unchanged.changed).toEqual([]);
  });
});

describe("ending soon (one definition)", () => {
  it("lists the same members on the dashboard, Renewals and the Members filter; an ended package is 'ended, not renewed'", async () => {
    const t = `E${randomUUID().slice(0, 6)}`;
    const made = await inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const today = clubToday(club);
      const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
      const add = (name: string) => createMember(tx, club, { fullName: `${t} ${name}`, mobile: mobile(), age: 30, weightKg: 70, sex: "male", source: "reception", createdBy: STAFF }, rules, today);
      const sell = (memberId: string, startsOn?: string) => sellPackage(tx, { club, memberId, planId: plan.id, startsOn, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const ending = await add("Ends Soon");
      await sell(ending.id, addDaysToDateString(today, -(plan.validityDays - 3))); // ends in 2 days
      const low = await add("Few Visits");
      await sell(low.id);
      const ended = await add("Ended");
      await sell(ended.id);
      const renewed = await add("Renewed");
      await sell(renewed.id, addDaysToDateString(today, -(plan.validityDays - 3)));
      await sell(renewed.id, addDaysToDateString(today, 3)); // the next package already bought
      const fine = await add("Plenty Left");
      await sell(fine.id);
      return { today, plan, ending, low, ended, renewed, fine };
    });
    const total = made.plan.paidVisits + made.plan.freeVisits;
    await owner`update app.subscriptions set visits_consumed = ${total - 1} where member_id = ${made.low.id}`;
    await owner`update app.subscriptions set starts_on = ${addDaysToDateString(made.today, -10)}, ends_on = ${addDaysToDateString(made.today, -1)} where member_id = ${made.ended.id}`;

    const r = await inClub(async (tx) => {
      const rules = { ...(await loadRules(tx, clubId)), "alerts.expiryDays": 7, "alerts.lowVisits": 1 };
      const mine = (ids: string[]) => ids.filter((id) => [made.ending.id, made.low.id, made.ended.id, made.renewed.id, made.fine.id].includes(id)).sort();
      const dashboard = mine((await renewalAlerts(tx, made.today, rules, 500)).map((a) => a.memberId));
      const filter = mine((await listMembers(tx, { q: t, todayDate: made.today, filter: { package: "ending" }, alerts: rules, limit: 50 })).rows.map((m) => m.id));
      const lapsed = mine((await lapsedMembers(tx, made.today, 60, 200)).map((l) => l.memberId));
      const alerts = await renewalAlerts(tx, made.today, rules, 500);
      return { dashboard, filter, lapsed, count: await countEndingSoon(tx, made.today, rules), reasons: Object.fromEntries(alerts.map((a) => [a.memberId, a.reason])) };
    });
    const expected = [made.ending.id, made.low.id].sort();
    expect(r.dashboard).toEqual(expected);
    expect(r.filter).toEqual(expected);
    expect(r.count).toBeGreaterThanOrEqual(2);
    expect(r.reasons[made.ending.id]).toBe("expiring");
    expect(r.reasons[made.low.id]).toBe("low_visits");
    expect(r.lapsed).toEqual([made.ended.id]);
  });
});

describe("how did you hear about us", () => {
  async function register(name: string, input: { heardFrom?: string | null; referredBy?: string }) {
    return inClub(async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = { ...(await loadRules(tx, clubId)), "registration.approval": "reception" as const, "registration.askReferredBy": true };
      const today = clubToday(club);
      const notice = await currentNotice(tx, club.id, rules);
      const { request } = await submitRegistration(tx, club, { fullName: name, mobile: mobile(), age: 31, weightKg: 64, consent: true, noticeVersion: notice.version, ...input }, rules, today);
      const { member } = await approveRequest(tx, club, request.id, staff, rules, today, {}, "none");
      const [saved] = await tx.select({ heardFrom: members.heardFrom, referredBy: members.referredBy }).from(members).where(eq(members.id, member.id));
      return { request, saved };
    });
  }

  it("keeps the answer and the referrer on the request and the member", async () => {
    const r = await register("Told By Asha", { heardFrom: "friend", referredBy: "Asha Rao" });
    expect(r.request).toMatchObject({ heardFrom: "friend", referredBy: "Asha Rao" });
    expect(r.saved).toEqual({ heardFrom: "friend", referredBy: "Asha Rao" });
  });

  it("refuses a form that left it blank when the club asks, and accepts one that did not ask", async () => {
    const blank = await refusal(register("Left Blank", { heardFrom: null }));
    const wrong = await refusal(register("Made Up", { heardFrom: "billboard" }));
    const notAsked = await register("Old Form", {});
    expect(blank).toMatch(/how you heard about us/);
    expect(wrong).toMatch(/how you heard about us/);
    expect(notAsked.saved.heardFrom).toBeNull();
  });
});
