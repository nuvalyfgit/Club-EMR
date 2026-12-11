// NUVA CLUB against a real Postgres: onboarding, the member journey, club
// isolation (RLS), the Admin panel's cross-club scope, all-or-nothing bulk
// settings, append-only records and the Super Admin's lack of member access.
import { randomUUID } from "crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { withAppConnection, withClinic, withOrg, withPlatform, withProvisioner, type Tx } from "@/lib/db";
import { members, subscriptions, clubRules, invoices } from "@/lib/db/schema";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { loadRules, clubToday, getClub } from "@/features/clubs/club.service";
import { createMember, getMember } from "@/features/members/members.service";
import { duesSummary, listPlans, recordPayment, sellPackage } from "@/features/billing/billing.service";
import { addDaysToDateString } from "@/lib/time";
import { checkIn, checkOut, NoPackageError } from "@/features/attendance/attendance.service";
import { activeRanges, recordAssessment } from "@/features/nutrition/nutrition.service";
import { clubRoles, saveClubOverrides, clubRuleOverrides } from "@/features/admin/org-admin.service";
import { ownerSql } from "./test-db";

const META = { ipAddress: "203.0.113.9", userAgent: "vitest" };
const OPERATOR = "00000000-0000-4000-8000-0000000000aa";
const STAFF = randomUUID();
const owner = ownerSql();

type Org = { organizationId: string; clubs: { id: string; code: string }[] };
let orgA: Org;
let orgB: Org;

async function onboard(label: string, clubCount: number): Promise<Org> {
  const code = `${label}-${Date.now().toString(36)}`.slice(0, 30);
  return withProvisioner((tx) =>
    onboardOrganization(
      tx,
      {
        name: `Org ${label}`,
        code,
        planId: null,
        timezone: "Asia/Kolkata",
        owner: { name: "Owner", email: `owner@${code}.test` },
        clubs: Array.from({ length: clubCount }, (_, i) => ({ name: `Club ${label} ${i + 1}`, code: `${code}-c${i + 1}` })),
      },
      OPERATOR,
      META,
    ),
  );
}

const inClub = <T,>(clinicId: string, fn: (tx: Tx) => Promise<T>) => withClinic({ clinicId, userId: STAFF }, fn);

function pgCode(error: unknown): string | undefined {
  let current = error as { code?: string; cause?: unknown } | undefined;
  for (let i = 0; i < 4 && current; i++) {
    if (current.code) return current.code;
    current = current.cause as typeof current;
  }
  return undefined;
}

beforeAll(async () => {
  orgA = await onboard("orga", 2);
  orgB = await onboard("orgb", 1);
});

afterAll(async () => {
  await owner.end();
});

describe("onboarding", () => {
  it("gives every club its roles, starter packages and nutrition ranges", async () => {
    for (const club of orgA.clubs) {
      const { plans, ranges, roles } = await inClub(club.id, async (tx) => ({ plans: await listPlans(tx), ranges: await activeRanges(tx), roles: await clubRoles(tx) }));
      expect(plans.map((p) => p.name).sort()).toEqual(["10-day", "6-day", "Single visit"]);
      expect(ranges.length).toBeGreaterThan(5);
      expect(roles.map((r) => r.key).sort()).toEqual(["club_manager", "coach", "reception"]);
    }
  });

  it("shares package template keys between clubs onboarded together", async () => {
    const rows = await owner`select clinic_id, template_key, name from app.membership_plans where clinic_id in ${owner(orgA.clubs.map((c) => c.id))}`;
    const keys = new Map<string, Set<string>>();
    for (const r of rows) keys.set(r.name, (keys.get(r.name) ?? new Set()).add(r.template_key));
    for (const set of keys.values()) expect(set.size).toBe(1);
  });
});

describe("member journey", () => {
  let memberId: string;

  it("sells a package, checks in and out, and uses one visit", async () => {
    const clubId = orgA.clubs[0].id;
    const result = await inClub(clubId, async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const today = clubToday(club);
      const member = await createMember(tx, club, { fullName: "Asha Rao", mobile: "919845012345", age: 34, weightKg: 62, sex: "female", source: "reception", createdBy: STAFF }, rules, today);
      const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
      const sale = await sellPackage(tx, { club, memberId: member.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: "cash" }, actor: { type: "staff", id: STAFF }, rules, today, canDiscountAbove: false });
      const first = await checkIn(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null }, today, rules, timeZone: club.timezone });
      const again = await checkIn(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null }, today, rules, timeZone: club.timezone });
      const out = await checkOut(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null } });
      const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.memberId, member.id));
      const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, sale.invoiceId));
      return { member, sale, first, again, out, sub, invoice };
    });
    memberId = result.member.id;
    expect(result.sale.activated).toBe(true);
    expect(result.first.visit.billingStatus).toBe("covered");
    expect(result.again.replayed).toBe(true); // a double tap does not open a second visit
    expect(result.out.visit.status).toBe("closed");
    expect(result.sub.visitsConsumed).toBe(1);
    expect(result.sub.visitsReserved).toBe(0);
    expect(result.invoice.amountPaid).toBe(result.invoice.total);
  });

  it("starts a package on the date chosen at sale", async () => {
    const clubId = orgA.clubs[0].id;
    const r = await inClub(clubId, async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const today = clubToday(club);
      const plan = (await listPlans(tx)).find((p) => p.name === "6-day")!;
      const actor = { type: "staff", id: STAFF } as const;
      const sell = (memberId: string, startsOn: string | undefined, pay: boolean) =>
        sellPackage(tx, { club, memberId, planId: plan.id, startsOn, discount: "0", payment: pay ? { amount: plan.price, method: "cash" } : undefined, actor, rules, today, canDiscountAbove: false });
      const subsOf = (memberId: string) => tx.select().from(subscriptions).where(eq(subscriptions.memberId, memberId)).orderBy(subscriptions.createdAt);
      const newMember = (name: string, mobile: string) => createMember(tx, club, { fullName: name, mobile, age: 30, weightKg: 70, sex: "male", source: "reception", createdBy: STAFF }, rules, today);

      // A future start: active, but not usable before that day.
      const future = await newMember("Future Start", "919845000101");
      await sell(future.id, addDaysToDateString(today, 3), true);
      const [futureSub] = await subsOf(future.id);
      const earlyCheckIn = await checkIn(tx, { memberId: future.id, source: "member", actor: { type: "member", id: null }, today, rules, timeZone: club.timezone }).then(() => "allowed", (e: unknown) => (e instanceof NoPackageError ? e.message : String(e)));

      // A back-dated start (entered late).
      const late = await newMember("Late Entry", "919845000102");
      await sell(late.id, addDaysToDateString(today, -2), true);
      const [lateSub] = await subsOf(late.id);

      // A renewal starting inside the running package shortens it to the day before.
      const renew = await newMember("Early Renewal", "919845000103");
      await sell(renew.id, today, true);
      await sell(renew.id, addDaysToDateString(today, 2), true);
      const [first, second] = await subsOf(renew.id);

      // A club that activates on full payment: the chosen date waits on the package and applies at payment.
      const fullRule = { ...rules, "billing.activation": "full" };
      const unpaid = await newMember("Pays Later", "919845000104");
      const sale = await sellPackage(tx, { club, memberId: unpaid.id, planId: plan.id, startsOn: addDaysToDateString(today, 1), discount: "0", actor, rules: fullRule, today, canDiscountAbove: false });
      const [pending] = await subsOf(unpaid.id);
      await recordPayment(tx, { invoiceId: sale.invoiceId, payment: { amount: plan.price, method: "cash" }, actor, rules: fullRule, today });
      const [paid] = await subsOf(unpaid.id);

      // The default ("when sold"): a part payment starts the package now and the rest is a due.
      const owes = await newMember("Pays In Parts", "919845000105");
      const partSale = await sellPackage(tx, { club, memberId: owes.id, planId: plan.id, startsOn: today, dueOn: addDaysToDateString(today, 7), discount: "0", payment: { amount: "500", method: "cash" }, actor, rules, today, canDiscountAbove: false });
      const [owesSub] = await subsOf(owes.id);
      const [owesInvoice] = await tx.select().from(invoices).where(eq(invoices.id, partSale.invoiceId));
      const dues = await duesSummary(tx, today);
      const pastDue = await sellPackage(tx, { club, memberId: owes.id, planId: plan.id, dueOn: addDaysToDateString(today, -1), discount: "0", actor, rules, today, canDiscountAbove: false }).then(() => "allowed", (e: Error) => e.message);

      // Refused: a date at which the package would already have ended.
      const tooEarly = await sell(unpaid.id, addDaysToDateString(today, -400), true).then(() => "allowed", (e: Error) => e.message);

      return { today, plan, futureSub, earlyCheckIn, lateSub, first, second, pending, paid, tooEarly, partSale, owesSub, owesInvoice, dues, pastDue };
    });
    const ends = (start: string) => addDaysToDateString(start, r.plan.validityDays - 1);

    expect(r.futureSub).toMatchObject({ status: "active", startsOn: addDaysToDateString(r.today, 3), endsOn: ends(addDaysToDateString(r.today, 3)), requestedStart: addDaysToDateString(r.today, 3) });
    expect(r.earlyCheckIn).toMatch(/^Your package starts on /);
    expect(r.lateSub).toMatchObject({ status: "active", startsOn: addDaysToDateString(r.today, -2) });
    expect(r.first).toMatchObject({ status: "active", startsOn: r.today, endsOn: addDaysToDateString(r.today, 1) });
    expect(r.second).toMatchObject({ status: "active", startsOn: addDaysToDateString(r.today, 2) });
    expect(r.pending).toMatchObject({ status: "pending_payment", startsOn: null, requestedStart: addDaysToDateString(r.today, 1) });
    expect(r.paid).toMatchObject({ status: "active", startsOn: addDaysToDateString(r.today, 1) });
    expect(r.tooEarly).toMatch(/would have ended/);
    expect(r.partSale).toMatchObject({ activated: true, balance: (Number(r.plan.price) - 500).toFixed(2) });
    expect(r.owesSub).toMatchObject({ status: "active", startsOn: r.today });
    expect(r.owesInvoice).toMatchObject({ amountPaid: "500.00", dueOn: addDaysToDateString(r.today, 7) });
    expect(Number(r.dues.total)).toBeGreaterThanOrEqual(Number(r.plan.price) - 500);
    expect(r.dues.members).toBeGreaterThanOrEqual(1);
    expect(r.pastDue).toMatch(/cannot be in the past/);
  });

  it("records an assessment with consent, freezing categories and using the package's assessment", async () => {
    const clubId = orgA.clubs[0].id;
    const row = await inClub(clubId, async (tx) => {
      const club = await getClub(tx, clubId);
      const rules = await loadRules(tx, clubId);
      const today = clubToday(club);
      await expect(
        recordAssessment(tx, { clinicId: clubId, memberId, assessedOn: today, sex: "female", measurements: { heightCm: 160, weightKg: 62 }, consentNow: false, actorId: STAFF, rules, today }),
      ).rejects.toThrow(/must agree/);
      return recordAssessment(tx, { clinicId: clubId, memberId, assessedOn: today, sex: "female", measurements: { heightCm: 160, weightKg: 62, waistCm: 84 }, consentNow: true, actorId: STAFF, rules, today });
    });
    const indicators = row.indicators as Record<string, { category: string }>;
    expect(row.bmi).toBe("24.2");
    expect(indicators.bmi.category).toBe("normal");
    expect(indicators.waistCm.category).toBe("high"); // women: 80 cm
    const [sub] = await owner`select assessments_used from app.subscriptions where member_id = ${memberId}`;
    expect(sub.assessments_used).toBe(1);
  });

  it("keeps one member per mobile number in a club by default", async () => {
    const clubId = orgA.clubs[0].id;
    await expect(
      inClub(clubId, async (tx) => {
        const club = await getClub(tx, clubId);
        return createMember(tx, club, { fullName: "Someone Else", mobile: "919845012345", age: 30, source: "reception" }, await loadRules(tx, clubId), clubToday(club));
      }),
    ).rejects.toThrow();
  });

  it("lets the same mobile join a different club", async () => {
    const clubId = orgA.clubs[1].id;
    const member = await inClub(clubId, async (tx) => {
      const club = await getClub(tx, clubId);
      return createMember(tx, club, { fullName: "Asha Rao", mobile: "919845012345", age: 34, source: "reception" }, await loadRules(tx, clubId), clubToday(club));
    });
    expect(member.clinicId).toBe(clubId);
  });

  it("isolates clubs: another club cannot read or write the member", async () => {
    const other = orgA.clubs[1].id;
    expect(await inClub(other, (tx) => getMember(tx, memberId))).toBeNull();
    const err = await inClub(other, (tx) => tx.update(members).set({ fullName: "Hacked" }).where(eq(members.id, memberId)).returning()).then((rows) => rows.length);
    expect(err).toBe(0);
    await expect(
      inClub(other, (tx) => tx.insert(members).values({ clinicId: orgA.clubs[0].id, memberCode: "X-1", fullName: "Planted", mobile: "919800000000", source: "reception" })),
    ).rejects.toSatisfy((e) => pgCode(e) === "42501" || /row-level security/.test(String((e as Error).message) + String((e as { cause?: Error }).cause?.message)));
  });
});

describe("Admin panel scope", () => {
  it("enters only its own organisation's clubs", async () => {
    const seen = await withOrg({ organizationId: orgA.organizationId }, async (tx, enterClub) => {
      await enterClub(orgA.clubs[0].id);
      const [row] = await tx.select({ n: sql<number>`count(*)::int` }).from(members);
      return row.n;
    });
    expect(seen).toBeGreaterThan(0);
    await expect(withOrg({ organizationId: orgA.organizationId }, async (_tx, enterClub) => enterClub(orgB.clubs[0].id))).rejects.toThrow(/not part of this organisation/);
  });

  it("sees no club rows before entering a club", async () => {
    const n = await withOrg({ organizationId: orgA.organizationId }, async (tx) => (await tx.select({ n: sql<number>`count(*)::int` }).from(members))[0].n);
    expect(n).toBe(0);
  });

  it("bulk settings are all-or-nothing", async () => {
    const [a, b] = orgA.clubs;
    await expect(
      withOrg({ organizationId: orgA.organizationId }, async (tx, enterClub) => {
        await enterClub(a.id);
        await saveClubOverrides(tx, a.id, { "checkin.overdueHours": 5 }, STAFF);
        await enterClub(b.id);
        throw new Error("second club refused");
      }),
    ).rejects.toThrow("second club refused");
    const after = await withOrg({ organizationId: orgA.organizationId }, async (tx, enterClub) => {
      await enterClub(a.id);
      return clubRuleOverrides(tx);
    });
    expect(after["checkin.overdueHours"]).toBeUndefined();

    await withOrg({ organizationId: orgA.organizationId }, async (tx, enterClub) => {
      for (const club of [a, b]) {
        await enterClub(club.id);
        await saveClubOverrides(tx, club.id, { "checkin.overdueHours": 5 }, STAFF);
      }
    });
    const rows = await owner`select rules from app.club_rules where clinic_id in ${owner([a.id, b.id])}`;
    expect(rows.map((r) => r.rules["checkin.overdueHours"])).toEqual([5, 5]);
    expect(await inClub(a.id, (tx) => loadRules(tx, a.id).then((r) => r["checkin.overdueHours"]))).toBe(5);
    void clubRules;
  });
});

describe("guarantees", () => {
  it("the Super Admin role cannot read member data", async () => {
    await expect(withPlatform((db) => db.execute(sql`select count(*) from app.members`))).rejects.toSatisfy((e) => pgCode(e) === "42501" || /permission denied/.test(String((e as Error).message) + String((e as { cause?: Error }).cause?.message)));
  });

  it("payments and visit credits are append-only, even for the owner role", async () => {
    await expect(owner`update app.payments set amount = 1`).rejects.toThrow();
    await expect(owner`delete from app.visit_credits`).rejects.toThrow();
  });

  it("the member page finds a club only by its QR token", async () => {
    const [club] = await owner`select id, qr_token from platform.clinics where id = ${orgA.clubs[0].id}`;
    const found = (await withAppConnection((db) => db.execute(sql`select clinic_id from app.club_by_qr(${club.qr_token})`))) as unknown as { clinic_id: string }[];
    expect(found[0]?.clinic_id).toBe(club.id);
    const none = (await withAppConnection((db) => db.execute(sql`select clinic_id from app.club_by_qr(${"not-a-token"})`))) as unknown as { clinic_id: string }[];
    expect(none).toHaveLength(0);
  });
});
