// Rules added by the product-gap fixes (docs/club/PRODUCT-GAPS.md): forgotten
// check-outs, opening hours, holds, refunds and GST invoice details.
import { describe, expect, it } from "vitest";
import { checkRuleSet, RULE_DEFAULTS, type RuleValues } from "@/lib/club-rules/registry";
import { isPaused, isUsable, openedOnEarlierDay, pickSubscription, staleCloseInstant, withinHours } from "@/features/attendance/visit-rules";
import { amountInWords, gstSplit, numberInWords, placeOfSupply, proRataRefund } from "@/features/billing/billing-rules";

const IST = "Asia/Kolkata";

describe("forgotten check-outs", () => {
  it("tells a visit from an earlier club day from today's", () => {
    // 10 Dec 2026, 19:00 IST = 13:30 UTC.
    const lastEvening = new Date("2026-12-10T13:30:00Z");
    expect(openedOnEarlierDay(lastEvening, "2026-12-11", IST)).toBe(true);
    expect(openedOnEarlierDay(lastEvening, "2026-12-10", IST)).toBe(false);
    // 11 Dec 2026, 00:30 IST is still 10 Dec in UTC: the club's day decides.
    expect(openedOnEarlierDay(new Date("2026-12-10T19:00:00Z"), "2026-12-11", IST)).toBe(false);
  });

  it("closes a stale visit at that day's closing time, never before the check-in", () => {
    const checkIn = new Date("2026-12-10T13:30:00Z"); // 19:00 IST
    expect(staleCloseInstant(checkIn, "22:00", IST).toISOString()).toBe("2026-12-10T16:30:00.000Z");
    // Opened after closing: the end of that day.
    const late = new Date("2026-12-10T17:00:00Z"); // 22:30 IST
    expect(staleCloseInstant(late, "22:00", IST).toISOString()).toBe("2026-12-10T18:29:00.000Z");
    // No valid closing time: also the end of that day.
    expect(staleCloseInstant(checkIn, "bad", IST).toISOString()).toBe("2026-12-10T18:29:00.000Z");
  });
});

describe("opening hours", () => {
  it("checks a time against opening and closing", () => {
    expect(withinHours("05:00", "05:00", "22:00")).toBe(true);
    expect(withinHours("21:59", "05:00", "22:00")).toBe(true);
    expect(withinHours("22:00", "05:00", "22:00")).toBe(false);
    expect(withinHours("04:59", "05:00", "22:00")).toBe(false);
    // Spanning midnight.
    expect(withinHours("23:30", "18:00", "02:00")).toBe(true);
    expect(withinHours("01:00", "18:00", "02:00")).toBe(true);
    expect(withinHours("03:00", "18:00", "02:00")).toBe(false);
  });
});

describe("package holds", () => {
  const sub = { id: "a", status: "active", startsOn: "2026-12-01", endsOn: "2026-12-30", visitsAllocated: 10, visitsConsumed: 2, visitsReserved: 0, pausedFrom: "2026-12-10", pausedUntil: "2026-12-14" };
  it("gives no visits during a hold", () => {
    expect(isPaused(sub, "2026-12-09")).toBe(false);
    expect(isPaused(sub, "2026-12-10")).toBe(true);
    expect(isPaused(sub, "2026-12-14")).toBe(true);
    expect(isPaused(sub, "2026-12-15")).toBe(false);
    expect(isUsable(sub, "2026-12-12")).toBe(false);
    expect(isUsable(sub, "2026-12-15")).toBe(true);
    expect(pickSubscription([sub], "2026-12-12")).toBeNull();
  });
});

describe("cancelling a package", () => {
  it("refunds the paid share of unused paid visits; used visits count against paid ones first", () => {
    expect(proRataRefund({ paid: "2500", paidVisits: 10, consumed: 4 })).toBe("1500.00");
    expect(proRataRefund({ paid: "2500", paidVisits: 10, consumed: 0 })).toBe("2500.00");
    expect(proRataRefund({ paid: "2500", paidVisits: 10, consumed: 12 })).toBe("0.00");
    // Part-paid: only what was paid is shared out.
    expect(proRataRefund({ paid: "1000", paidVisits: 10, consumed: 5 })).toBe("500.00");
    expect(proRataRefund({ paid: "0", paidVisits: 10, consumed: 0 })).toBe("0.00");
    // Rounds down to the paisa.
    expect(proRataRefund({ paid: "100", paidVisits: 3, consumed: 1 })).toBe("66.66");
  });
});

describe("GST invoice details", () => {
  it("splits GST into central and state halves that add back up", () => {
    expect(gstSplit("180.00")).toEqual({ cgst: "90.00", sgst: "90.00" });
    expect(gstSplit("0.03")).toEqual({ cgst: "0.02", sgst: "0.01" });
  });

  it("reads the place of supply from the GSTIN", () => {
    expect(placeOfSupply("29ABCDE1234F1Z5")).toBe("29 - Karnataka");
    expect(placeOfSupply("33ABCDE1234F1Z5")).toBe("33 - Tamil Nadu");
    expect(placeOfSupply("")).toBeNull();
    expect(placeOfSupply("99ABCDE1234F1Z5")).toBeNull();
  });

  it("writes amounts in words, Indian style", () => {
    expect(numberInWords(0)).toBe("Zero");
    expect(numberInWords(15)).toBe("Fifteen");
    expect(numberInWords(250)).toBe("Two Hundred Fifty");
    expect(numberInWords(1500)).toBe("One Thousand Five Hundred");
    expect(numberInWords(150000)).toBe("One Lakh Fifty Thousand");
    expect(numberInWords(12345678)).toBe("One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight");
    expect(amountInWords("2500.00")).toBe("Rupees Two Thousand Five Hundred Only");
    expect(amountInWords("1062.50")).toBe("Rupees One Thousand Sixty Two and Fifty Paise Only");
  });
});

describe("rule cross-checks", () => {
  const set = (over: Partial<RuleValues>) => ({ ...RULE_DEFAULTS, ...over }) as RuleValues;
  it("needs a GSTIN before GST is charged", () => {
    expect(checkRuleSet(set({ "billing.taxEnabled": true }))).toContain("Enter the GSTIN before turning GST on: a GST invoice must show it.");
    expect(checkRuleSet(set({ "billing.taxEnabled": true, "billing.gstin": "29ABCDE1234F1Z5" }))).toEqual([]);
  });
  it("keeps opening before closing, free first visits possible, and UPI IDs well formed", () => {
    expect(checkRuleSet(set({ "checkin.openingTime": "23:00" }))).toContain("Opening time must be before the closing time.");
    expect(checkRuleSet(set({ "checkin.firstVisit": "free_trial", "checkin.freeTrials": 0 })).length).toBe(1);
    expect(checkRuleSet(set({ "billing.upiId": "club@okicici" }))).toEqual([]);
    expect(checkRuleSet(set({ "billing.upiId": "not a upi" }))).toContain("UPI ID must look like name@bank.");
  });
  it("defaults to adults only", () => {
    expect(RULE_DEFAULTS["registration.ageMin"]).toBe(18);
  });
});
