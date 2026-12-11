// XC-7: an admin reading the audit trail is recorded at most once per this many minutes.
export const AUDIT_VIEW_THROTTLE_MINUTES = 10;

/** True when a new AUDIT_VIEWED event should be written (none yet, or the last is old enough). */
export function auditViewDue(lastViewedAt: Date | null, now: Date, minutes = AUDIT_VIEW_THROTTLE_MINUTES): boolean {
  if (!lastViewedAt) return true;
  return now.getTime() - lastViewedAt.getTime() >= minutes * 60_000;
}
