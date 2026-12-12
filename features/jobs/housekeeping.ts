import "server-only";

// Background housekeeping (XC-1), run for every club of an organisation that
// is not suspended:
//   - closes visits left open past the club's closing time (checkin.autoClose),
//     so it no longer waits for someone to open a reception screen
//   - deletes rejected registration requests older than
//     registration.purgeRejectedDays
//   - sends the optional daily summary email (alerts.dailySummary) once a day,
//     after alerts.dailySummaryHour club time
// Each club runs in its own transaction under row-level security, behind an
// advisory lock, so two servers (or a run that overlaps the next) never do the
// same club twice. One club's failure is logged and does not stop the others.
import { and, eq, sql } from "drizzle-orm";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { auditEvents, clinics, organizations } from "@/lib/db/schema";
import { recordAudit } from "@/lib/audit";
import { emailEnabled } from "@/lib/email/config";
import { sendEmail, type Email } from "@/lib/email/mailer";
import { formatMoney } from "@/lib/money";
import { addDaysToDateString, toZonedDateTime } from "@/lib/time";
import { clubToday, getClub, loadRules } from "@/features/clubs/club.service";
import { autoCloseStale } from "@/features/attendance/attendance.service";
import { activatePending } from "@/features/billing/subscriptions.service";
import { purgeRejectedRequests } from "@/features/members/privacy.service";
import { periodTotals } from "@/features/reports/reports.service";
import { renewalAlerts } from "@/features/club/dashboard.service";
import { followupsDue } from "@/features/club/renewals.service";
import { countPending } from "@/features/members/registration.service";
import { dayRange } from "@/features/club/day-range";

export type ClubJobResult = {
  clubId: string;
  /** Another run holds this club right now. */
  busy?: boolean;
  closed: number;
  purged: number;
  summary: "sent" | "not_due" | "off" | "failed";
  error?: string;
};

const escapeHtml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Clubs to look after: active clubs of organisations that are not suspended. */
export async function housekeepingClubs(): Promise<string[]> {
  return withAppConnection(async (db) => {
    const rows = await db
      .select({ id: clinics.id })
      .from(clinics)
      .innerJoin(organizations, eq(organizations.id, clinics.organizationId))
      .where(and(eq(clinics.status, "active"), eq(organizations.status, "active")));
    return rows.map((r) => r.id);
  });
}

export async function runHousekeeping(now = new Date()): Promise<ClubJobResult[]> {
  const results: ClubJobResult[] = [];
  for (const clubId of await housekeepingClubs()) {
    try {
      const { result, email } = await withClinic({ clinicId: clubId, userId: null }, (tx) => clubHousekeeping(tx, clubId, now));
      // Sent after the transaction: a slow mail server never holds the lock or the rows.
      if (email) {
        try {
          await sendEmail(email);
        } catch {
          result.summary = "failed";
        }
      }
      results.push(result);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[jobs] housekeeping failed for club ${clubId}: ${message}`);
      results.push({ clubId, closed: 0, purged: 0, summary: "failed", error: message });
    }
  }
  return results;
}

export async function clubHousekeeping(tx: Tx, clubId: string, now: Date): Promise<{ result: ClubJobResult; email: Email | null }> {
  const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(hashtext(${`housekeeping:${clubId}`})) as ok`);
  if (!lock?.ok) return { result: { clubId, busy: true, closed: 0, purged: 0, summary: "not_due" }, email: null };

  const club = await getClub(tx, clubId);
  const rules = await loadRules(tx, clubId);
  const today = clubToday(club, now);
  const system = { clinicId: clubId, actorType: "system" as const, actorUserId: null };

  const closed = await autoCloseStale(tx, { rules, today, timeZone: club.timezone });
  if (closed > 0) await recordAudit(tx, { ...system, action: "VISITS_AUTO_CLOSED", targetType: "visit", details: { count: closed, closingTime: rules["checkin.closingTime"] } });

  // Packages left waiting for payment from before "a package starts when sold".
  const activated = await activatePending(tx, { rules, today, actor: null });
  if (activated > 0) await recordAudit(tx, { ...system, action: "PACKAGES_ACTIVATED", targetType: "subscription", details: { count: activated, reason: "A sold package starts when sold" } });

  const days = rules["registration.purgeRejectedDays"];
  const purged = await purgeRejectedRequests(tx, { days, now });
  if (purged > 0) await recordAudit(tx, { ...system, action: "REJECTED_REQUESTS_PURGED", targetType: "registration_request", details: { count: purged, olderThanDays: days } });

  let summary: ClubJobResult["summary"] = "off";
  let email: Email | null = null;
  if (rules["alerts.dailySummary"] && club.email && emailEnabled()) {
    const hour = Number(toZonedDateTime(now, club.timezone).time.slice(0, 2));
    const [sent] = await tx
      .select({ id: auditEvents.id })
      .from(auditEvents)
      .where(and(eq(auditEvents.action, "DAILY_SUMMARY_SENT"), sql`${auditEvents.details}->>'day' = ${today}`))
      .limit(1);
    if (hour < rules["alerts.dailySummaryHour"] || sent) {
      summary = "not_due";
    } else {
      email = await dailySummaryEmail(tx, { club: { ...club, email: club.email }, rules, today });
      // Recorded first, so a second server or a retry never sends it twice.
      await recordAudit(tx, { ...system, action: "DAILY_SUMMARY_SENT", targetType: "club", targetId: clubId, details: { day: today } });
      summary = "sent";
    }
  }
  return { result: { clubId, closed, purged, summary }, email };
}

type SummaryClub = Awaited<ReturnType<typeof getClub>> & { email: string };

async function dailySummaryEmail(tx: Tx, input: { club: SummaryClub; rules: Awaited<ReturnType<typeof loadRules>>; today: string }): Promise<Email> {
  const { club, rules, today } = input;
  const yesterday = addDaysToDateString(today, -1);
  const totals = await periodTotals(tx, dayRange(yesterday, yesterday, club.timezone));
  const alerts = await renewalAlerts(tx, today, rules, 200);
  const calls = await followupsDue(tx, today, 200);
  const waiting = await countPending(tx);
  const money = (v: string) => formatMoney(v, club.currency);
  const name = club.displayName || club.name;
  const lines: [string, string][] = [
    ["Visits", String(totals.visits)],
    ["Members who came", String(totals.activeMembers)],
    ["New members", String(totals.newMembers)],
    ["Money collected", money(totals.collected)],
    ["Billed", money(totals.billed)],
    ["Still owed on those bills", money(totals.due)],
  ];
  const todo: [string, string][] = [
    ["Packages ending or ended", String(alerts.length)],
    ["Follow-up calls due", String(calls.length)],
    ["Registration requests waiting", String(waiting)],
  ];
  const text = [
    `${name}: summary for ${yesterday}`,
    "",
    ...lines.map(([k, v]) => `${k}: ${v}`),
    "",
    `Today (${today})`,
    ...todo.map(([k, v]) => `${k}: ${v}`),
    "",
    "Sent by NuvaLyf because the daily summary is switched on in the club's settings.",
  ].join("\n");
  const row = ([k, v]: [string, string]) => `<tr><td style="padding:4px 16px 4px 0;color:#555">${escapeHtml(k)}</td><td style="padding:4px 0;font-weight:600">${escapeHtml(v)}</td></tr>`;
  const html = `<div style="font-family:system-ui,sans-serif;font-size:14px;color:#111">
<h2 style="font-size:18px;margin:0 0 4px">${escapeHtml(name)}</h2>
<p style="margin:0 0 16px;color:#555">Summary for ${escapeHtml(yesterday)}</p>
<table style="border-collapse:collapse;margin-bottom:16px">${lines.map(row).join("")}</table>
<p style="margin:0 0 4px;font-weight:600">Today (${escapeHtml(today)})</p>
<table style="border-collapse:collapse;margin-bottom:16px">${todo.map(row).join("")}</table>
<p style="color:#777;font-size:12px">Sent by NuvaLyf because the daily summary is switched on in the club's settings.</p>
</div>`;
  return { to: club.email, subject: `${name}: daily summary for ${yesterday}`, text, html, fromName: name };
}
