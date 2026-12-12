import "server-only";

// Everything the member's own status page shows, read inside the club's
// scoped transaction and turned into ready-to-show text in the member's
// language. The page only renders it.
import { and, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { auditEvents, clinicSettings, invoices, memberConsents, nutritionAssessments } from "@/lib/db/schema";
import type { RuleValues } from "@/lib/club-rules/registry";
import { currentNotice, type RegistrationRequest } from "@/features/members/registration.service";
import { formatDate, formatTime } from "@/lib/format";
import { fmt, type MemberText } from "@/lib/i18n/member";
import { formatMoney, toMinor } from "@/lib/money";
import { normalizeMobile, whatsappLink } from "@/lib/phone";
import { qrDataUrl } from "@/lib/qr";
import { toZonedDateTime } from "@/lib/time";
import { completedVisitToday, memberDues, openVisitFor, recentVisitsFor } from "@/features/attendance/attendance.service";
import { formatDuration } from "@/features/attendance/visit-rules";
import { balanceDue } from "@/features/billing/billing-rules";
import { activatePending, memberSubscriptions, settleExpired } from "@/features/billing/subscriptions.service";
import type { ClubScope } from "@/features/club/club-context";
import type { Member } from "@/features/members/members.service";
import { canSelfCheckIn, packageAlerts, packageView, upiLink, weightProgress } from "./member-status";

export type ClubFace = {
  name: string;
  logo: string | null;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  hours: string | null;
};

/** The club as members see it: logo, contact, opening hours. */
export async function clubFace(tx: Tx, scope: ClubScope): Promise<ClubFace> {
  const { club, rules } = scope;
  const [row] = await tx.select({ logo: clinicSettings.logoDataUrl }).from(clinicSettings).where(eq(clinicSettings.clinicId, club.id)).limit(1);
  const logo = row?.logo && /^data:image\/(png|jpeg|webp);base64,/.test(row.logo) ? row.logo : null;
  const mobile = club.phone ? normalizeMobile(club.phone) : null;
  const hours = club.openingHours || (rules["checkin.memberHoursOnly"] ? `${rules["checkin.openingTime"]}–${rules["checkin.closingTime"]}` : null);
  return {
    name: club.displayName,
    logo,
    address: [club.addressLine, club.city].filter(Boolean).join(", ") || null,
    phone: club.phone,
    whatsapp: mobile,
    email: club.email,
    hours,
  };
}

export type StatusData = {
  firstName: string;
  /** Today is their birthday (club's calendar), when the club has their date of birth. */
  birthday: boolean;
  memberCode: string;
  /** Just approved and still on the phone that registered: say welcome and show the member ID. */
  welcome: boolean;
  inside: boolean;
  insideText: string;
  /** Checked out today with the one-visit-a-day rule on: no check-in until tomorrow. */
  doneToday: boolean;
  /** A visit left open on an earlier day (checking in closes it). */
  staleText: string | null;
  pkg: { name: string | null; usedText: string | null; left: number | null; lines: string[]; tone: "ok" | "warn" };
  next: string | null;
  alerts: string[];
  canCheckIn: boolean;
  checkInLabel: string;
  cantReason: string | null;
  dues: { total: string; overdue: string | null; upi: { link: string; qr: string; label: string } | null } | null;
  canRequestRenewal: boolean;
  requireCode: boolean;
  reconsentText: string | null;
  family: number;
  linkedNotice: string | null;
  whatsappClub: string | null;
  visits: { id: string; date: string; time: string; detail: string; open: boolean }[];
  reports: { id: string; date: string; weight: string }[];
  progress: string | null;
  nextAssessment: string | null;
};

export async function memberStatus(
  tx: Tx,
  scope: ClubScope,
  member: Member,
  opts: { t: MemberText; via: "remembered" | "registration"; family: number; reconsentText: string | null; whatsapp: string | null },
): Promise<StatusData> {
  const { club, rules, today } = scope;
  const { t } = opts;
  const tz = club.timezone;
  const money = (v: string) => formatMoney(v, club.currency);
  const date = (d: string | Date) => formatDate(d, tz);

  await settleExpired(tx, member.id, today, rules);
  await activatePending(tx, { memberId: member.id, rules, today, actor: null });
  const subs = await memberSubscriptions(tx, member.id);
  const open = await openVisitFor(tx, member.id);
  const stale = open && toZonedDateTime(open.checkInAt, tz).date < today ? open : null;
  // One visit a day: once checked out today, the next check-in is tomorrow.
  const doneToday = !open && rules["checkin.oncePerDay"] ? await completedVisitToday(tx, member.id, today, tz) : null;

  // What is owed on packages waiting for payment.
  const pendingInvoiceIds = subs.filter((s) => s.status === "pending_payment" && s.invoiceId).map((s) => s.invoiceId!);
  const unpaid = new Map<string, string>();
  if (pendingInvoiceIds.length > 0) {
    const rows = await tx.select().from(invoices).where(inArray(invoices.id, pendingInvoiceIds));
    for (const s of subs) {
      const inv = rows.find((r) => r.id === s.invoiceId);
      if (inv && inv.status === "issued") unpaid.set(s.id, money(balanceDue(inv)));
    }
  }

  const { view, next } = packageView(subs, today, unpaid);
  const pkg: StatusData["pkg"] = { name: null, usedText: null, left: null, lines: [], tone: "ok" };
  switch (view.kind) {
    case "running":
      pkg.name = view.name;
      pkg.usedText = fmt(t.usedOf, { used: view.used, total: view.total });
      pkg.left = view.left;
      if (view.validUntil) pkg.lines.push(fmt(t.validUntil, { date: date(view.validUntil) }));
      if (view.freeVisits > 0) pkg.lines.push(fmt(t.inclFree, { n: view.freeVisits }));
      if (view.inUse) pkg.lines.push(t.inUseNow);
      break;
    case "upcoming":
      pkg.name = view.name;
      pkg.left = view.total;
      pkg.lines.push(fmt(t.startsOn, { date: date(view.startsOn) }) + (view.validUntil ? ` · ${fmt(t.validUntil, { date: date(view.validUntil) })}` : ""));
      break;
    case "paused":
      pkg.name = view.name;
      pkg.left = view.left;
      pkg.lines.push(fmt(t.onHoldUntil, { date: date(view.pausedUntil) }));
      pkg.tone = "warn";
      break;
    case "used_up":
      pkg.name = view.name;
      pkg.left = 0;
      pkg.lines.push(fmt(t.pkgUsedUp, { name: view.name }));
      pkg.tone = "warn";
      break;
    case "unpaid":
      pkg.name = view.name;
      pkg.lines.push(view.balance ? fmt(t.pkgUnpaid, { name: view.name, amount: view.balance }) : t.cantCheckIn);
      pkg.tone = "warn";
      break;
    case "ended":
      pkg.lines.push(fmt(t.pkgEnded, { name: view.name, date: date(view.endedOn) }));
      pkg.tone = "warn";
      break;
    case "none":
      pkg.lines.push(t.pkgNone);
      pkg.tone = "warn";
  }
  const billSingle = rules["checkin.noPackage"] === "bill_single";
  const singlePrice = money(String(rules["billing.singleVisitPrice"]));
  if (view.kind !== "running" && billSingle) pkg.lines.push(fmt(t.singleVisitOption, { price: singlePrice }));

  const alerts = packageAlerts(view, today, { expiryDays: rules["alerts.expiryDays"], lowVisits: rules["alerts.lowVisits"] }).map((a) => fmt(t[a.key], a.n !== undefined ? { n: a.n } : {}));
  const usable = view.kind === "running";
  const canCheckIn = !doneToday && canSelfCheckIn(subs, today, rules["checkin.noPackage"]);

  // Dues (total less paid less written off) and the club's UPI.
  const owed = await memberDues(tx, member.id, today);
  let dues: StatusData["dues"] = null;
  if (toMinor(owed.total) > 0) {
    const upiId = rules["billing.upiId"];
    let upi: NonNullable<StatusData["dues"]>["upi"] = null;
    if (upiId && club.currency === "INR") {
      const link = upiLink({ upiId, payee: club.displayName, amount: owed.total, note: member.memberCode });
      upi = { link, qr: await qrDataUrl(link, 320), label: fmt(t.payUpi, { amount: money(owed.total) }) };
    }
    dues = { total: fmt(t.duesTotal, { amount: money(owed.total) }), overdue: toMinor(owed.overdue) > 0 ? fmt(t.duesOverdue, { amount: money(owed.overdue) }) : null, upi };
  }

  // SC-7: how often this member's status was linked to a phone lately.
  const since = new Date(Date.now() - 30 * 86400_000);
  const linked = await tx
    .select({ at: auditEvents.createdAt })
    .from(auditEvents)
    .where(and(eq(auditEvents.memberId, member.id), eq(auditEvents.action, "MEMBER_PHONE_REMEMBERED"), gte(auditEvents.createdAt, since)))
    .orderBy(desc(auditEvents.createdAt))
    .limit(20);
  const linkedNotice = linked.length >= 2 ? fmt(t.linkedNotice, { n: linked.length, date: `${date(linked[0].at)} ${formatTime(linked[0].at, tz)}` }) : null;

  // History: recent visits, reports and progress.
  const visits = (await recentVisitsFor(tx, member.id, 5)).map((v) => ({
    id: v.id,
    date: date(v.checkInAt),
    time: formatTime(v.checkInAt, tz),
    open: v.status === "open",
    detail: v.status === "open" ? t.insideNow : v.durationMinutes !== null ? formatDuration(v.durationMinutes) : "—",
  }));
  const assessments = await tx
    .select({ id: nutritionAssessments.id, assessedOn: nutritionAssessments.assessedOn, weightKg: nutritionAssessments.weightKg })
    .from(nutritionAssessments)
    .where(and(eq(nutritionAssessments.memberId, member.id), isNull(nutritionAssessments.voidedAt)))
    .orderBy(desc(nutritionAssessments.assessedOn), desc(nutritionAssessments.createdAt));
  const progressData = weightProgress(assessments.map((a) => ({ assessedOn: a.assessedOn, weightKg: Number(a.weightKg) })));
  const progress = progressData
    ? progressData.change === 0
      ? fmt(t.weightSame, { latest: progressData.latest })
      : fmt(t.weightChange, { change: `${progressData.change > 0 ? "+" : "−"}${Math.abs(progressData.change)}`, first: progressData.first, latest: progressData.latest })
    : null;

  return {
    firstName: member.fullName.split(" ")[0],
    birthday: member.dateOfBirth !== null && member.dateOfBirth.slice(5) === today.slice(5),
    memberCode: member.memberCode,
    welcome: opts.via === "registration",
    inside: Boolean(open) && !stale,
    insideText: open && !stale ? fmt(t.checkedInSince, { time: formatTime(open.checkInAt, tz) }) : doneToday ? t.visitDone : t.notCheckedIn,
    doneToday: Boolean(doneToday),
    staleText: stale ? fmt(t.staleVisit, { date: date(stale.checkInAt) }) : null,
    pkg,
    next: next ? fmt(t.nextPackage, { name: next.name, date: date(next.startsOn) }) : null,
    alerts,
    canCheckIn,
    checkInLabel: usable || !billSingle ? t.checkInBtn : fmt(t.checkInSingle, { price: singlePrice }),
    cantReason: canCheckIn ? null : doneToday ? t.visitDoneText : t.cantCheckIn,
    dues,
    canRequestRenewal: view.kind !== "running" || alerts.length > 0,
    requireCode: rules["checkin.requireCode"],
    reconsentText: opts.reconsentText,
    family: opts.family,
    linkedNotice,
    whatsappClub: opts.whatsapp ? whatsappLink(opts.whatsapp, `Hello ${club.displayName}, this is ${member.fullName} (${member.memberCode}).`) : null,
    visits,
    reports: assessments.slice(0, 3).map((a) => ({ id: a.id, date: date(a.assessedOn), weight: `${Number(a.weightKg)} kg` })),
    progress,
    nextAssessment: member.nextAssessmentOn ? fmt(t.nextAssessment, { date: date(member.nextAssessmentOn) }) : null,
  };
}

/** Full lists for the member's history page. */
export async function memberHistory(tx: Tx, scope: ClubScope, member: Member) {
  const tz = scope.club.timezone;
  const visits = await recentVisitsFor(tx, member.id, 60);
  const bills = await tx.select().from(invoices).where(eq(invoices.memberId, member.id)).orderBy(desc(invoices.issuedAt)).limit(30);
  return {
    visits: visits.map((v) => ({
      id: v.id,
      date: formatDate(v.checkInAt, tz),
      in: formatTime(v.checkInAt, tz),
      out: v.checkOutAt ? formatTime(v.checkOutAt, tz) : null,
      duration: v.durationMinutes !== null && v.closedReason !== "cancelled" ? formatDuration(v.durationMinutes) : null,
      undone: v.closedReason === "cancelled" || v.reversedAt !== null,
    })),
    bills: bills.map((b) => ({
      id: b.id,
      number: b.number,
      date: formatDate(b.issuedAt, tz),
      description: b.description,
      total: formatMoney(b.total, scope.club.currency),
      void: b.status === "void",
      due: b.status === "issued" && toMinor(balanceDue(b)) > 0 ? formatMoney(balanceDue(b), scope.club.currency) : null,
    })),
  };
}

/** The member's own (not voided) assessment, or null. */
export async function ownAssessment(tx: Tx, memberId: string, assessmentId: string) {
  const [row] = await tx
    .select({ id: nutritionAssessments.id })
    .from(nutritionAssessments)
    .where(and(eq(nutritionAssessments.id, assessmentId), eq(nutritionAssessments.memberId, memberId), isNull(nutritionAssessments.voidedAt)))
    .limit(1);
  return row ?? null;
}


/** The club's notice text when it changed since the member last agreed (asked again at check-in), else null. */
export async function reconsentText(tx: Tx, clinicId: string, memberId: string, rules: RuleValues): Promise<string | null> {
  if (!rules["registration.reconsent"]) return null;
  const notice = await currentNotice(tx, clinicId, rules);
  const [latest] = await tx
    .select({ version: memberConsents.noticeVersion })
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, memberId), eq(memberConsents.purpose, "data_collection"), eq(memberConsents.granted, true)))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  return !latest || latest.version < notice.version ? notice.text : null;
}

/** The registration form's switches, from the club's rules. */
export function registerRulesOf(rules: RuleValues) {
  return {
    ageRequired: rules["registration.ageRequired"],
    weightRequired: rules["registration.weightRequired"],
    siteCode: rules["registration.requireSiteCode"],
    ageMin: rules["registration.ageMin"],
    askDob: rules["registration.askDateOfBirth"],
    askEmergency: rules["registration.askEmergency"],
    askHealth: rules["registration.askHealth"],
    askReferredBy: rules["registration.askReferredBy"],
  };
}

/** A request's answers, to fill the form again for a correction. */
export function requestInitial(r: RegistrationRequest) {
  const d = r.details ?? {};
  return {
    fullName: r.fullName,
    age: r.age,
    weightKg: r.weightKg,
    heightCm: r.heightCm,
    sex: r.sex,
    email: r.email,
    dateOfBirth: r.extra?.dateOfBirth ?? null,
    referredBy: r.referredBy,
    heardFrom: r.heardFrom,
    emergencyName: d.emergencyName ?? null,
    emergencyMobile: d.emergencyMobile ?? null,
    guardianName: d.guardianName ?? null,
    guardianMobile: d.guardianMobile ?? null,
    health: d.health ?? [],
    healthNote: d.healthNote ?? null,
  };
}
