// Super Admin gaps (B7): NuvaLyf subscription state, billing periods, plan
// limits and plan-change diffs, the support contact, the invite email and the
// operator two-step setting.
import { describe, expect, it } from "vitest";
import {
  addMonthsToDateString,
  needsRenewalReminder,
  nextBillingPeriod,
  organizationsOverLimits,
  paidUntilAfter,
  planChangeDiff,
  planLimitProblems,
  subscriptionLabel,
  subscriptionState,
} from "@/features/platform/subscription-rules";
import { supportContact, supportSentence, suspendedMessage } from "@/features/platform/support-contact";
import { adminInviteEmail } from "@/features/platform/invite-email";
import { operatorTwoStepRequired } from "@/features/auth/mfa";
import { parsePlatformAuditFilter } from "@/features/platform/platform-audit.service";

const base = { status: "active", readOnly: false, trialEndsOn: null, paidUntil: null };

describe("subscription state", () => {
  it("is untracked with neither trial nor payment", () => {
    expect(subscriptionState(base, "2026-12-11")).toEqual({ kind: "untracked" });
    expect(needsRenewalReminder({ kind: "untracked" })).toBe(false);
  });

  it("counts trial days left and flags the last week", () => {
    const s = subscriptionState({ ...base, trialEndsOn: "2026-12-15" }, "2026-12-11");
    expect(s).toEqual({ kind: "trial", endsOn: "2026-12-15", daysLeft: 4 });
    expect(needsRenewalReminder(s)).toBe(true);
    expect(needsRenewalReminder(subscriptionState({ ...base, trialEndsOn: "2027-01-30" }, "2026-12-11"))).toBe(false);
    expect(subscriptionLabel(s).tone).toBe("warning");
  });

  it("marks an ended trial and an overdue payment", () => {
    expect(subscriptionState({ ...base, trialEndsOn: "2026-12-01" }, "2026-12-11")).toEqual({ kind: "trial_ended", endedOn: "2026-12-01", days: 10 });
    expect(subscriptionState({ ...base, paidUntil: "2026-12-09" }, "2026-12-11")).toEqual({ kind: "overdue", since: "2026-12-10", days: 2 });
  });

  it("a payment wins over a trial; suspension and read-only win over both", () => {
    expect(subscriptionState({ ...base, trialEndsOn: "2026-12-01", paidUntil: "2027-01-31" }, "2026-12-11").kind).toBe("paid");
    expect(subscriptionState({ ...base, paidUntil: "2027-01-31", readOnly: true }, "2026-12-11").kind).toBe("read_only");
    expect(subscriptionState({ ...base, status: "suspended", readOnly: true }, "2026-12-11").kind).toBe("suspended");
  });
});

describe("billing periods", () => {
  it("adds months, clamping to the month's last day", () => {
    expect(addMonthsToDateString("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDateString("2028-01-31", 1)).toBe("2028-02-29");
    expect(addMonthsToDateString("2026-11-15", 3)).toBe("2027-02-15");
    expect(addMonthsToDateString("2026-12-01", 12)).toBe("2027-12-01");
  });

  it("starts the next period the day after the paid-up date, or today when lapsed", () => {
    expect(nextBillingPeriod("2026-12-31", "monthly", "2026-12-11")).toEqual({ from: "2027-01-01", to: "2027-01-31" });
    expect(nextBillingPeriod("2026-11-30", "quarterly", "2026-12-11")).toEqual({ from: "2026-12-11", to: "2027-03-10" });
    expect(nextBillingPeriod(null, null, "2026-12-11")).toEqual({ from: "2026-12-11", to: "2027-01-10" });
    expect(nextBillingPeriod(null, "yearly", "2026-12-11")).toEqual({ from: "2026-12-11", to: "2027-12-10" });
  });

  it("never moves the paid-up date backwards", () => {
    expect(paidUntilAfter("2027-03-31", "2027-01-31")).toBe("2027-03-31");
    expect(paidUntilAfter("2026-12-31", "2027-01-31")).toBe("2027-01-31");
    expect(paidUntilAfter(null, "2027-01-31")).toBe("2027-01-31");
  });
});

describe("plan limits", () => {
  it("names what is over the limits", () => {
    expect(planLimitProblems({ maxClubs: 2, maxAdmins: 3 }, { clubs: 2, admins: 3 })).toEqual([]);
    expect(planLimitProblems({ maxClubs: 2, maxAdmins: null }, { clubs: 3, admins: 50 })).toEqual(["3 clubs, the plan allows 2"]);
    expect(planLimitProblems({ maxClubs: null, maxAdmins: 1 }, { clubs: 9, admins: 2 })).toEqual(["2 active admin users, the plan allows 1"]);
  });

  it("lists organisations a lower plan limit would leave over it", () => {
    const over = organizationsOverLimits({ maxClubs: 1, maxAdmins: 2 }, [
      { name: "Fits", clubs: 1, admins: 2 },
      { name: "Too big", clubs: 2, admins: 1 },
    ]);
    expect(over).toEqual(["Too big: 2 clubs, the plan allows 1"]);
  });

  it("shows modules lost and gained on a plan change", () => {
    const current = { id: "a", name: "Pro", modules: ["nutrition", "reports"], maxClubs: null, maxAdmins: null };
    const next = { id: "b", name: "Basic", modules: ["reports"], maxClubs: 1, maxAdmins: null };
    expect(planChangeDiff(current, next, { clubs: 2, admins: 1 })).toEqual({ modulesLost: ["nutrition"], modulesGained: [], problems: ["2 clubs, the plan allows 1"] });
    expect(planChangeDiff(null, next, { clubs: 1, admins: 1 })).toEqual({ modulesLost: [], modulesGained: ["reports"], problems: [] });
  });
});

describe("support contact and invite email", () => {
  it("reads public contact details and ignores malformed ones", () => {
    expect(supportContact({ NUVALYF_SUPPORT_EMAIL: "help@nuvalyf.com", NUVALYF_SUPPORT_PHONE: "+91 98450 00000" })).toEqual({ email: "help@nuvalyf.com", phone: "+91 98450 00000" });
    expect(supportContact({ NUVALYF_SUPPORT_EMAIL: "not an email", NUVALYF_SUPPORT_PHONE: "<b>" })).toEqual({ email: null, phone: null });
    expect(supportSentence({ email: null, phone: null })).toBe("Contact NuvaLyf support.");
    expect(suspendedMessage({ email: "help@nuvalyf.com", phone: null })).toBe("Your organisation's account is suspended. Contact NuvaLyf support at help@nuvalyf.com.");
  });

  it("never contains a password and escapes names", () => {
    const mail = adminInviteEmail({ name: "<Asha> Rao", email: "asha@x.test", organizationName: "A & B", signInUrl: "https://app.test/admin/login", support: { email: null, phone: null } });
    expect(mail.html).toContain("&lt;Asha&gt;");
    expect(mail.html).toContain("A &amp; B");
    expect(mail.text).toContain("https://app.test/admin/login");
    expect(mail.text.toLowerCase()).not.toMatch(/password:/);
  });
});

describe("operator two-step", () => {
  it("is required unless switched off explicitly", () => {
    expect(operatorTwoStepRequired(undefined)).toBe(true);
    expect(operatorTwoStepRequired("")).toBe(true);
    expect(operatorTwoStepRequired("true")).toBe(true);
    expect(operatorTwoStepRequired("FALSE")).toBe(false);
  });
});

describe("audit filter", () => {
  it("keeps only well-formed values", () => {
    expect(
      parsePlatformAuditFilter({ action: "PLAN_UPDATED", operator: "not-a-uuid", target: "organization", outcome: "denied", from: "2026-12-01", to: "2026-13-01", q: "  nuva  " }),
    ).toEqual({ action: "PLAN_UPDATED", operatorId: undefined, targetType: "organization", outcome: "denied", q: "nuva", from: "2026-12-01", to: undefined });
    expect(parsePlatformAuditFilter({ action: "drop table" }).action).toBeUndefined();
  });
});
