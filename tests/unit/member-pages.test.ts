// The member's own pages (batch B5 of docs/club/PRODUCT-GAPS.md): package
// wording, alerts, UPI, progress, date of birth, language, the phone that
// remembers a family, and the joining form's checks.
import { describe, expect, it } from "vitest";
import { RULE_DEFAULTS, type RuleValues } from "@/lib/club-rules/registry";
import { LANGS, MEMBER_TEXT, fmt, isLang, memberText, pickLang } from "@/lib/i18n/member";
import { MAX_REMEMBERED, decodeRememberedList, encodeRemembered, encodeRememberedList, withRemembered, type RememberedMember } from "@/lib/member-link";
import { HEALTH_FLAGS, healthLabels, isHealthFlag } from "@/features/member/health-flags";
import { ageFromDob, canSelfCheckIn, isUuid, packageAlerts, packageView, upiLink, weightProgress, type MemberSub } from "@/features/member/member-status";
import { checkRegistration, cleanDetails } from "@/features/members/registration.service";

const TODAY = "2026-12-11";

function sub(over: Partial<MemberSub> & { id: string }): MemberSub {
  return {
    status: "active",
    startsOn: "2026-12-01",
    endsOn: "2026-12-31",
    visitsAllocated: 10,
    visitsConsumed: 0,
    visitsReserved: 0,
    pausedFrom: null,
    pausedUntil: null,
    planSnapshot: { name: "Monthly 10" },
    invoiceId: null,
    ...over,
  };
}

describe("package on the member's page", () => {
  it("shows the package in use with used, left, a visit in progress and free visits", () => {
    const { view, next } = packageView([sub({ id: "a", visitsConsumed: 3, visitsReserved: 1, planSnapshot: { name: "Monthly 10", freeVisits: 2 } })], TODAY);
    expect(view).toEqual({ kind: "running", name: "Monthly 10", used: 4, total: 10, left: 6, inUse: true, freeVisits: 2, validUntil: "2026-12-31" });
    expect(next).toBeNull();
  });

  it("names the renewal that starts after the current package", () => {
    const { view, next } = packageView([sub({ id: "a" }), sub({ id: "b", startsOn: "2027-01-01", endsOn: "2027-01-31", visitsAllocated: 12, planSnapshot: { name: "January" } })], TODAY);
    expect(view.kind).toBe("running");
    expect(next).toEqual({ name: "January", startsOn: "2027-01-01", visits: 12 });
  });

  it("says when a package only starts later", () => {
    const { view } = packageView([sub({ id: "b", startsOn: "2026-12-20", endsOn: "2027-01-19" })], TODAY);
    expect(view).toMatchObject({ kind: "upcoming", startsOn: "2026-12-20" });
  });

  it("says a package is on hold until a date", () => {
    const { view } = packageView([sub({ id: "a", pausedFrom: "2026-12-10", pausedUntil: "2026-12-15", visitsConsumed: 2 })], TODAY);
    expect(view).toEqual({ kind: "paused", name: "Monthly 10", pausedUntil: "2026-12-15", left: 8 });
  });

  it("tells used up, unpaid and ended apart", () => {
    expect(packageView([sub({ id: "a", visitsConsumed: 10 })], TODAY).view.kind).toBe("used_up");
    const unpaid = packageView([sub({ id: "p", status: "pending_payment" })], TODAY, new Map([["p", "1500.00"]])).view;
    expect(unpaid).toEqual({ kind: "unpaid", name: "Monthly 10", balance: "1500.00" });
    expect(packageView([sub({ id: "e", status: "expired", endsOn: "2026-11-30", startsOn: "2026-11-01" })], TODAY).view).toEqual({ kind: "ended", name: "Monthly 10", endedOn: "2026-11-30" });
    expect(packageView([], TODAY).view).toEqual({ kind: "none" });
  });

  it("raises running-out alerts from the club's rules", () => {
    const running = packageView([sub({ id: "a", visitsConsumed: 9, endsOn: "2026-12-12" })], TODAY).view;
    expect(packageAlerts(running, TODAY, { expiryDays: 3, lowVisits: 2 })).toEqual([{ key: "alertEndsTomorrow" }, { key: "alertVisitLeft" }]);
    const today = packageView([sub({ id: "a", visitsConsumed: 5, endsOn: TODAY })], TODAY).view;
    expect(packageAlerts(today, TODAY, { expiryDays: 3, lowVisits: 2 })).toEqual([{ key: "alertEndsToday" }]);
    const later = packageView([sub({ id: "a", visitsConsumed: 7 })], TODAY).view;
    expect(packageAlerts(later, TODAY, { expiryDays: 30, lowVisits: 3 })).toEqual([{ key: "alertEndsIn", n: 20 }, { key: "alertVisitsLeft", n: 3 }]);
    expect(packageAlerts({ kind: "none" }, TODAY, { expiryDays: 3, lowVisits: 2 })).toEqual([]);
  });

  it("lets a member check in only with a usable package or single-visit billing", () => {
    expect(canSelfCheckIn([sub({ id: "a" })], TODAY, "refuse")).toBe(true);
    expect(canSelfCheckIn([sub({ id: "a", visitsConsumed: 10 })], TODAY, "refuse")).toBe(false);
    expect(canSelfCheckIn([], TODAY, "bill_single")).toBe(true);
  });
});

describe("paying and progress", () => {
  it("builds a UPI intent with the club, amount and note", () => {
    const link = upiLink({ upiId: "club@okbank", payee: "Green Leaf Club", amount: "1500.00", note: "Dues GL-0001" });
    expect(link.startsWith("upi://pay?")).toBe(true);
    const q = new URLSearchParams(link.slice("upi://pay?".length));
    expect(q.get("pa")).toBe("club@okbank");
    expect(q.get("pn")).toBe("Green Leaf Club");
    expect(q.get("am")).toBe("1500.00");
    expect(q.get("cu")).toBe("INR");
    expect(q.get("tn")).toBe("Dues GL-0001");
  });

  it("works out weight change from the first to the latest assessment", () => {
    expect(weightProgress([{ assessedOn: "2026-10-01", weightKg: 82.4 }])).toBeNull();
    expect(
      weightProgress([
        { assessedOn: "2026-12-01", weightKg: 79.15 },
        { assessedOn: "2026-10-01", weightKg: 82.4 },
      ]),
    ).toEqual({ first: 82.4, latest: 79.15, change: -3.3 });
  });

  it("gives the age a date of birth means today", () => {
    expect(ageFromDob("2008-12-11", TODAY)).toBe(18);
    expect(ageFromDob("2008-12-12", TODAY)).toBe(17);
    expect(ageFromDob("2027-01-01", TODAY)).toBeNull();
    expect(ageFromDob("2010-02-30", TODAY)).toBeNull();
    expect(ageFromDob("11/12/2008", TODAY)).toBeNull();
  });

  it("accepts only well-formed ids in member page addresses", () => {
    expect(isUuid("3f2b8c1e-7d4a-4c2b-9e1f-0a1b2c3d4e5f")).toBe(true);
    expect(isUuid("1 OR 1=1")).toBe(false);
  });
});

describe("member page languages", () => {
  it("prefers the phone's choice, then the member's saved language, then English", () => {
    expect(pickLang("hi", "en")).toBe("hi");
    expect(pickLang(undefined, "hi")).toBe("hi");
    expect(pickLang("fr", null)).toBe("en");
    expect(isLang("hi")).toBe(true);
    expect(isLang("xx")).toBe(false);
    expect(LANGS.map((l) => l.value)).toEqual(["en", "hi"]);
  });

  it("has every English text in Hindi too, with the same placeholders", () => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(MEMBER_TEXT.en) as (keyof typeof MEMBER_TEXT.en)[]) {
      expect(MEMBER_TEXT.hi[key], key).toBeTruthy();
      expect(placeholders(MEMBER_TEXT.hi[key]), key).toEqual(placeholders(MEMBER_TEXT.en[key]));
    }
    expect(memberText("hi")).toBe(MEMBER_TEXT.hi);
  });

  it("fills placeholders and leaves unknown ones as written", () => {
    expect(fmt("{name}'s results", { name: "Asha" })).toBe("Asha's results");
    expect(fmt("{n} of {total}", { n: 2 })).toBe("2 of {total}");
  });

  it("labels health declarations in the member's language and ignores unknown keys", () => {
    expect(isHealthFlag("diabetes")).toBe(true);
    expect(isHealthFlag("<script>")).toBe(false);
    expect(healthLabels(["diabetes", "nope"], "en")).toHaveLength(1);
    expect(healthLabels(["diabetes"], "hi")[0]).not.toBe(healthLabels(["diabetes"], "en")[0]);
    expect(new Set(HEALTH_FLAGS.map((f) => f.key)).size).toBe(HEALTH_FLAGS.length);
  });
});

describe("a phone shared by a family", () => {
  process.env.MEMBER_LINK_SECRET = "unit-test-member-secret";
  const now = 1_800_000_000_000;
  const entry = (memberId: string, over: Partial<RememberedMember> = {}): RememberedMember => ({ memberId, clinicId: "club-1", deviceVersion: 1, expiresAt: now + 86_400_000, ...over });

  it("keeps each member's signed entry and drops expired, tampered or repeated ones", () => {
    const cookie = encodeRememberedList([entry("m1"), entry("m2"), entry("m3", { expiresAt: now - 1 })]);
    expect(decodeRememberedList(cookie, now).map((e) => e.memberId)).toEqual(["m1", "m2"]);
    const [first, second] = cookie.split("~");
    const tampered = `${first.slice(0, -2)}xx~${second}~${second}`;
    expect(decodeRememberedList(tampered, now).map((e) => e.memberId)).toEqual(["m2"]);
    expect(decodeRememberedList(undefined, now)).toEqual([]);
    expect(decodeRememberedList(encodeRemembered(entry("solo")), now).map((e) => e.memberId)).toEqual(["solo"]);
  });

  it("puts the newest member first and remembers at most four", () => {
    let list: RememberedMember[] = [];
    for (const id of ["a", "b", "c", "d", "e"]) list = withRemembered(list, entry(id));
    expect(list.map((e) => e.memberId)).toEqual(["e", "d", "c", "b"]);
    expect(withRemembered(list, entry("c")).map((e) => e.memberId)).toEqual(["c", "e", "d", "b"]);
    expect(MAX_REMEMBERED).toBe(4);
  });
});

describe("joining form", () => {
  const rules: RuleValues = { ...RULE_DEFAULTS, "registration.ageMin": 12, "registration.ageRequired": true, "registration.weightRequired": false };
  const base = { fullName: "Asha Rao", mobile: "9876543210", age: null as number | null, weightKg: null, consent: true };

  it("takes the age from the date of birth when the age is blank", () => {
    const { problems, age } = checkRegistration({ ...base, dateOfBirth: "1990-06-15" }, rules, TODAY, true);
    expect(age).toBe(36);
    expect(problems).toEqual({});
  });

  it("refuses an impossible or mismatched date of birth", () => {
    expect(checkRegistration({ ...base, dateOfBirth: "2030-01-01", age: 30 }, rules, TODAY, true).problems.dateOfBirth).toBeTruthy();
    expect(checkRegistration({ ...base, dateOfBirth: "1990-06-15", age: 25 }, rules, TODAY, true).problems.dateOfBirth).toBeTruthy();
  });

  it("asks under-18s for a guardian's name, mobile and consent", () => {
    const minor = checkRegistration({ ...base, age: 15 }, rules, TODAY, true).problems;
    expect(Object.keys(minor).sort()).toEqual(["guardianConsent", "guardianMobile", "guardianName"]);
    const ok = checkRegistration({ ...base, age: 15, guardianConsent: true, details: { guardianName: "Ravi Rao", guardianMobile: "9876500000" } }, rules, TODAY, true).problems;
    expect(ok).toEqual({});
  });

  it("requires the member's own consent", () => {
    expect(checkRegistration({ ...base, age: 30, consent: false }, rules, TODAY, true).problems.consent).toBeTruthy();
  });

  it("keeps only filled-in details, without repeated health answers", () => {
    expect(cleanDetails({ emergencyName: "  ", healthNote: "" })).toBeNull();
    expect(cleanDetails({ emergencyName: " Ravi ", health: ["diabetes", "diabetes", "heart"] })).toEqual({ emergencyName: "Ravi", health: ["diabetes", "heart"] });
  });
});
