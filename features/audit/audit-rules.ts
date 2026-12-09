// Pure rules for reading the audit trail (unit tested).
//
// The trail answers "who did what, when, to whose record". Nutrition
// measurements are health data: events about them keep who/what/when/whom,
// but their details are withheld.

const NUTRITION_PREFIXES = ["ASSESSMENT_", "REPORT_"];

export function isNutritionAction(action: string): boolean {
  return NUTRITION_PREFIXES.some((prefix) => action.startsWith(prefix));
}

/**
 * Detail fields a reader may see: amounts, identifiers, statuses and counts.
 * Anything else (free text such as a reason typed by staff, an email typed
 * into a failed sign-in) is withheld by default.
 */
const VISIBLE_DETAIL_KEYS = new Set([
  "action", "amount", "billingStatus", "changes", "channel", "clubs", "code", "count", "date", "days", "discount", "durationMinutes",
  "enabled", "from", "invoice", "isActive", "kind", "method", "memberCode", "modules", "number", "outcome", "package",
  "permission", "planId", "price", "reason", "role", "roles", "rules", "source", "status", "to", "total", "version", "visits",
]);

export function redactDetails(action: string, details: unknown): Record<string, unknown> | null {
  if (!details || typeof details !== "object") return null;
  if (isNutritionAction(action)) return { withheld: "nutrition details are not shown in the audit trail" };
  const visible: Record<string, unknown> = {};
  let hidden = 0;
  for (const [key, value] of Object.entries(details as Record<string, unknown>)) {
    if (VISIBLE_DETAIL_KEYS.has(key)) visible[key] = value;
    else hidden += 1;
  }
  if (hidden > 0) visible.withheldFields = hidden;
  return visible;
}

/** Events that mean someone opened a member's information. */
export const ACCESS_ACTIONS = ["MEMBER_VIEWED", "ASSESSMENT_VIEWED", "REPORT_PDF_OPENED", "REPORT_LINK_OPENED", "INVOICE_PRINTED"] as const;

export type AuditCategory = "access" | "members" | "attendance" | "billing" | "nutrition" | "sign-in" | "settings" | "security";

export function categoryOf(action: string): AuditCategory {
  if ((ACCESS_ACTIONS as readonly string[]).includes(action)) return "access";
  if (action === "ACTION_DENIED" || action === "PAGE_ACCESS_DENIED" || action.endsWith("_REFUSED")) return "security";
  if (action.startsWith("LOGIN") || action.startsWith("PASSWORD_") || action.startsWith("MFA_") || action.startsWith("ADMIN_LOGIN")) return "sign-in";
  if (isNutritionAction(action)) return "nutrition";
  if (/^(INVOICE|PAYMENT|REFUND|SUBSCRIPTION|PACKAGE)_/.test(action)) return "billing";
  if (/^(VISIT|CHECK_IN|CHECK_OUT|CREDITS)_?/.test(action)) return "attendance";
  if (/^(MEMBER|REGISTRATION|CONSENT)_/.test(action)) return "members";
  return "settings";
}

export const CATEGORY_LABELS: Record<AuditCategory, string> = {
  access: "Record opened",
  members: "Members",
  attendance: "Attendance",
  billing: "Billing",
  nutrition: "Nutrition",
  "sign-in": "Sign-in",
  settings: "Settings",
  security: "Refused",
};

export type AuditFilters = {
  actorId?: string;
  memberCode?: string;
  action?: string;
  outcome?: "success" | "denied" | "error";
  from: string;
  to: string;
};

/** Reads filter values from URL search params, with safe defaults (last 30 days). */
export function parseFilters(params: Record<string, string | undefined>, today: string, addDays: (d: string, n: number) => string): AuditFilters {
  const date = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
  const uuid = (v: string | undefined) => (v && /^[0-9a-f-]{36}$/i.test(v) ? v : undefined);
  const from = date(params.from) ?? addDays(today, -30);
  const to = date(params.to) ?? today;
  return {
    actorId: uuid(params.actor),
    memberCode: params.member?.trim().toUpperCase().slice(0, 30) || undefined,
    action: params.action && /^[A-Z_]{2,100}$/.test(params.action) ? params.action : undefined,
    outcome: params.outcome === "success" || params.outcome === "denied" || params.outcome === "error" ? params.outcome : undefined,
    from: from <= to ? from : to,
    to,
  };
}

export function toSearchParams(filters: AuditFilters): string {
  const params = new URLSearchParams();
  if (filters.actorId) params.set("actor", filters.actorId);
  if (filters.memberCode) params.set("member", filters.memberCode);
  if (filters.action) params.set("action", filters.action);
  if (filters.outcome) params.set("outcome", filters.outcome);
  params.set("from", filters.from);
  params.set("to", filters.to);
  return params.toString();
}

/** CSV cell escaping, including formula injection ("=cmd" opened in a spreadsheet). */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
