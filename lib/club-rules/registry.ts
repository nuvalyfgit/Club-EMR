// The club rules catalogue: every rule a club can change, with its default.
//
// Effective value for a club = the club's own value ?? the organisation
// default ?? the default here. Values are stored as JSON objects keyed by
// rule key: organisation defaults in org.settings.rules, a club's own values
// in app.club_rules.rules. No secrets and no database: shared with the browser
// so the settings screen can render and check values.

export type RuleSection = "registration" | "checkin" | "packages" | "billing" | "alerts" | "nutrition" | "sharing";

export const RULE_SECTIONS: { key: RuleSection; label: string; description: string }[] = [
  { key: "registration", label: "Registration", description: "What a new member fills in on the club QR page and who approves it." },
  { key: "checkin", label: "Check-in", description: "How members check in and out, and when a visit counts as overdue." },
  { key: "packages", label: "Packages", description: "How visits, renewals and leftover visits work." },
  { key: "billing", label: "Billing", description: "Tax, invoice numbers, payment methods, discounts and activation." },
  { key: "alerts", label: "Alerts & reports", description: "When reception is alerted, and how reports count weeks." },
  { key: "nutrition", label: "Nutrition", description: "Assessment schedule, BMR and the report disclaimer." },
  { key: "sharing", label: "Sharing", description: "How nutrition reports reach members." },
];

type Base = { section: RuleSection; label: string; help: string; advanced?: boolean };
export type RuleDef =
  | (Base & { type: "boolean"; default: boolean })
  | (Base & { type: "number"; default: number; min: number; max: number; step?: number; unit?: string })
  | (Base & { type: "select"; default: string; options: { value: string; label: string }[] })
  | (Base & { type: "multiselect"; default: string[]; options: { value: string; label: string }[] })
  | (Base & { type: "text"; default: string; maxLength: number; multiline?: boolean; placeholder?: string });

export const DEFAULT_CONSENT_TEXT =
  "I agree that this club may keep my name, mobile number, age, weight and visit history to run my membership, " +
  "and, if I take a nutrition assessment, my body measurements to prepare my report. My details are not shared " +
  "outside the club without my consent. I can ask reception to correct or delete them.";

export const DEFAULT_DISCLAIMER =
  "This report is for general wellness only. It is not a medical diagnosis or treatment advice. " +
  "Please consult a doctor before making changes if you have a medical condition.";

export const RULES = {
  // Registration
  "registration.approval": {
    section: "registration", type: "select", default: "reception",
    label: "Who approves a new member", help: "Reception checks the person in front of them, or the request is approved automatically.",
    options: [{ value: "reception", label: "Reception approves" }, { value: "automatic", label: "Automatic" }],
  },
  "registration.ageRequired": { section: "registration", type: "boolean", default: true, label: "Age is required", help: "Ask every new member for their age." },
  "registration.weightRequired": { section: "registration", type: "boolean", default: true, label: "Weight is required", help: "Ask every new member for their weight." },
  "registration.ageMin": { section: "registration", type: "number", default: 10, min: 1, max: 100, unit: "years", label: "Youngest age accepted", help: "Requests below this age are refused on the form." },
  "registration.ageMax": { section: "registration", type: "number", default: 100, min: 10, max: 120, unit: "years", label: "Oldest age accepted", help: "Requests above this age are refused on the form." },
  "registration.weightMin": { section: "registration", type: "number", default: 20, min: 10, max: 200, unit: "kg", label: "Lowest weight accepted", help: "Catches typing mistakes such as 7 instead of 70." },
  "registration.weightMax": { section: "registration", type: "number", default: 250, min: 50, max: 400, unit: "kg", label: "Highest weight accepted", help: "Catches typing mistakes such as 700 instead of 70." },
  "registration.consentText": {
    section: "registration", type: "text", default: DEFAULT_CONSENT_TEXT, maxLength: 2000, multiline: true,
    label: "Consent notice", help: "Shown on the registration form. Each change becomes a new version; the version each member agreed to is kept.",
  },
  "registration.reconsent": { section: "registration", type: "boolean", default: true, label: "Ask again when the notice changes", help: "Members agree to the new notice at their next check-in.", advanced: true },
  "registration.allowSharedMobile": { section: "registration", type: "boolean", default: false, label: "Allow two members with one mobile", help: "For families sharing a phone. Off means one member per mobile number in a club.", advanced: true },
  "registration.requireSiteCode": { section: "registration", type: "boolean", default: false, label: "Registration needs the reception code", help: "The form asks for the code shown at reception, so only people at the club can register.", advanced: true },
  "registration.memberIdPrefix": { section: "registration", type: "text", default: "", maxLength: 12, placeholder: "e.g. GLI", label: "Member ID prefix", help: "Member IDs look like PREFIX-00001. Leave blank for a short form of the club code (gl-indiranagar → GLI).", advanced: true },
  "registration.memberIdDigits": { section: "registration", type: "number", default: 5, min: 3, max: 8, label: "Member ID digits", help: "How many digits the number part has.", advanced: true },

  // Check-in
  "checkin.requireCode": { section: "checkin", type: "boolean", default: false, label: "Reception code required", help: "Off: members check in and out with their mobile number alone. On: they also enter the code shown at reception, so it only works at the club." },
  "checkin.codeSeconds": { section: "checkin", type: "number", default: 60, min: 30, max: 600, step: 30, unit: "seconds", label: "Code changes every", help: "A code from a photo stops working after this time." },
  "checkin.rememberDays": { section: "checkin", type: "number", default: 90, min: 0, max: 365, unit: "days", label: "Remember a member's phone for", help: "A remembered phone opens the member's status straight away. 0 = never remember." },
  "checkin.firstVisit": {
    section: "checkin", type: "select", default: "to_bill",
    label: "A new member's first visit", help: "What happens to the visit that opens when reception approves a new member.",
    options: [
      { value: "to_bill", label: "Marked 'to bill': reception bills it" },
      { value: "free_trial", label: "Free trial visit" },
      { value: "package_required", label: "No visit until a package is bought" },
    ],
  },
  "checkin.overdueHours": { section: "checkin", type: "number", default: 3, min: 1, max: 24, unit: "hours", label: "A visit is overdue after", help: "Overdue visits are flagged on the reception dashboard for closing." },
  "checkin.noPackage": {
    section: "checkin", type: "select", default: "reception",
    label: "Expired or used-up package", help: "What a member sees when they try to check in without visits left.",
    options: [{ value: "reception", label: "Send them to reception" }, { value: "bill_single", label: "Allow it and bill a single visit" }],
  },
  "checkin.autoClose": { section: "checkin", type: "boolean", default: false, label: "Close open visits at closing time", help: "Visits still open at closing time are closed automatically.", advanced: true },
  "checkin.closingTime": { section: "checkin", type: "text", default: "22:00", maxLength: 5, placeholder: "22:00", label: "Closing time", help: "24-hour club time, used when closing open visits automatically.", advanced: true },

  // Packages
  "packages.renewalStarts": {
    section: "packages", type: "select", default: "after_current",
    label: "A renewal starts", help: "When the new package's validity begins if the member still has one running.",
    options: [{ value: "after_current", label: "When the current package ends" }, { value: "immediately", label: "Immediately" }],
  },
  "packages.carryOver": {
    section: "packages", type: "select", default: "carry",
    label: "Unused visits on renewal", help: "Applies when a member renews before their package expires.",
    options: [{ value: "carry", label: "Carried over" }, { value: "carry_up_to", label: "Carried over, up to a limit" }, { value: "lose", label: "Lost" }],
  },
  "packages.carryOverMax": { section: "packages", type: "number", default: 5, min: 0, max: 100, unit: "visits", label: "Carry-over limit", help: "Used when unused visits are carried over up to a limit.", advanced: true },
  "packages.assessmentUsesCredit": { section: "packages", type: "boolean", default: true, label: "An evaluation uses an included assessment", help: "Each nutrition assessment counts against the package's included assessments." },

  // Billing
  "billing.taxEnabled": { section: "billing", type: "boolean", default: false, label: "Charge GST", help: "Adds GST to invoices." },
  "billing.taxRate": { section: "billing", type: "number", default: 18, min: 0, max: 28, step: 0.5, unit: "%", label: "GST rate", help: "Used when GST is on." },
  "billing.taxInclusive": { section: "billing", type: "boolean", default: true, label: "Prices include GST", help: "On: the package price already includes GST. Off: GST is added on top." },
  "billing.gstin": { section: "billing", type: "text", default: "", maxLength: 15, placeholder: "29ABCDE1234F1Z5", label: "GSTIN", help: "Printed on invoices when GST is on." },
  "billing.invoicePrefix": { section: "billing", type: "text", default: "", maxLength: 12, placeholder: "e.g. GLI", label: "Invoice number prefix", help: "Invoice numbers look like PREFIX/2026-27/000001. Leave blank for a short form of the club code.", advanced: true },
  "billing.methods": {
    section: "billing", type: "multiselect", default: ["cash", "upi", "card", "bank_transfer"],
    label: "Payment methods", help: "The methods reception can record.",
    options: [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "bank_transfer", label: "Bank transfer" }],
  },
  "billing.referenceRequired": { section: "billing", type: "boolean", default: true, label: "Reference needed for UPI, card and bank", help: "Reception types the transaction reference for anything but cash." },
  "billing.discountReception": { section: "billing", type: "number", default: 0, min: 0, max: 100, unit: "%", label: "Reception discount limit", help: "The largest discount reception can give without a manager." },
  "billing.discountManager": { section: "billing", type: "number", default: 20, min: 0, max: 100, unit: "%", label: "Club Manager discount limit", help: "Staff with the 'discounts above the limit' permission can give up to this." },
  "billing.activation": {
    section: "billing", type: "select", default: "full",
    label: "A package activates", help: "When a sold package starts giving visits.",
    options: [{ value: "full", label: "On full payment" }, { value: "any", label: "On any payment" }, { value: "percent", label: "On paying at least a share" }],
  },
  "billing.activationPercent": { section: "billing", type: "number", default: 50, min: 1, max: 100, unit: "%", label: "Share to pay before activation", help: "Used when a package activates on paying at least a share.", advanced: true },
  "billing.singleVisitPrice": { section: "billing", type: "number", default: 250, min: 0, max: 100000, unit: "₹", label: "Single visit price", help: "Charged for a visit billed outside a package." },
  "billing.receptionHistory": { section: "billing", type: "boolean", default: false, label: "Reception sees past collections", help: "Off: reception sees today's collections only." },

  // Alerts & reports
  "alerts.expiryDays": { section: "alerts", type: "number", default: 1, min: 0, max: 7, unit: "days", label: "Expiry alert", help: "Alert when a package ends within this many days. 1 = today and tomorrow." },
  "alerts.lowVisits": { section: "alerts", type: "number", default: 2, min: 0, max: 20, unit: "visits", label: "Low visits alert", help: "Alert when this many visits or fewer remain." },
  "alerts.regularVisits": { section: "alerts", type: "number", default: 3, min: 1, max: 14, unit: "visits", label: "Regular visitor: visits", help: "A member with this many visits in the window counts as regular." },
  "alerts.regularDays": { section: "alerts", type: "number", default: 7, min: 1, max: 31, unit: "days", label: "Regular visitor: window", help: "The window for counting regular visits." },
  "alerts.noShowDays": { section: "alerts", type: "number", default: 3, min: 1, max: 60, unit: "days", label: "No-show after", help: "An active member with no visit for this many days." },
  "alerts.weekStartsOn": {
    section: "alerts", type: "select", default: "monday", label: "Week starts on", help: "Used by 'this week' in reports.",
    options: [{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }],
  },
  "alerts.forecast": { section: "alerts", type: "boolean", default: true, label: "Show the forecast", help: "Expected renewals and revenue for the coming weeks." },

  // Nutrition
  "nutrition.nextAssessmentDays": { section: "nutrition", type: "number", default: 30, min: 7, max: 365, unit: "days", label: "Next assessment due in", help: "Sets the next due date after each assessment." },
  "nutrition.bmrMinAge": { section: "nutrition", type: "number", default: 18, min: 10, max: 30, unit: "years", label: "Estimate BMR from age", help: "Below this age the report shows the device's BMR only." },
  "nutrition.devices": { section: "nutrition", type: "text", default: "", maxLength: 300, placeholder: "Omron HBF-375, Tanita BC-545N", label: "Devices", help: "Body-composition devices used at the club, separated by commas." },
  "nutrition.disclaimer": { section: "nutrition", type: "text", default: DEFAULT_DISCLAIMER, maxLength: 1000, multiline: true, label: "Report disclaimer", help: "Printed at the foot of every nutrition report." },

  // Sharing
  "sharing.whatsapp": {
    section: "sharing", type: "select", default: "click_to_chat",
    label: "WhatsApp", help: "Click-to-chat opens WhatsApp on the coach's phone with the secure link typed in. No Meta setup needed.",
    options: [{ value: "click_to_chat", label: "Click-to-chat" }, { value: "off", label: "Off" }],
  },
  "sharing.email": { section: "sharing", type: "boolean", default: true, label: "Email", help: "Send the secure link by email when email sending is set up." },
  "sharing.linkDays": { section: "sharing", type: "number", default: 7, min: 1, max: 90, unit: "days", label: "Link expires after", help: "A link can always be revoked sooner." },
  "sharing.verify": {
    section: "sharing", type: "select", default: "last4",
    label: "Person opening a link must enter", help: "A check before the report opens.",
    options: [{ value: "last4", label: "Last 4 digits of the mobile number" }, { value: "none", label: "Nothing" }],
  },
} as const satisfies Record<string, RuleDef>;

export type RuleKey = keyof typeof RULES;
export const RULE_KEYS = Object.keys(RULES) as RuleKey[];

type ValueOf<D> = D extends { type: "boolean" } ? boolean
  : D extends { type: "number" } ? number
  : D extends { type: "multiselect" } ? string[]
  : string;
export type RuleValues = { [K in RuleKey]: ValueOf<(typeof RULES)[K]> };
export type RuleOverrides = Partial<Record<RuleKey, unknown>>;

export function isRuleKey(key: string): key is RuleKey {
  return key in RULES;
}

export const RULE_DEFAULTS = Object.fromEntries(RULE_KEYS.map((k) => [k, RULES[k].default])) as unknown as RuleValues;

/** Checks one value against its rule. Returns the clean value, or an error message. */
export function checkRuleValue(key: RuleKey, value: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  const def = RULES[key] as RuleDef;
  switch (def.type) {
    case "boolean":
      if (typeof value === "boolean") return { ok: true, value };
      if (value === "true" || value === "on") return { ok: true, value: true };
      if (value === "false" || value === "off") return { ok: true, value: false };
      return { ok: false, error: `${def.label}: choose on or off` };
    case "number": {
      const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
      if (!Number.isFinite(n)) return { ok: false, error: `${def.label}: enter a number` };
      if (n < def.min || n > def.max) return { ok: false, error: `${def.label}: must be between ${def.min} and ${def.max}` };
      const step = def.step ?? 1;
      if (Math.abs(Math.round(n / step) * step - n) > 1e-9) return { ok: false, error: `${def.label}: must be in steps of ${step}` };
      return { ok: true, value: n };
    }
    case "select":
      if (typeof value === "string" && def.options.some((o) => o.value === value)) return { ok: true, value };
      return { ok: false, error: `${def.label}: choose one of the options` };
    case "multiselect": {
      const list = Array.isArray(value) ? value : typeof value === "string" ? value.split(",").filter(Boolean) : null;
      if (!list || list.some((v) => typeof v !== "string" || !def.options.some((o) => o.value === v))) {
        return { ok: false, error: `${def.label}: choose from the options` };
      }
      if (list.length === 0) return { ok: false, error: `${def.label}: choose at least one` };
      return { ok: true, value: [...new Set(list as string[])] };
    }
    case "text": {
      if (typeof value !== "string") return { ok: false, error: `${def.label}: enter text` };
      const text = value.trim();
      if (text.length > def.maxLength) return { ok: false, error: `${def.label}: at most ${def.maxLength} characters` };
      return { ok: true, value: text };
    }
  }
}

/** Keeps only known keys with valid values (stored JSON may predate a rule change). */
export function cleanOverrides(raw: unknown): RuleOverrides {
  const out: RuleOverrides = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isRuleKey(key)) continue;
    const checked = checkRuleValue(key, value);
    if (checked.ok) out[key] = checked.value;
  }
  return out;
}

/** Effective values: club ?? organisation ?? registry default. */
export function resolveRules(orgDefaults: unknown, clubOverrides: unknown): RuleValues {
  const org = cleanOverrides(orgDefaults);
  const club = cleanOverrides(clubOverrides);
  return { ...RULE_DEFAULTS, ...org, ...club } as RuleValues;
}

/** Cross-field checks on a full set of effective values. Returns problems. */
export function checkRuleSet(values: RuleValues): string[] {
  const problems: string[] = [];
  if (values["registration.ageMin"] >= values["registration.ageMax"]) problems.push("Youngest age must be below the oldest age.");
  if (values["registration.weightMin"] >= values["registration.weightMax"]) problems.push("Lowest weight must be below the highest weight.");
  if (values["billing.discountReception"] > values["billing.discountManager"]) problems.push("Reception's discount limit cannot be above the Club Manager's.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(values["checkin.closingTime"])) problems.push("Closing time must look like 22:00.");
  if (values["billing.gstin"] && !/^[0-9]{2}[A-Z0-9]{13}$/.test(values["billing.gstin"])) problems.push("GSTIN must be 15 characters, starting with the 2-digit state code.");
  return problems;
}

/** A value as people read it: "On", "3 hours", "Reception approves". */
export function formatRuleValue(key: RuleKey, value: unknown): string {
  const def = RULES[key] as RuleDef;
  switch (def.type) {
    case "boolean":
      return value ? "On" : "Off";
    case "number":
      return def.unit ? (def.unit === "₹" ? `₹${value}` : `${value} ${def.unit}`) : String(value);
    case "select":
      return def.options.find((o) => o.value === value)?.label ?? String(value);
    case "multiselect":
      return (Array.isArray(value) ? value : []).map((v) => def.options.find((o) => o.value === v)?.label ?? v).join(", ");
    case "text": {
      const text = String(value ?? "");
      if (!text) return "(blank)";
      return text.length > 60 ? `${text.slice(0, 57)}…` : text;
    }
  }
}
