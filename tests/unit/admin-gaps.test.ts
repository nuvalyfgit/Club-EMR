// Admin panel gap fixes (batch B6): pure rules behind permissions, settings
// history and warnings, the logo check, audit throttling, per-currency
// totals, week/month periods and password-reset tokens.
import { describe, expect, it } from "vitest";
import { ADMIN_PERMISSIONS, cleanAdminPermissions, hasAdminPermission, ownerOnlyRuleKeys, resolveAdminPermissions } from "@/lib/access/admin-permissions";
import { checkLogoDataUrl, LOGO_MAX_BYTES } from "@/features/settings/logo";
import { changesFromDetails, describeStored, ruleChangeDetails, ruleChanges, ruleWarnings } from "@/features/admin/rule-history";
import { auditViewDue, AUDIT_VIEW_THROTTLE_MINUTES } from "@/features/admin/audit-throttle";
import { formatByCurrency, sumByCurrency } from "@/features/admin/money-by-currency";
import { monthToDate, weekStartOf } from "@/features/admin/week";
import { hashResetToken, isResetTokenShape } from "@/features/admin/admin-password-reset.service";
import { RULE_DEFAULTS, RULES, resolveRules } from "@/lib/club-rules/registry";

describe("admin permission sets (RP-1)", () => {
  it("gives an owner every set, whatever is stored", () => {
    expect([...resolveAdminPermissions(true, [])]).toEqual([...ADMIN_PERMISSIONS]);
  });
  it("keeps only known sets for other admins", () => {
    expect([...resolveAdminPermissions(false, ["finance", "nope", 3, "staff"])]).toEqual(["finance", "staff"]);
    expect(resolveAdminPermissions(false, "finance").size).toBe(0);
  });
  it("cleans a submitted list into a fixed order without duplicates", () => {
    expect(cleanAdminPermissions(["staff", "finance", "staff", "x"])).toEqual(["finance", "staff"]);
  });
  it("checks a set, and treats a missing set as none", () => {
    expect(hasAdminPermission({ isOwner: false, permissions: new Set(["packages"] as const) }, "packages")).toBe(true);
    expect(hasAdminPermission({ isOwner: false, permissions: new Set(["packages"] as const) }, "finance")).toBe(false);
    expect(hasAdminPermission({ isOwner: false }, "finance")).toBe(false);
    expect(hasAdminPermission({ isOwner: true }, "finance")).toBe(true);
  });
  it("marks GST and numbering rules as owner-only", () => {
    expect(ownerOnlyRuleKeys(["billing.taxRate", "alerts.lowVisits", "billing.invoicePrefix"])).toEqual(["billing.taxRate", "billing.invoicePrefix"]);
  });
  it("lists owner-only rules that exist in the registry", () => {
    for (const key of ownerOnlyRuleKeys(Object.keys(RULES))) expect(key in RULES).toBe(true);
    expect("billing.refundOwnerAbove" in RULES).toBe(true);
    expect("registration.purgeRejectedDays" in RULES).toBe(true);
  });
});

describe("club logo upload (XC-3)", () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString("base64");
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0]).toString("base64");

  it("accepts a real PNG", () => {
    expect(checkLogoDataUrl(`data:image/png;base64,${png}`)).toEqual({ ok: true, dataUrl: `data:image/png;base64,${png}` });
  });
  it("re-labels a file with the type its bytes really are", () => {
    const r = checkLogoDataUrl(`data:image/png;base64,${jpeg}`);
    expect(r.ok && r.dataUrl.startsWith("data:image/jpeg;")).toBe(true);
  });
  it("refuses SVG, other types and bytes that are not an image", () => {
    expect(checkLogoDataUrl("data:image/svg+xml;base64,PHN2Zz4=").ok).toBe(false);
    expect(checkLogoDataUrl(`data:image/png;base64,${Buffer.from("<script>").toString("base64")}`).ok).toBe(false);
    expect(checkLogoDataUrl("https://example.com/logo.png").ok).toBe(false);
  });
  it("refuses a file over the size limit", () => {
    const big = Buffer.alloc(LOGO_MAX_BYTES + 1);
    big.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(checkLogoDataUrl(`data:image/png;base64,${big.toString("base64")}`).ok).toBe(false);
  });
});

describe("settings history and warnings (SC-6, AD-5)", () => {
  it("records each changed key with its value before and after", () => {
    const changes = ruleChanges({ "alerts.lowVisits": 2, "alerts.noShowDays": 3 }, { "alerts.lowVisits": 4 });
    expect(changes.map((c) => [c.key, c.from, c.to])).toEqual(
      [
        ["alerts.lowVisits", 2, 4],
        ["alerts.noShowDays", 3, null],
      ].sort((a, b) => RULES[a[0] as "alerts.lowVisits"].label.localeCompare(RULES[b[0] as "alerts.lowVisits"].label)),
    );
    expect(ruleChanges({ "alerts.lowVisits": 2 }, { "alerts.lowVisits": 2 })).toEqual([]);
  });
  it("reads changes back from audit details, and older rows as null", () => {
    const details = ruleChangeDetails(ruleChanges({}, { "alerts.lowVisits": 5 }));
    expect(changesFromDetails(details)?.[0]).toMatchObject({ key: "alerts.lowVisits", from: null, to: 5 });
    expect(changesFromDetails({ changed: ["Low visits alert"] })).toBeNull();
    expect(describeStored("alerts.lowVisits", null)).toMatch(/Not set/);
  });
  it("warns about risky combinations", () => {
    const open = resolveRules({}, { "registration.requireSiteCode": false, "registration.approval": "automatic", "sharing.verify": "none" });
    const warnings = ruleWarnings(open, RULE_DEFAULTS);
    expect(warnings.some((w) => /QR link/.test(w))).toBe(true);
    expect(warnings.some((w) => /report link/.test(w))).toBe(true);
  });
  it("warns when the invoice prefix changes", () => {
    const before = resolveRules({}, {});
    const after = resolveRules({}, { "billing.invoicePrefix": before["billing.invoicePrefix"] === "ZZ" ? "YY" : "ZZ" });
    expect(ruleWarnings(after, before).some((w) => /invoice prefix/i.test(w))).toBe(true);
    expect(ruleWarnings(before, before).some((w) => /invoice prefix/i.test(w))).toBe(false);
  });
});

describe("audit view throttle (XC-7)", () => {
  const now = new Date("2026-12-11T10:00:00Z");
  it("records the first view and one per window", () => {
    expect(auditViewDue(null, now)).toBe(true);
    expect(auditViewDue(new Date(now.getTime() - 60_000), now)).toBe(false);
    expect(auditViewDue(new Date(now.getTime() - AUDIT_VIEW_THROTTLE_MINUTES * 60_000), now)).toBe(true);
  });
});

describe("totals across clubs (AD-13)", () => {
  it("never adds amounts in different currencies", () => {
    expect(sumByCurrency([{ currency: "INR", amount: "100.50" }, { currency: "AED", amount: "10" }, { currency: "INR", amount: "0.50" }])).toEqual([
      { currency: "INR", amount: "101.00" },
      { currency: "AED", amount: "10.00" },
    ]);
    expect(formatByCurrency([{ currency: "INR", amount: "5" }, { currency: "AED", amount: "1" }])).toContain(" · ");
    expect(formatByCurrency([])).toMatch(/0/);
  });
});

describe("report periods (AD-6, AD-13)", () => {
  it("starts the week on the club's chosen day", () => {
    // 2026-12-11 is a Friday.
    expect(weekStartOf("2026-12-11", "monday")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-11", "sunday")).toBe("2026-12-06");
    expect(weekStartOf("2026-12-07", "monday")).toBe("2026-12-07");
    expect(weekStartOf("2026-12-06", "sunday")).toBe("2026-12-06");
  });
  it("compares month to date with the same days last month", () => {
    expect(monthToDate("2026-12-11")).toEqual({ from: "2026-12-01", to: "2026-12-11", prevFrom: "2026-11-01", prevTo: "2026-11-11" });
    expect(monthToDate("2027-03-31")).toMatchObject({ prevFrom: "2027-02-01", prevTo: "2027-02-28" });
    expect(monthToDate("2027-01-15")).toMatchObject({ prevFrom: "2026-12-01", prevTo: "2026-12-15" });
  });
});

describe("admin password reset tokens (AD-16)", () => {
  it("stores only a SHA-256 hash and accepts only the token shape", () => {
    expect(hashResetToken("abc")).toMatch(/^[0-9a-f]{64}$/);
    expect(hashResetToken("abc")).not.toBe(hashResetToken("abd"));
    expect(isResetTokenShape("A".repeat(43))).toBe(true);
    expect(isResetTokenShape("A".repeat(42))).toBe(false);
    expect(isResetTokenShape("../../etc/passwd")).toBe(false);
  });
});
