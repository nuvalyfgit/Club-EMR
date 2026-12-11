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

export const DEFAULT_ASSESSMENT_CONSENT =
  "I agree to have my body measurements taken and recorded by the club, to receive a report of them, and to have them compared with my later assessments. I can ask the club to stop at any time.";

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
  "registration.ageMin": { section: "registration", type: "number", default: 18, min: 1, max: 100, unit: "years", label: "Youngest age accepted", help: "Requests below this age are refused on the form. Under 18, a parent or guardian's name, mobile and consent are also asked." },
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
  "checkin.freeTrials": { section: "checkin", type: "number", default: 1, min: 0, max: 10, unit: "visits", label: "Free trial visits per member", help: "How many free trial visits one member can have. 0 = no free trials." },
  "checkin.undoMinutes": { section: "checkin", type: "number", default: 15, min: 1, max: 1440, unit: "minutes", label: "Reception can undo a check-in for", help: "After this, only staff allowed to override check-ins can undo it.", advanced: true },
  "checkin.dues": {
    section: "checkin", type: "select", default: "warn",
    label: "Members with overdue dues", help: "What happens at check-in when a member has a balance past its due date.",
    options: [{ value: "off", label: "Nothing" }, { value: "warn", label: "Warn reception and the member" }, { value: "block", label: "Member self check-in is refused; reception decides" }],
  },
  "checkin.memberHoursOnly": { section: "checkin", type: "boolean", default: false, label: "Member check-in only during opening hours", help: "Members can check in on their phone only between the opening and closing time. Reception can always check someone in." },
  "checkin.openingTime": { section: "checkin", type: "text", default: "05:00", maxLength: 5, placeholder: "05:00", label: "Opening time", help: "24-hour club time. Used with 'only during opening hours'.", advanced: true },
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
  "packages.graceDays": { section: "packages", type: "number", default: 3, min: 0, max: 60, unit: "days", label: "Renewal grace for leftover visits", help: "Unused visits still carry over when the renewal starts up to this many days after the old package ends.", advanced: true },
  "packages.carryOverMax": { section: "packages", type: "number", default: 5, min: 0, max: 100, unit: "visits", label: "Carry-over limit", help: "Used when unused visits are carried over up to a limit.", advanced: true },
  "packages.assessmentUsesCredit": { section: "packages", type: "boolean", default: true, label: "An assessment uses one included in the package", help: "Each nutrition assessment counts against the package's included assessments." },

  // Billing
  "billing.taxEnabled": { section: "billing", type: "boolean", default: false, label: "Charge GST", help: "Adds GST to invoices." },
  "billing.taxRate": { section: "billing", type: "number", default: 18, min: 0, max: 28, step: 0.5, unit: "%", label: "GST rate", help: "Used when GST is on." },
  "billing.taxInclusive": { section: "billing", type: "boolean", default: true, label: "Prices include GST", help: "On: the package price already includes GST. Off: GST is added on top." },
  "billing.gstin": { section: "billing", type: "text", default: "", maxLength: 15, placeholder: "29ABCDE1234F1Z5", label: "GSTIN", help: "Printed on invoices when GST is on." },
  "billing.sacCode": { section: "billing", type: "text", default: "", maxLength: 10, placeholder: "e.g. 999723", label: "SAC code", help: "The service code printed on GST invoices. Confirm the right code with your accountant." },
  "billing.dueDays": { section: "billing", type: "number", default: 7, min: 0, max: 365, unit: "days", label: "Balance due within", help: "Pre-fills the due date of an unpaid balance. 0 = no due date unless reception sets one." },
  "billing.upiId": { section: "billing", type: "text", default: "", maxLength: 100, placeholder: "clubname@okbank", label: "UPI ID for members", help: "Members see a 'Pay by UPI' button for what they owe. Leave blank to hide it." },
  "billing.emailReceipts": { section: "billing", type: "boolean", default: true, label: "Email receipts", help: "Members with an email address get a link to their invoice after each payment, when email sending is set up." },
  "billing.invoicePrefix": { section: "billing", type: "text", default: "", maxLength: 12, placeholder: "e.g. GLI", label: "Invoice number prefix", help: "Invoice numbers look like PREFIX/2026-27/000001. Leave blank for a short form of the club code.", advanced: true },
  "billing.methods": {
    section: "billing", type: "multiselect", default: ["cash", "upi", "card", "bank_transfer"],
    label: "Payment methods", help: "The methods reception can record.",
    options: [{ value: "cash", label: "Cash" }, { value: "upi", label: "UPI" }, { value: "card", label: "Card" }, { value: "bank_transfer", label: "Bank transfer" }, { value: "other", label: "Other" }],
  },
  "billing.referenceRequired": { section: "billing", type: "boolean", default: true, label: "Reference needed for UPI, card and bank", help: "Reception types the transaction reference for anything but cash." },
  "billing.discountReception": { section: "billing", type: "number", default: 0, min: 0, max: 100, unit: "%", label: "Reception discount limit", help: "The largest discount reception can give without a manager." },
  "billing.discountManager": { section: "billing", type: "number", default: 20, min: 0, max: 100, unit: "%", label: "Club Manager discount limit", help: "Staff with the 'discounts above the limit' permission can give up to this." },
  "billing.activation": {
    section: "billing", type: "select", default: "sale",
    label: "A package activates", help: "When a sold package starts giving visits. Whatever is not paid stays as a due on the member.",
    options: [
      { value: "sale", label: "When sold (the balance stays as a due)" },
      { value: "any", label: "On any payment" },
      { value: "percent", label: "On paying at least a share" },
      { value: "full", label: "On full payment" },
    ],
  },
  "billing.activationPercent": { section: "billing", type: "number", default: 50, min: 1, max: 100, unit: "%", label: "Share to pay before activation", help: "Used when a package activates on paying at least a share.", advanced: true },
  "billing.singleVisitPrice": { section: "billing", type: "number", default: 250, min: 0, max: 100000, unit: "₹", label: "Single visit price", help: "Charged for a visit billed outside a package." },
  "billing.receptionHistory": { section: "billing", type: "boolean", default: false, label: "Reception sees past collections", help: "Off: reception sees today's collections only." },

  // Alerts & reports
  "alerts.expiryDays": { section: "alerts", type: "number", default: 1, min: 0, max: 30, unit: "days", label: "Expiry alert", help: "Alert when a package ends within this many days. 1 = today and tomorrow." },
  "alerts.lowVisits": { section: "alerts", type: "number", default: 2, min: 0, max: 20, unit: "visits", label: "Low visits alert", help: "Alert when this many visits or fewer remain." },
  "alerts.regularVisits": { section: "alerts", type: "number", default: 3, min: 1, max: 14, unit: "visits", label: "Regular visitor: visits", help: "A member with this many visits in the window counts as regular." },
  "alerts.regularDays": { section: "alerts", type: "number", default: 7, min: 1, max: 31, unit: "days", label: "Regular visitor: window", help: "The window for counting regular visits." },
  "alerts.noShowDays": { section: "alerts", type: "number", default: 3, min: 1, max: 60, unit: "days", label: "No-show after", help: "An active member with no visit for this many days." },
  "alerts.weekStartsOn": {
    section: "alerts", type: "select", default: "monday", label: "Week starts on", help: "Used by 'this week' in reports.",
    options: [{ value: "monday", label: "Monday" }, { value: "sunday", label: "Sunday" }],
  },
  "alerts.forecast": { section: "alerts", type: "boolean", default: true, label: "Show the forecast", help: "Expected renewals and revenue for the coming weeks." },
  "alerts.dailySummary": { section: "alerts", type: "boolean", default: false, label: "Daily summary email", help: "Each morning the club's email address gets yesterday's visits, money collected and new members, with today's renewals and calls. Needs email sending to be set up and a club email address." },
  "alerts.dailySummaryHour": { section: "alerts", type: "number", default: 8, min: 0, max: 23, unit: "o'clock", label: "Send the daily summary after", help: "The hour (club time, 0–23) after which the daily summary is sent.", advanced: true },
  "alerts.monthlyTarget": { section: "alerts", type: "number", default: 0, min: 0, max: 100000000, unit: "₹", label: "Monthly collection target", help: "Reports show this month's money collected against it. 0 = no target.", advanced: true },

  // Nutrition
  "nutrition.nextAssessmentDays": { section: "nutrition", type: "number", default: 30, min: 7, max: 365, unit: "days", label: "Next assessment due in", help: "Sets the next due date after each assessment." },
  "nutrition.bmrMinAge": { section: "nutrition", type: "number", default: 18, min: 10, max: 30, unit: "years", label: "Estimate BMR from age", help: "Below this age the report shows the device's BMR only." },
  "nutrition.devices": { section: "nutrition", type: "text", default: "", maxLength: 300, placeholder: "Omron HBF-375, Tanita BC-545N", label: "Devices", help: "Body-composition devices used at the club, separated by commas." },
  "nutrition.consentText": {
    section: "nutrition",
    type: "text",
    default: DEFAULT_ASSESSMENT_CONSENT,
    maxLength: 2000,
    multiline: true,
    label: "Assessment consent notice",
    help: "Read to the member before the first assessment. A change is kept as a new version, and members agree again at their next assessment.",
  },
  "nutrition.creditRequired": {
    section: "nutrition",
    type: "boolean",
    default: false,
    label: "Assessments need an included assessment",
    help: "Refuse an assessment when the member's running package has no included assessments left (or no package includes any).",
    advanced: true,
  },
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

  // Added for the Admin panel (head office)
  "billing.refundOwnerAbove": { section: "billing", type: "number", default: 5000, min: 0, max: 10000000, unit: "₹", label: "Admin refunds above this need the owner", help: "Head-office admins with the Finance permission can refund up to this amount per refund; above it only the organisation owner can. 0 = no limit.", advanced: true },
  "registration.purgeRejectedDays": { section: "registration", type: "number", default: 90, min: 7, max: 3650, unit: "days", label: "Delete rejected requests after", help: "Rejected registration requests (name, mobile, weight) are deleted after this many days.", advanced: true },

  // Added for the member pages: optional questions on the registration form
  "registration.askDateOfBirth": { section: "registration", type: "boolean", default: true, label: "Ask for date of birth", help: "Optional on the form. Keeps the member's age right on reports as years pass.", advanced: true },
  "registration.askEmergency": { section: "registration", type: "boolean", default: true, label: "Ask for an emergency contact", help: "Optional name and mobile on the form.", advanced: true },
  "registration.askHealth": { section: "registration", type: "boolean", default: true, label: "Ask for a health declaration", help: "Optional tick-boxes (diabetes, blood pressure, pregnancy…) shown to the coach.", advanced: true },
  "registration.askReferredBy": { section: "registration", type: "boolean", default: true, label: "Ask who invited them", help: "Optional 'Invited by' on the form, for referral tracking.", advanced: true },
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
  if (values["billing.taxEnabled"] && !values["billing.gstin"]) problems.push("Enter the GSTIN before turning GST on: a GST invoice must show it.");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(values["checkin.openingTime"])) problems.push("Opening time must look like 05:00.");
  else if (values["checkin.openingTime"] >= values["checkin.closingTime"]) problems.push("Opening time must be before the closing time.");
  if (values["checkin.firstVisit"] === "free_trial" && values["checkin.freeTrials"] === 0) problems.push("A new member's first visit is a free trial, so allow at least 1 free trial visit.");
  if (values["billing.upiId"] && !/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9.-]{2,64}$/.test(values["billing.upiId"])) problems.push("UPI ID must look like name@bank.");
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
