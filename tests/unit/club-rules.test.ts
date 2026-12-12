// NUVA CLUB business rules: configurable club rules, billing, check-in,
// registration, mobile numbers, the reception code and nutrition categories.
import { describe, expect, it } from "vitest";
import { checkRuleSet, checkRuleValue, cleanOverrides, formatRuleValue, resolveRules, RULE_DEFAULTS, RULE_KEYS, RULES, RULE_SECTIONS } from "@/lib/club-rules/registry";
import { balanceDue, carryOverVisits, discountPercent, financialYear, formatInvoiceNumber, invoiceTotals, packageEndsOn, paymentStatus, planPackageStart, renewalStart } from "@/features/billing/billing-rules";
import { decideCheckIn, formatDuration, isOverdue, memberAlerts, pickSubscription, visitsRemaining, daysBetween } from "@/features/attendance/visit-rules";
import { ageToday, formatMemberCode, registrationProblems } from "@/features/members/member-rules";
import { HEARD_FROM, HEARD_FROM_LABELS, heardFromText, isHeardFrom } from "@/features/members/heard-from";
import { formatMobile, maskMobile, maskName, normalizeMobile, whatsappLink } from "@/lib/phone";
import { checkinCode, secondsLeft, verifyCheckinCode } from "@/lib/checkin-code";
import { bmi, buildIndicators, categorize, findRange, type ReferenceRange } from "@/features/nutrition/nutrition-rules";
import { DEFAULT_RANGES } from "@/features/nutrition/default-ranges";
import { applyChange, checkChange, problemsFor } from "@/features/admin/org-admin.service";

describe("club rules registry", () => {
  it("every rule belongs to a section and its default is valid", () => {
    const sections = new Set(RULE_SECTIONS.map((s) => s.key));
    for (const key of RULE_KEYS) {
      expect(sections.has(RULES[key].section), key).toBe(true);
      expect(checkRuleValue(key, RULE_DEFAULTS[key]).ok, key).toBe(true);
    }
    expect(checkRuleSet(RULE_DEFAULTS)).toEqual([]);
  });

  it("checks values by type and range", () => {
    expect(checkRuleValue("checkin.overdueHours", 3)).toEqual({ ok: true, value: 3 });
    expect(checkRuleValue("checkin.overdueHours", "4")).toEqual({ ok: true, value: 4 });
    expect(checkRuleValue("checkin.overdueHours", 0).ok).toBe(false);
    expect(checkRuleValue("checkin.overdueHours", "abc").ok).toBe(false);
    expect(checkRuleValue("checkin.codeSeconds", 45).ok).toBe(false); // steps of 30
    expect(checkRuleValue("registration.approval", "automatic").ok).toBe(true);
    expect(checkRuleValue("registration.approval", "auto").ok).toBe(false);
    expect(checkRuleValue("registration.ageRequired", "on")).toEqual({ ok: true, value: true });
  });

  it("club value beats organisation default beats NuvaLyf default; junk is dropped", () => {
    const rules = resolveRules({ "checkin.overdueHours": 5, "nope.rule": 1 }, { "checkin.overdueHours": 2, "checkin.rememberDays": 9999 });
    expect(rules["checkin.overdueHours"]).toBe(2);
    expect(rules["checkin.rememberDays"]).toBe(RULE_DEFAULTS["checkin.rememberDays"]); // out of range: ignored
    expect(cleanOverrides({ "nope.rule": 1 })).toEqual({});
    expect(resolveRules({ "checkin.overdueHours": 5 }, {})["checkin.overdueHours"]).toBe(5);
  });

  it("finds cross-field conflicts", () => {
    expect(checkRuleSet({ ...RULE_DEFAULTS, "registration.ageMin": 60, "registration.ageMax": 50 })).toHaveLength(1);
    expect(checkRuleSet({ ...RULE_DEFAULTS, "checkin.closingTime": "25:00" })).toHaveLength(1);
  });

  it("formats values for people", () => {
    expect(formatRuleValue("registration.ageRequired", true)).toBe("On");
    expect(formatRuleValue("checkin.overdueHours", 3)).toBe("3 hours");
    expect(formatRuleValue("registration.approval", "reception")).toBe("Reception approves");
  });
});

describe("bulk settings changes (Admin panel)", () => {
  it("validates every value and reports each bad one", () => {
    expect(() => checkChange({ set: {}, reset: [] })).toThrow("Nothing to change.");
    expect(() => checkChange({ set: { "nope.rule": 1 }, reset: [] })).toThrow("Unknown setting.");
    try {
      checkChange({ set: { "checkin.overdueHours": 99, "checkin.codeSeconds": 45 }, reset: [] });
      throw new Error("expected a refusal");
    } catch (error) {
      expect((error as { fieldErrors?: Record<string, string> }).fieldErrors).toHaveProperty("checkin.overdueHours");
      expect((error as { fieldErrors?: Record<string, string> }).fieldErrors).toHaveProperty("checkin.codeSeconds");
    }
  });

  it("applies the same change to each club's own values, keeping the rest", () => {
    const change = checkChange({ set: { "checkin.overdueHours": 4 }, reset: ["checkin.rememberDays"] });
    const clubA = applyChange({ "checkin.rememberDays": 30, "checkin.autoClose": true }, change);
    const clubB = applyChange({}, change);
    expect(clubA).toEqual({ "checkin.overdueHours": 4, "checkin.autoClose": true });
    expect(clubB).toEqual({ "checkin.overdueHours": 4 });
  });

  it("refuses a change that leaves any club inconsistent", () => {
    const change = checkChange({ set: { "registration.ageMax": 30 }, reset: [] });
    expect(problemsFor({}, applyChange({}, change))).toEqual([]);
    expect(problemsFor({}, applyChange({ "registration.ageMin": 40 }, change))).toHaveLength(1);
  });
});

describe("billing", () => {
  it("adds GST on top, or takes it out of an inclusive price", () => {
    expect(invoiceTotals({ price: "1000", discount: "100", taxEnabled: true, taxRate: 18, taxInclusive: false })).toEqual({ subtotal: "1000.00", discount: "100.00", taxRate: "18.00", taxAmount: "162.00", total: "1062.00" });
    expect(invoiceTotals({ price: "1180", discount: "0", taxEnabled: true, taxRate: 18, taxInclusive: true })).toMatchObject({ taxAmount: "180.00", total: "1180.00" });
    expect(invoiceTotals({ price: "250", discount: "999", taxEnabled: false, taxRate: 18, taxInclusive: false })).toMatchObject({ discount: "250.00", total: "0.00", taxRate: "0.00" });
  });

  it("knows paid, partial, pending, closed and void", () => {
    expect(paymentStatus({ status: "issued", total: "100", amountPaid: "100", writtenOff: "0" })).toBe("paid");
    expect(paymentStatus({ status: "issued", total: "100", amountPaid: "40", writtenOff: "0" })).toBe("partial");
    expect(paymentStatus({ status: "issued", total: "100", amountPaid: "0", writtenOff: "0" })).toBe("pending");
    expect(paymentStatus({ status: "void", total: "100", amountPaid: "0", writtenOff: "0" })).toBe("void");
    // A refund that is not owed again, or a cancelled package's balance: closed, nothing due.
    expect(paymentStatus({ status: "issued", total: "100", amountPaid: "40", writtenOff: "60" })).toBe("closed");
    expect(paymentStatus({ status: "issued", total: "100", amountPaid: "40", writtenOff: "20" })).toBe("partial");
    expect(balanceDue({ total: "100", amountPaid: "40.50", writtenOff: "0" })).toBe("59.50");
    expect(balanceDue({ total: "100", amountPaid: "40", writtenOff: "60" })).toBe("0.00");
    expect(balanceDue({ total: "100", amountPaid: "40", writtenOff: "10" })).toBe("50.00");
  });

  it("has no package activation setting: a package starts when sold (bug fix 3)", () => {
    expect(RULE_KEYS).not.toContain("billing.activation");
    expect(RULE_KEYS).not.toContain("billing.activationPercent");
    // A club that saved the old setting keeps working: the key is dropped.
    expect(cleanOverrides({ "billing.activation": "full", "billing.activationPercent": 50 })).toEqual({});
  });

  it("says how a member heard about the club, in English and Hindi", () => {
    for (const key of HEARD_FROM) expect(HEARD_FROM_LABELS[key].en && HEARD_FROM_LABELS[key].hi).toBeTruthy();
    expect(isHeardFrom("friend")).toBe(true);
    expect(isHeardFrom("billboard")).toBe(false);
    expect(heardFromText("friend", "Asha Rao")).toBe("A friend or member told me (Asha Rao)");
    expect(heardFromText("social", null)).toBe("Social media (Instagram, Facebook, WhatsApp)");
    expect(heardFromText(null, "Asha Rao")).toBe("Referred by Asha Rao"); // registered before the question
    expect(heardFromText(null, null)).toBeNull();
  });

  it("limits a member to one visit a day unless the club turns it off", () => {
    expect(RULE_DEFAULTS["checkin.oncePerDay"]).toBe(true);
    expect(checkRuleValue("checkin.oncePerDay", "off")).toEqual({ ok: true, value: false });
  });

  it("numbers invoices per Indian financial year", () => {
    expect(financialYear("2026-04-01")).toBe("2026-27");
    expect(financialYear("2027-03-31")).toBe("2026-27");
    expect(formatInvoiceNumber("", "gl-indiranagar", "2026-27", 7)).toBe("GLI/2026-27/000007");
    expect(formatInvoiceNumber("NC", "x", "2026-27", 12)).toBe("NC/2026-27/000012");
  });

  it("plans a package's dates from the start date chosen at sale", () => {
    const today = "2026-12-11";
    const base = { today, validityDays: 30, rule: "after_current" };
    const running = { id: "run", startsOn: "2026-12-01", endsOn: "2026-12-30" };
    const ok = (r: ReturnType<typeof planPackageStart>) => {
      if (!r.ok) throw new Error(`refused: ${r.refusal.reason}`);
      return r.plan;
    };

    // No package yet: today, or any chosen date; validity counts from it.
    expect(ok(planPackageStart({ ...base, active: [] }))).toEqual({ startsOn: today, endsOn: "2027-01-09", running: null });
    expect(ok(planPackageStart({ ...base, requested: "2026-12-15", active: [] }))).toEqual({ startsOn: "2026-12-15", endsOn: "2027-01-13", running: null });
    // Back-dated (a membership entered late) is fine while it is still valid today...
    expect(ok(planPackageStart({ ...base, requested: "2026-12-01", active: [] })).endsOn).toBe("2026-12-30");
    // ...but not once it would already have ended.
    expect(planPackageStart({ ...base, requested: "2026-11-01", active: [] })).toEqual({ ok: false, refusal: { reason: "ended", endsOn: "2026-11-30" } });
    expect(planPackageStart({ ...base, requested: "2028-01-01", active: [] })).toMatchObject({ ok: false, refusal: { reason: "too_far" } });

    // Without a chosen date the renewal rule decides, as before.
    expect(ok(planPackageStart({ ...base, active: [running] }))).toEqual({ startsOn: "2026-12-31", endsOn: "2027-01-29", running: null });
    expect(ok(planPackageStart({ ...base, rule: "immediately", active: [running] })).running).toEqual({ id: "run", action: "replace_now" });

    // With a running package: after it, nothing changes; today or earlier replaces it now;
    // a later date inside it shortens it to the day before.
    expect(ok(planPackageStart({ ...base, requested: "2026-12-31", active: [running] })).running).toBeNull();
    expect(ok(planPackageStart({ ...base, requested: today, active: [running] })).running).toEqual({ id: "run", action: "replace_now" });
    expect(ok(planPackageStart({ ...base, requested: "2026-12-05", active: [running] })).running).toEqual({ id: "run", action: "replace_now" });
    expect(ok(planPackageStart({ ...base, requested: "2026-12-20", active: [running] })).running).toEqual({ id: "run", action: "shorten", endsOn: "2026-12-19" });

    // A package that has not started yet may not be overlapped; ended ones are ignored.
    const upcoming = { id: "next", startsOn: "2026-12-31", endsOn: "2027-01-29" };
    expect(planPackageStart({ ...base, requested: "2027-01-10", active: [running, upcoming] })).toEqual({
      ok: false,
      refusal: { reason: "overlap", other: { startsOn: "2026-12-31", endsOn: "2027-01-29" } },
    });
    expect(ok(planPackageStart({ ...base, requested: "2027-01-30", active: [running, upcoming] })).running).toBeNull();
    expect(ok(planPackageStart({ ...base, requested: today, active: [{ id: "old", startsOn: "2026-10-01", endsOn: "2026-10-30" }] })).running).toBeNull();
  });

  it("starts renewals and carries visits by the club's rules", () => {
    expect(renewalStart({ today: "2026-12-09", currentEndsOn: "2026-12-20", rule: "after_current" })).toBe("2026-12-21");
    expect(renewalStart({ today: "2026-12-09", currentEndsOn: "2026-12-20", rule: "today" })).toBe("2026-12-09");
    expect(renewalStart({ today: "2026-12-09", currentEndsOn: "2026-12-01", rule: "after_current" })).toBe("2026-12-09");
    expect(packageEndsOn("2026-12-01", 30)).toBe("2026-12-30");
    expect(carryOverVisits({ remaining: 3, expired: false, rule: "carry", max: 2 })).toBe(3);
    expect(carryOverVisits({ remaining: 3, expired: false, rule: "carry_up_to", max: 2 })).toBe(2);
    expect(carryOverVisits({ remaining: 3, expired: false, rule: "lose", max: 2 })).toBe(0);
    expect(carryOverVisits({ remaining: 3, expired: true, rule: "carry", max: 2 })).toBe(0);
    expect(discountPercent("1000", "105")).toBe(10.5);
  });
});

describe("check-in", () => {
  const sub = (over: Partial<Parameters<typeof visitsRemaining>[0] & { id: string; status: string; startsOn: string | null; endsOn: string | null }> = {}) => ({
    id: "s1", status: "active", startsOn: "2026-12-01", endsOn: "2026-12-30", visitsAllocated: 6, visitsConsumed: 2, visitsReserved: 1, ...over,
  });

  it("uses the package that ends first, among usable ones", () => {
    const a = sub({ id: "a", endsOn: "2026-12-25" });
    const b = sub({ id: "b", endsOn: "2026-12-15" });
    const used = sub({ id: "c", endsOn: "2026-12-10", visitsConsumed: 6, visitsReserved: 0 });
    const future = sub({ id: "d", startsOn: "2026-12-20", endsOn: "2026-12-12" });
    expect(pickSubscription([a, b, used, future], "2026-12-09")?.id).toBe("b");
    expect(visitsRemaining(a)).toBe(3);
  });

  it("decides covered, to bill or refuse by the rule", () => {
    expect(decideCheckIn({ usable: { id: "x" }, noPackageRule: "reception", byReception: false })).toEqual({ kind: "covered", subscriptionId: "x" });
    expect(decideCheckIn({ usable: null, noPackageRule: "reception", byReception: false })).toEqual({ kind: "refuse", reason: "no_package" });
    expect(decideCheckIn({ usable: null, noPackageRule: "bill_single", byReception: false })).toEqual({ kind: "to_bill" });
    expect(decideCheckIn({ usable: null, noPackageRule: "reception", byReception: true })).toEqual({ kind: "to_bill" });
  });

  it("flags overdue visits and formats durations", () => {
    const now = new Date("2026-12-09T12:00:00Z");
    expect(isOverdue(new Date("2026-12-09T08:59:00Z"), 3, now)).toBe(true);
    expect(isOverdue(new Date("2026-12-09T09:30:00Z"), 3, now)).toBe(false);
    expect(formatDuration(40)).toBe("40 min");
    expect(formatDuration(85)).toBe("1 h 25 min");
    expect(formatDuration(120)).toBe("2 h");
  });

  it("alerts for expiry and low visits", () => {
    const daysUntil = (d: string) => daysBetween("2026-12-09", d);
    expect(memberAlerts({ sub: null, today: "2026-12-09", expiryDays: 3, lowVisits: 1, daysUntil })).toEqual([{ kind: "no_package", text: "No active package" }]);
    expect(memberAlerts({ sub: sub({ endsOn: "2026-12-10", visitsConsumed: 5, visitsReserved: 0 }), today: "2026-12-09", expiryDays: 3, lowVisits: 1, daysUntil }).map((a) => a.text)).toEqual(["Package ends tomorrow", "1 visit left"]);
    expect(memberAlerts({ sub: sub({ endsOn: "2026-12-01" }), today: "2026-12-09", expiryDays: 3, lowVisits: 1, daysUntil }).map((a) => a.kind)).toEqual(["expired"]);
  });

  it("accepts the reception code for this window and the previous one only", () => {
    const at = 1_800_000_030_000;
    const code = checkinCode("club-secret", 60, at);
    expect(code).toMatch(/^\d{4}$/);
    expect(verifyCheckinCode("club-secret", 60, code, at)).toBe(true);
    expect(verifyCheckinCode("club-secret", 60, code, at + 60_000)).toBe(true); // just changed
    expect(verifyCheckinCode("club-secret", 60, code, at + 120_000)).toBe(false);
    expect(verifyCheckinCode("other-secret", 60, code, at)).toBe(code === checkinCode("other-secret", 60, at));
    expect(verifyCheckinCode("club-secret", 60, "12", at)).toBe(false);
    expect(secondsLeft(60, at)).toBe(30);
  });
});

describe("members and registration", () => {
  it("formats member codes from the prefix rule or the club code", () => {
    expect(formatMemberCode("", "gl-koramangala", 7, 5)).toBe("GLK-00007");
    expect(formatMemberCode("", "nuva-anna-nagar", 7, 5)).toBe("NUVAAN-00007");
    expect(formatMemberCode("", "koramangala", 7, 5)).toBe("KORAMA-00007");
    expect(formatMemberCode("nc", "x", 42, 4)).toBe("NC-0042");
  });

  it("ages a told age forward", () => {
    expect(ageToday({ age: 30, ageRecordedOn: "2024-12-10" }, "2026-12-09")).toBe(31);
    expect(ageToday({ age: 30, ageRecordedOn: "2024-12-09" }, "2026-12-09")).toBe(32);
    expect(ageToday({ age: null, ageRecordedOn: null }, "2026-12-09")).toBeNull();
  });

  it("checks registration fields against the club's rules", () => {
    expect(registrationProblems({ fullName: "Asha Rao", age: 34, weightKg: 62 }, RULE_DEFAULTS)).toEqual({});
    expect(Object.keys(registrationProblems({ fullName: "A", age: null, weightKg: 700 }, RULE_DEFAULTS)).sort()).toEqual(["age", "fullName", "weightKg"]);
    expect(registrationProblems({ fullName: "Asha Rao", age: null, weightKg: null }, { ...RULE_DEFAULTS, "registration.ageRequired": false, "registration.weightRequired": false })).toEqual({});
  });

  it("normalises Indian mobiles, masks them and builds click-to-chat links", () => {
    expect(normalizeMobile("98450 12345")).toBe("919845012345");
    expect(normalizeMobile("+91 98450-12345")).toBe("919845012345");
    expect(normalizeMobile("09845012345")).toBe("919845012345");
    expect(normalizeMobile("12345")).toBeNull();
    expect(normalizeMobile("911234567890")).toBeNull(); // Indian mobiles start 6-9
    expect(formatMobile("919845012345")).toBe("+91 98450 12345");
    expect(maskMobile("919845012345")).toBe("+91 •••••• 2345");
    expect(maskName("Priya Sharma")).toBe("Pr••• S.");
    expect(whatsappLink("919845012345", "Hi there")).toBe("https://wa.me/919845012345?text=Hi%20there");
  });
});

describe("nutrition categories", () => {
  const ranges: ReferenceRange[] = DEFAULT_RANGES.map((r, i) => ({ id: `r${i}`, version: 1, ...r }) as ReferenceRange);

  it("computes BMI", () => {
    expect(bmi(70, 175)).toBeCloseTo(22.9, 1);
  });

  it("uses WHO BMI cut-offs by default", () => {
    const range = findRange(ranges, "bmi", "female", 30);
    expect(categorize(18.4, range)).toBe("low");
    expect(categorize(22, range)).toBe("normal");
    expect(categorize(27, range)).toBe("high");
    expect(categorize(31, range)).toBe("very_high");
    expect(categorize(22, null)).toBe("not_assessed");
  });

  it("prefers a sex-specific range over 'any'", () => {
    const waistMale = findRange(ranges, "waistCm", "male", 40);
    const waistFemale = findRange(ranges, "waistCm", "female", 40);
    expect(waistMale?.sex).toBe("male");
    expect(waistFemale?.sex).toBe("female");
    expect(Number(waistFemale?.high)).toBeLessThan(Number(waistMale?.high));
  });

  it("freezes the range used next to each value", () => {
    const ind = buildIndicators({ bmi: 24, waistCm: 95, weightKg: 70 }, ranges, "male", 40);
    expect(ind.bmi.category).toBe("normal");
    expect(ind.bmi.rangeId).toBeTruthy();
    expect(ind.weightKg.category).toBe("not_assessed");
  });
});

describe("report email", async () => {
  const { reportEmail } = await import("@/features/nutrition/report-email");
  it("escapes member and club names in the HTML and keeps the link", () => {
    const mail = reportEmail({ to: "a@example.com", firstName: "<b>Asha</b>", clubName: "Fit & Co", url: "https://club.example/r/abc", expiresAt: new Date("2027-01-10T00:00:00Z"), verify: true });
    expect(mail.html).not.toContain("<b>Asha</b>");
    expect(mail.html).toContain("&lt;b&gt;Asha&lt;/b&gt;");
    expect(mail.html).toContain("FIT &amp; CO");
    expect(mail.text).toContain("https://club.example/r/abc");
    expect(mail.text).toContain("last 4 digits");
    expect(mail.subject).toBe("Your nutrition report from Fit & Co");
  });
});
