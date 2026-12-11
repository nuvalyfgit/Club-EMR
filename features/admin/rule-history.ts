// Settings history and warnings for the Admin panel. Pure: shared by the
// server actions, the settings screen and the unit tests.
import { RULES, formatRuleValue, isRuleKey, type RuleKey, type RuleOverrides, type RuleValues } from "@/lib/club-rules/registry";

/** One setting as changed: the stored values before and after (null = not set, so the default applies). */
export type RuleChangeRow = { key: RuleKey; label: string; from: unknown; to: unknown };

/** What changed between two sets of stored values (organisation defaults or a club's own values). */
export function ruleChanges(before: RuleOverrides, after: RuleOverrides): RuleChangeRow[] {
  const keys = new Set<string>([...Object.keys(before), ...Object.keys(after)]);
  const out: RuleChangeRow[] = [];
  for (const key of keys) {
    if (!isRuleKey(key)) continue;
    const a = key in before ? before[key] : null;
    const b = key in after ? after[key] : null;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out.push({ key, label: RULES[key].label, from: a ?? null, to: b ?? null });
  }
  return out.sort((x, y) => x.label.localeCompare(y.label));
}

/** A stored value as people read it; null shows what the default is. */
export function describeStored(key: RuleKey, value: unknown, inherited = "the default"): string {
  if (value === null || value === undefined) return `Not set (uses ${inherited})`;
  return formatRuleValue(key, value);
}

/** The audit details for a settings change: every key with its old and new value. */
export function ruleChangeDetails(changes: RuleChangeRow[]) {
  return { changes: changes.map((c) => ({ key: c.key, label: c.label, from: c.from, to: c.to })) };
}

/** Reads `details.changes` back from an audit row (older rows only listed labels). */
export function changesFromDetails(details: unknown): { key: string; label: string; from: unknown; to: unknown }[] | null {
  const list = (details as { changes?: unknown } | null)?.changes;
  if (!Array.isArray(list)) return null;
  return list.filter((c): c is { key: string; label: string; from: unknown; to: unknown } => Boolean(c && typeof c === "object" && "key" in c));
}

/**
 * Risky combinations: allowed, but worth a second look before saving.
 * `before` (the values in force now) catches mid-year number prefix changes.
 */
export function ruleWarnings(values: RuleValues, before?: RuleValues): string[] {
  const out: string[] = [];
  if (!values["registration.requireSiteCode"] && values["registration.approval"] === "automatic") {
    out.push("Anyone who has the club's QR link can become a member from anywhere: registration needs no reception code and is approved automatically.");
  }
  if (values["sharing.verify"] === "none") out.push("Anyone with a report link can open a member's body report: no check is asked.");
  if (before && before["billing.invoicePrefix"] !== values["billing.invoicePrefix"]) {
    out.push("Changing the invoice prefix mid-year breaks continuous invoice numbering for GST. Change it only at the start of a financial year (1 April).");
  }
  if (before && before["registration.memberIdPrefix"] !== values["registration.memberIdPrefix"]) {
    out.push("Existing members keep their old member IDs; only new members get the new prefix.");
  }
  if (values["billing.taxEnabled"] && !values["billing.sacCode"]) out.push("GST is on but no SAC code is set: GST invoices usually show it.");
  return out;
}
