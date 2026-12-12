// Display labels for visits and members, shared by every panel so no screen
// shows a raw database value ("to_bill", "inactive").
import type { BadgeTone } from "@/components/app/status-badge";
import { visitsRemaining } from "./visit-rules";

export const VISIT_BILLING_LABELS: Record<string, string> = {
  covered: "Package",
  to_bill: "To bill",
  billed: "Billed",
  free_trial: "Free trial",
  waived: "Waived",
};

export const VISIT_CLOSED_LABELS: Record<string, string> = {
  member: "Member",
  reception: "Reception",
  auto: "Closing time",
  forgotten: "Not checked out",
  cancelled: "Undone",
};

export const MEMBER_STATUS_LABELS: Record<string, string> = { active: "Active", inactive: "Inactive", blocked: "Blocked" };

export const SUBSCRIPTION_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  pending_payment: "Waiting for payment",
  expired: "Expired",
  cancelled: "Cancelled",
};

/**
 * A package's status as reception reads it, apart from its payment status:
 * Active, Exhausted (every visit used), Expired (past its last day),
 * Cancelled, or Not started yet. Paid / part paid / unpaid is the invoice's.
 */
export function packageStatus(
  s: { status: string; startsOn: string | null; endsOn: string | null; visitsAllocated: number; visitsConsumed: number; visitsReserved: number },
  today: string,
): { label: string; tone: BadgeTone } {
  if (s.status === "cancelled") return { label: "Cancelled", tone: "danger" };
  if (s.status === "expired" || (s.endsOn && s.endsOn < today)) return { label: "Expired", tone: "neutral" };
  if (s.status === "pending_payment") return { label: SUBSCRIPTION_STATUS_LABELS.pending_payment, tone: "warning" };
  if (s.startsOn && s.startsOn > today) return { label: "Not started yet", tone: "warning" };
  if (visitsRemaining(s) === 0) return { label: s.visitsReserved > 0 ? "Last visit in use" : "Exhausted", tone: "warning" };
  return { label: "Active", tone: "success" };
}

export function visitBillingLabel(status: string): string {
  return VISIT_BILLING_LABELS[status] ?? humanize(status);
}

export function visitBillingTone(status: string): BadgeTone {
  return status === "to_bill" ? "warning" : status === "covered" ? "accent" : status === "free_trial" ? "info" : "neutral";
}

export function memberStatusTone(status: string): BadgeTone {
  return status === "active" ? "success" : status === "blocked" ? "danger" : "neutral";
}

/** "pending_payment" → "Pending payment": the fallback for any value without a label. */
export function humanize(value: string): string {
  const text = value.replace(/_/g, " ").trim();
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}
