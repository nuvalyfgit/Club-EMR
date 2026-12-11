// The second round of gap fixes against a real Postgres: assessments (age,
// consent version, backdating, void, credit rule), the cross-club lookup,
// the new reports, renewal requests, follow-ups, member filters, mark as
// duplicate, erasing a member with corrected assessments, and approving a
// request with a corrected name.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { withClinic, withProvisioner, type Tx } from "@/lib/db";
import { assessmentCorrections, members, payments, reportShares, subscriptions } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { loadRules, clubToday, getClub } from "@/features/clubs/club.service";
import { createMember, getMember, listMembers, markDuplicate } from "@/features/members/members.service";
import { approveRequest, currentNotice, submitRegistration } from "@/features/members/registration.service";
import { anonymiseMember } from "@/features/members/privacy.service";
import { listPlans, reversePayment, sellPackage } from "@/features/billing/billing.service";
import { checkIn } from "@/features/attendance/attendance.service";
import { correctAssessment, createShare, memberAssessments, recordAssessment, voidAssessment } from "@/features/nutrition/nutrition.service";
import { keyNumbers, leakage, salesVsCollections, visitHeatmap } from "@/features/reports/reports.service";
import { renewalRequests } from "@/features/club/dashboard.service";
import { addFollowup, followupsDue } from "@/features/club/renewals.service";
import { recordAudit } from "@/lib/audit";
import { addDaysToDateString } from "@/lib/time";
import { clubHousekeeping } from "@/features/jobs/housekeeping";
import { logOutbox } from "@/lib/email/mailer";
import { auditEvents, registrationRequests, visitSessions } from "@/lib/db/schema";
import { clinicSettings } from "@/lib/db/schema";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { displayToken } from "@/lib/checkin-display";
import { displayState, resolveDisplay } from "@/features/club/checkin-display";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const STAFF = randomUUID();
const staff = { type: "staff", id: STAFF } as const;
const owner = ownerSql();
let orgId: string;
let clubId: string;
let otherClubId: string;

const inClub = <T,>(fn: (tx: Tx) => Promise<T>, id = clubId) => withClinic({ clinicId: id, userId: STAFF }, fn);

let mobileSeq = 0;
const mobile = () => `9196${String(Date.now() % 1_000_000).padStart(6, "0")}${String(mobileSeq++ % 100).padStart(2, "0")}`;
const tag = () => `T${randomUUID().slice(0, 8)}`;

async function context(tx: Tx, id = clubId) {
  const club = await getClub(tx, id);
  const rules = await loadRules(tx, id);
  const today = clubToday(club);
  const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
  return { club, rules, today, plan };
}

async function newMember(tx: Tx, name: string, extra: { age?: number | null; mobile?: string } = {}) {
  const { club, rules, today } = await context(tx);
  return createMember(tx, club, { fullName: name, mobile: extra.mobile ?? mobile(), age: extra.age === undefined ? 30 : extra.age, weightKg: 70, sex: "male", source: "reception", createdBy: STAFF }, rules, today);
}

const measure = (weightKg: number) => ({ heightCm: 170, weightKg });

beforeAll(async () => {
  const code = `gaps2-${Date.now().toString(36)}`.slice(0, 30);
  const org = await withProvisioner((tx) =>
    onboardOrganization(
      tx,
      { name: "Org gaps two", code, planId: null, timezone: "Asia/Kolkata", owner: { name: "Owner", email: `owner@${code}.test` }, clubs: [{ name: "Club one", code: `${code}-c1` }, { name: "Club two", code: `${code}-c2` }] },
      OPERATOR,
      META,
    ),
  );
  orgId = org.organizationId;
  clubId = org.clubs[0].id;
  otherClubId = org.clubs[1].id;
});

afterAll(async () => {
  await owner.end();
});

describe("assessments", () => {
  it("asks the age once, keeps newer values over a backdated one, applies the credit rule and asks consent again after the notice changes", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const m = await newMember(tx, "No Age", { age: null });
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const base = { clinicId: club.id, memberId: m.id, sex: "male" as const, actorId: STAFF, rules, today };
      const noAge = await recordAssessment(tx, { ...base, assessedOn: today, measurements: measure(80), consentNow: true }).then(() => "allowed", (e: Error) => e.message);
      const noConsent = await recordAssessment(tx, { ...base, assessedOn: today, measurements: measure(80), consentNow: false, ageYears: 41 }).then(() => "allowed", (e: Error) => e.message);
      const first = await recordAssessment(tx, { ...base, assessedOn: today, measurements: measure(80), consentNow: true, ageYears: 41 });
      const afterFirst = await getMember(tx, m.id);
      const [subAfterFirst] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      // Backdated: consent is already on record, and the member keeps today's weight.
      const backdated = await recordAssessment(tx, { ...base, assessedOn: addDaysToDateString(today, -10), measurements: measure(85), consentNow: false });
      const afterBackdated = await getMember(tx, m.id);
      // The one included assessment is used: refused only when the club requires a credit.
      const noCredit = await recordAssessment(tx, { ...base, rules: { ...rules, "nutrition.creditRequired": true }, assessedOn: today, measurements: measure(79), consentNow: false }).then(() => "allowed", (e: Error) => e.message);
      // A changed notice needs the member's agreement again.
      const changed = { ...rules, "nutrition.consentText": `${rules["nutrition.consentText"]} (updated ${tag()})` };
      const reconsent = await recordAssessment(tx, { ...base, rules: changed, assessedOn: today, measurements: measure(79), consentNow: false }).then(() => "allowed", (e: Error) => e.message);
      return { m, noAge, noConsent, first, afterFirst, subAfterFirst, backdated, afterBackdated, noCredit, reconsent };
    });
    expect(r.noAge).toMatch(/age/i);
    expect(r.noConsent).toMatch(/must agree/);
    expect(r.first.ageYears).toBe(41);
    expect(r.afterFirst).toMatchObject({ age: 41, weightKg: "80.0" });
    expect(r.subAfterFirst.assessmentsUsed).toBe(1);
    expect(r.first.subscriptionId).toBe(r.subAfterFirst.id);
    expect(r.backdated.subscriptionId).toBeNull();
    expect(r.afterBackdated?.weightKg).toBe("80.0");
    expect(r.afterBackdated?.nextAssessmentOn).toBe(r.afterFirst?.nextAssessmentOn);
    expect(r.noCredit).toMatch(/No included assessments left/);
    expect(r.reconsent).toMatch(/must agree/);
  });

  it("voids an assessment: credit back, links withdrawn, member values from the latest one left", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const m = await newMember(tx, "Wrong Date");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const base = { clinicId: club.id, memberId: m.id, sex: "male" as const, actorId: STAFF, rules, today, consentNow: true };
      // Today's is recorded first, so it is the one that uses the included assessment.
      const latest = await recordAssessment(tx, { ...base, assessedOn: today, measurements: measure(88) });
      const older = await recordAssessment(tx, { ...base, assessedOn: addDaysToDateString(today, -20), measurements: measure(90) });
      const { share } = await createShare(tx, { clinicId: club.id, assessmentId: latest.id, channel: "link", days: 7, actorId: STAFF });
      await voidAssessment(tx, { assessmentId: latest.id, reason: "Recorded for the wrong member", actorId: STAFF });
      const again = await voidAssessment(tx, { assessmentId: latest.id, reason: "again", actorId: STAFF }).then(() => "allowed", (e: Error) => e.message);
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, m.id));
      const [link] = await tx.select().from(reportShares).where(eq(reportShares.id, share.id));
      const after = await getMember(tx, m.id);
      const listed = await memberAssessments(tx, m.id);
      const all = await memberAssessments(tx, m.id, { includeVoided: true });
      return { older, latest, again, sub, link, after, listed, all };
    });
    expect(r.latest.subscriptionId).not.toBeNull();
    expect(r.again).toMatch(/already void/);
    expect(r.sub.assessmentsUsed).toBe(0);
    expect(r.link.revokedAt).not.toBeNull();
    expect(r.after?.weightKg).toBe("90.0");
    expect(r.after?.nextAssessmentOn).toBe(r.older.nextAssessmentOn);
    expect(r.listed.map((a) => a.id)).toEqual([r.older.id]);
    expect(r.all).toHaveLength(2);
  });
});

describe("member in another club of the organisation (MB-10)", () => {
  it("names the other club for an active member there, and nothing otherwise", async () => {
    const number = mobile();
    const other = await inClub(async (tx) => {
      const { club, rules, today } = await context(tx, otherClubId);
      return createMember(tx, club, { fullName: "Other Club Member", mobile: number, age: 30, weightKg: 70, sex: "female", source: "reception", createdBy: STAFF }, rules, today);
    }, otherClubId);
    const lookup = (num: string) =>
      inClub(async (tx) => {
        const rows = await tx.execute<{ club: string | null }>(sql`select app.member_club_in_org(${orgId}, ${clubId}, ${num}) as club`);
        return rows[0]?.club ?? null;
      });
    expect(await lookup(number)).toBe("Club two");
    expect(await lookup(mobile())).toBeNull();
    // Asked from the member's own club: not "elsewhere".
    const own = await inClub(async (tx) => {
      const rows = await tx.execute<{ club: string | null }>(sql`select app.member_club_in_org(${orgId}, ${otherClubId}, ${number}) as club`);
      return rows[0]?.club ?? null;
    }, otherClubId);
    expect(own).toBeNull();
    await owner`update app.members set status = 'inactive' where id = ${other.id}`;
    expect(await lookup(number)).toBeNull();
  });
});

describe("reports", () => {
  it("counts what each staff member gave away, but not a reversed mistaken payment", async () => {
    const LEAK = randomUUID();
    const desk = { type: "staff", id: LEAK } as const;
    const range = { from: new Date(Date.now() - 3600_000), to: new Date(Date.now() + 3600_000) };
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const trial = await newMember(tx, "Trial Leak");
      await checkIn(tx, { memberId: trial.id, source: "reception", actor: desk, today, rules: { ...rules, "checkin.freeTrials": 1 }, timeZone: club.timezone, billingOverride: "free_trial" });
      const buyer = await newMember(tx, "Discount Leak");
      const sale = await sellPackage(tx, { club, memberId: buyer.id, planId: plan.id, discount: "100", discountReason: "Festival offer", payment: { amount: "1400", method: "cash" }, actor: desk, rules, today, canDiscountAbove: true });
      const [paid] = await tx.select().from(payments).where(eq(payments.invoiceId, sale.invoiceId));
      await reversePayment(tx, { paymentId: paid.id, reason: "Entered on the wrong member", actor: desk, dayStart: new Date(Date.now() - 86400_000), anyone: true });
      const rows = await leakage(tx, range);
      const sales = await salesVsCollections(tx, range);
      const heat = await visitHeatmap(tx, range, club.timezone);
      const numbers = await keyNumbers(tx, { range, from: today, to: today, today });
      return { row: rows.find((x) => x.staffId === LEAK), sales, heat, numbers };
    });
    expect(r.row).toMatchObject({ freeTrials: 1, discounts: 1, discountAmount: "100.00", refunds: 0, refundAmount: "0.00", name: "Admin panel" });
    expect(r.sales.invoices).toBeGreaterThanOrEqual(1);
    expect(Number(r.sales.owed)).toBeGreaterThanOrEqual(1400);
    expect(Number(r.sales.packages)).toBeGreaterThanOrEqual(1400);
    expect(r.heat.reduce((n, c) => n + c.visits, 0)).toBeGreaterThanOrEqual(1);
    for (const c of r.heat) {
      expect(c.dow).toBeGreaterThanOrEqual(1);
      expect(c.dow).toBeLessThanOrEqual(7);
      expect(c.hour).toBeGreaterThanOrEqual(0);
      expect(c.hour).toBeLessThan(24);
    }
    expect(r.numbers.joined.joined).toBeGreaterThanOrEqual(2);
    expect(r.numbers.trials.tried).toBeGreaterThanOrEqual(1);
    expect(r.numbers.activePaying).toBeGreaterThanOrEqual(0);
  });
});

describe("renewals", () => {
  it("lists a renewal request until a package is sold", async () => {
    const m = await inClub(async (tx) => {
      const member = await newMember(tx, "Wants Renewal");
      await recordAudit(tx, { clinicId: clubId, actorType: "member", action: "RENEWAL_REQUESTED", targetType: "member", targetId: member.id, memberId: member.id });
      return member;
    });
    const before = await inClub((tx) => renewalRequests(tx, 7, 500));
    expect(before.map((x) => x.memberId)).toContain(m.id);
    await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
    });
    const after = await inClub((tx) => renewalRequests(tx, 7, 500));
    expect(after.map((x) => x.memberId)).not.toContain(m.id);
  });

  it("shows a follow-up due today, until a newer follow-up plans a later date", async () => {
    const r = await inClub(async (tx) => {
      const { today } = await context(tx);
      const m = await newMember(tx, "Call Back");
      await addFollowup(tx, { clinicId: clubId, memberId: m.id, topic: "renewal", channel: "call", note: "Call today", nextOn: today, recordedBy: STAFF, today });
      const past = await addFollowup(tx, { clinicId: clubId, memberId: m.id, topic: "renewal", channel: "call", nextOn: addDaysToDateString(today, -1), recordedBy: STAFF, today }).then(() => "allowed", (e: Error) => e.message);
      const due = await followupsDue(tx, today, 500);
      return { m, today, due, past };
    });
    expect(r.due.map((d) => d.memberId)).toContain(r.m.id);
    expect(r.past).toMatch(/cannot be in the past/);
    // A later transaction, so the newer follow-up has a later created_at.
    const later = await inClub(async (tx) => {
      await addFollowup(tx, { clinicId: clubId, memberId: r.m.id, topic: "renewal", channel: "whatsapp", nextOn: addDaysToDateString(r.today, 5), recordedBy: STAFF, today: r.today });
      return followupsDue(tx, r.today, 500);
    });
    expect(later.map((d) => d.memberId)).not.toContain(r.m.id);
  });
});

describe("members", () => {
  it("filters the list by package and dues", async () => {
    const t = tag();
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const paid = await newMember(tx, `${t} Paid`);
      const none = await newMember(tx, `${t} None`);
      const owes = await newMember(tx, `${t} Owes`);
      await sellPackage(tx, { club, memberId: paid.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      await sellPackage(tx, { club, memberId: owes.id, planId: plan.id, discount: "0", payment: { amount: "500", method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const list = async (filter: Parameters<typeof listMembers>[1]["filter"]) =>
        (await listMembers(tx, { q: t, todayDate: today, filter, endingDays: rules["alerts.expiryDays"] })).rows.map((x) => x.id).sort();
      return {
        ids: { paid: paid.id, none: none.id, owes: owes.id },
        all: await list({}),
        noPackage: await list({ package: "none" }),
        active: await list({ package: "active" }),
        owing: await list({ owes: true }),
      };
    });
    expect(r.all).toEqual([r.ids.paid, r.ids.none, r.ids.owes].sort());
    expect(r.noPackage).toEqual([r.ids.none]);
    expect(r.active).toEqual([r.ids.paid, r.ids.owes].sort());
    expect(r.owing).toEqual([r.ids.owes]);
  });

  it("marks a duplicate inactive, moves its mobile to the kept member, and refuses one with a package", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const keep = await newMember(tx, "Keep Me");
      const dup = await newMember(tx, "Keep Me Again");
      await markDuplicate(tx, { duplicateId: dup.id, keepId: keep.id, takeMobile: true, rules, today });
      const keptAfter = await getMember(tx, keep.id);
      const dupAfter = await getMember(tx, dup.id);
      const withPackage = await newMember(tx, "Has Package");
      await sellPackage(tx, { club, memberId: withPackage.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const refused = await markDuplicate(tx, { duplicateId: withPackage.id, keepId: keep.id, takeMobile: false, rules, today }).then(() => "allowed", (e: Error) => e.message);
      const self = await markDuplicate(tx, { duplicateId: keep.id, keepId: keep.id, takeMobile: false, rules, today }).then(() => "allowed", (e: Error) => e.message);
      return { keep, dup, keptAfter, dupAfter, refused, self };
    });
    expect(r.keptAfter?.mobile).toBe(r.dup.mobile);
    expect(r.dupAfter?.status).toBe("inactive");
    expect(r.dupAfter?.notes).toContain(`Duplicate of ${r.keep.memberCode}`);
    expect(r.refused).toMatch(/still has a package/);
    expect(r.self).toMatch(/different member/);
  });

  it("approves a request with a corrected name", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today } = await context(tx);
      const notice = await currentNotice(tx, club.id, rules);
      const { request } = await submitRegistration(
        tx,
        club,
        { fullName: "rahul  kumr", mobile: mobile(), age: 28, weightKg: 72, consent: true, noticeVersion: notice.version },
        { ...rules, "registration.approval": "reception" },
        today,
      );
      const { member } = await approveRequest(tx, club, request.id, staff, { ...rules, "checkin.firstVisit": "package_required" }, today, { fullName: "Rahul Kumar" });
      return member;
    });
    expect(r.fullName).toBe("Rahul Kumar");
  });
});

describe("erasing a member", () => {
  it("deletes their assessments and the corrections that hold the old measurements", async () => {
    const r = await inClub(async (tx) => {
      const { club, rules, today } = await context(tx);
      const m = await newMember(tx, "Forget Me");
      const a = await recordAssessment(tx, { clinicId: club.id, memberId: m.id, sex: "male", actorId: STAFF, rules, today, assessedOn: today, measurements: measure(77), consentNow: true });
      await correctAssessment(tx, { assessmentId: a.id, measurements: measure(76), reason: "Typo in weight", actorId: STAFF, rules });
      const before = await tx.select().from(assessmentCorrections).where(eq(assessmentCorrections.assessmentId, a.id));
      return { m, a, before };
    });
    expect(r.before).toHaveLength(1);

    // While the assessment exists its corrections cannot be deleted or changed, not even by the owner role.
    const blocked = await owner`delete from app.assessment_corrections where assessment_id = ${r.a.id}`.then(() => "allowed", (e: Error) => e.message);
    expect(blocked).toMatch(/append-only/);
    const changed = await owner`update app.assessment_corrections set reason = 'x' where assessment_id = ${r.a.id}`.then(() => "allowed", (e: Error) => e.message);
    expect(changed).toMatch(/append-only/);

    const erased = await inClub(async (tx) => {
      const result = await anonymiseMember(tx, { memberId: r.m.id, actorId: STAFF });
      const corrections = await tx.select().from(assessmentCorrections).where(eq(assessmentCorrections.assessmentId, r.a.id));
      const [row] = await tx.select().from(members).where(eq(members.id, r.m.id));
      const twice = await anonymiseMember(tx, { memberId: r.m.id, actorId: STAFF }).then(() => "allowed", (e: Error) => e.message);
      return { result, corrections, row, twice };
    });
    expect(erased.result.assessmentsDeleted).toBe(1);
    expect(erased.corrections).toHaveLength(0);
    expect(erased.row.fullName).not.toBe("Forget Me");
    expect(erased.row.anonymizedAt).not.toBeNull();
    expect(erased.twice).toMatch(/already erased/);
  });
});

describe("background housekeeping (XC-1)", () => {
  it("closes yesterday's open visit, deletes old rejected requests, and sends the daily summary once", async () => {
    process.env.EMAIL_DRIVER = "log";
    await owner`insert into app.club_rules (clinic_id, rules) values (${clubId}, ${owner.json({ "checkin.autoClose": true, "alerts.dailySummary": true, "alerts.dailySummaryHour": 0, "registration.purgeRejectedDays": 30 })})
      on conflict (clinic_id) do update set rules = app.club_rules.rules || excluded.rules`;
    await owner`update app.clinic_settings set email = 'desk@club-two.test' where clinic_id = ${clubId}`;

    const open = await inClub(async (tx) => {
      const { club, rules, today, plan } = await context(tx);
      const m = await newMember(tx, "Forgot Again");
      await sellPackage(tx, { club, memberId: m.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: staff, rules, today, canDiscountAbove: false });
      const { visit } = await checkIn(tx, { memberId: m.id, source: "reception", actor: staff, today, rules, timeZone: club.timezone });
      const notice = await currentNotice(tx, club.id, rules);
      const { request } = await submitRegistration(tx, club, { fullName: "Old Reject", mobile: mobile(), age: 30, weightKg: 70, consent: true, noticeVersion: notice.version }, rules, today);
      return { visit, request, today };
    });
    await owner`update app.visit_sessions set check_in_at = ${new Date(`${addDaysToDateString(open.today, -1)}T10:00:00+05:30`)} where id = ${open.visit.id}`;
    await owner`update app.registration_requests set status = 'rejected', reviewed_at = now() - interval '40 days' where id = ${open.request.id}`;

    const sentBefore = logOutbox.filter((e) => e.to === "desk@club-two.test").length;
    const first = await inClub((tx) => clubHousekeeping(tx, clubId, new Date()));
    const second = await inClub((tx) => clubHousekeeping(tx, clubId, new Date()));
    const after = await inClub(async (tx) => {
      const [visit] = await tx.select().from(visitSessions).where(eq(visitSessions.id, open.visit.id));
      const requests = await tx.select().from(registrationRequests).where(eq(registrationRequests.id, open.request.id));
      const audits = await tx.select({ action: auditEvents.action }).from(auditEvents).where(sql`${auditEvents.action} in ('VISITS_AUTO_CLOSED', 'REJECTED_REQUESTS_PURGED', 'DAILY_SUMMARY_SENT')`);
      return { visit, requests, audits: audits.map((a) => a.action) };
    });

    expect(first.result.closed).toBeGreaterThanOrEqual(1);
    expect(first.result.purged).toBeGreaterThanOrEqual(1);
    expect(first.result.summary).toBe("sent");
    expect(first.email?.to).toBe("desk@club-two.test");
    expect(first.email?.text).toMatch(/Money collected/);
    expect(second.result.summary).toBe("not_due");
    expect(second.email).toBeNull();
    expect(after.visit).toMatchObject({ status: "closed", closedReason: "auto" });
    expect(after.requests).toHaveLength(0);
    expect(after.audits).toEqual(expect.arrayContaining(["VISITS_AUTO_CLOSED", "REJECTED_REQUESTS_PURGED", "DAILY_SUMMARY_SENT"]));
    // clubHousekeeping only builds the email; runHousekeeping sends it after the transaction.
    expect(logOutbox.filter((e) => e.to === "desk@club-two.test").length).toBe(sentBefore);
  });
});

describe("reception display link (UI-15)", () => {
  it("opens with the club's link, shows the current code, and stops working after a new secret", async () => {
    const secret = await inClub((tx) => getCheckinSecret(tx, clubId));
    const token = displayToken(clubId, secret);
    const shown = await resolveDisplay(token);
    expect(shown?.club.id).toBe(clubId);
    expect(displayState(shown!).code).toMatch(/^\d{4}$/);
    expect(await resolveDisplay(displayToken(otherClubId, secret))).toBeNull();

    // "New display link": a new check-in secret retires the old link.
    await inClub((tx) => tx.update(clinicSettings).set({ checkinSecret: `new-${randomUUID()}` }).where(eq(clinicSettings.clinicId, clubId)));
    expect(await resolveDisplay(token)).toBeNull();
    const fresh = await inClub((tx) => getCheckinSecret(tx, clubId));
    expect((await resolveDisplay(displayToken(clubId, fresh)))?.club.id).toBe(clubId);
  });
});
