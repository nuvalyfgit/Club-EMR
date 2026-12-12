"use server";

// Actions on the public member pages (club QR page). No member accounts:
// each action finds the club from the QR token, recognises the phone from
// its signed cookie, and rate-limits anything that could be guessed.
//
// Privacy (MB-1): typing a number alone never shows a member's status. With
// the reception code on, the code must be entered first; with it off, only a
// masked name is shown until the person confirms by checking in. Only then is
// the phone remembered.
import { z } from "zod";
import { HEARD_FROM } from "@/features/members/heard-from";
import { cookies } from "next/headers";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { fail, formDataToObject, fromZodError, ok, type ActionResult } from "@/lib/action-result";
import { recordAudit } from "@/lib/audit";
import { verifyCheckinCode } from "@/lib/checkin-code";
import { DEFAULT_COUNTRY_CODE } from "@/lib/config";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { memberConsents, members, registrationRequests, subscriptions, visitSessions } from "@/lib/db/schema";
import { AppError, errorToResult } from "@/lib/errors";
import { formatDate, formatTime } from "@/lib/format";
import { fmt, isLang, type MemberText } from "@/lib/i18n/member";
import { notifyLive } from "@/lib/live";
import { formatMoney, toMinor } from "@/lib/money";
import { normalizeMobile, maskName } from "@/lib/phone";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { registrationCookieName } from "@/lib/member-link";
import { toZonedDateTime } from "@/lib/time";
import { checkbox, optionalEmail, optionalInt, optionalNumber, optionalText, requiredText, stringList } from "@/lib/validation";
import { checkIn, checkOut, VisitDoneError } from "@/features/attendance/attendance.service";
import { formatDuration, visitsRemaining } from "@/features/attendance/visit-rules";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { findMembersByMobile, type Member } from "@/features/members/members.service";
import { currentNotice, resubmitRequest, submitRegistration } from "@/features/members/registration.service";
import { clubScope } from "@/features/club/club-context";
import type { RuleValues } from "@/lib/club-rules/registry";
import { isHealthFlag } from "./health-flags";
import { memberLang, saveLangCookie } from "./language";
import { chooseMember, clearChosenMember, clubByQr, forgetPhone, identify, rememberedMembers, rememberPhone, setRegistrationCookie, type QrClub } from "./member-session";

const qrToken = z.string().regex(/^[A-Za-z0-9_-]{16,80}$/, "Invalid club link");

const mobileField = z
  .string({ message: "Enter your mobile number" })
  .trim()
  .transform((v, ctx) => {
    const n = normalizeMobile(v, DEFAULT_COUNTRY_CODE);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" });
      return z.NEVER;
    }
    return n;
  });

/** An optional second mobile number (emergency contact, guardian). */
const optionalMobile = z
  .string()
  .trim()
  .optional()
  .transform((v, ctx) => {
    if (!v) return undefined;
    const n = normalizeMobile(v, DEFAULT_COUNTRY_CODE);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid mobile number" });
      return z.NEVER;
    }
    return n;
  });

const optionalDate = z
  .string()
  .trim()
  .optional()
  .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter a date")
  .transform((v) => v || undefined);

const codeField = z.string().trim().max(8).optional();

async function openClub(token: string, t: MemberText): Promise<QrClub> {
  const club = await clubByQr(token);
  if (!club) throw new AppError(t.badLink);
  if (!club.open) throw new AppError(t.notTaking);
  return club;
}

async function limit(key: string, max: number, minutes: number, t: MemberText) {
  const { allowed } = await withAppConnection((db) => rateLimit(db, key, { limit: max, windowMs: minutes * 60_000 }));
  if (!allowed) throw new AppError(t.tooMany);
}

function parse<S extends z.ZodType>(schema: S, raw: FormData | Record<string, unknown>) {
  return schema.safeParse(raw instanceof FormData ? formDataToObject(raw) : raw);
}

/** The member's own clinic view of a date ("10 Dec 2026"). */
const day = (d: Date | string, tz: string) => formatDate(d, tz);

/** Whether the notice changed since the member last agreed (null: nothing to ask). */
async function reconsentNeeded(tx: Tx, clinicId: string, memberId: string, rules: RuleValues): Promise<{ version: number; text: string } | null> {
  if (!rules["registration.reconsent"]) return null;
  const notice = await currentNotice(tx, clinicId, rules);
  const [latest] = await tx
    .select({ version: memberConsents.noticeVersion })
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, memberId), eq(memberConsents.purpose, "data_collection"), eq(memberConsents.granted, true)))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  return latest && latest.version >= notice.version ? null : notice;
}

/** Records agreement to a changed notice at check-in, or refuses without it. */
async function recordReconsentIfNeeded(tx: Tx, clinicId: string, memberId: string, rules: RuleValues, agreed: boolean, t: MemberText) {
  const notice = await reconsentNeeded(tx, clinicId, memberId, rules);
  if (!notice) return;
  if (!agreed) throw new AppError(t.agreeNoticeErr, { reconsent: t.agreeNoticeErr });
  await tx.insert(memberConsents).values({ clinicId, memberId, purpose: "data_collection", noticeVersion: notice.version, granted: true, source: "member" });
}

async function verifyCode(tx: Tx, clinicId: string, rules: RuleValues, code: string | undefined): Promise<boolean> {
  const secret = await getCheckinSecret(tx, clinicId);
  return Boolean(code) && verifyCheckinCode(secret, rules["checkin.codeSeconds"], code!);
}

// ---------------------------------------------------------------------------
// "Enter your mobile number"
// ---------------------------------------------------------------------------

export type IdentifyResult =
  | { next: "status" }
  | { next: "choose"; options: { id: string; name: string }[] }
  | { next: "register"; mobile: string }
  /** A request for this number is already waiting at reception (shown without its details). */
  | { next: "waiting"; name: string }
  /** A member of another club in the organisation (MB-10): only that club's name is shown. */
  | { next: "elsewhere"; club: string; mobile: string }
  /** The reception code is needed before the status shows. */
  | { next: "code"; memberId: string; name: string }
  /** Masked name only: confirming checks the member in and remembers the phone. */
  | { next: "confirm"; memberId: string; name: string; reconsent: { version: number; text: string } | null };

const identifySchema = z.object({ qrToken, mobile: mobileField, memberId: z.uuid().optional(), code: codeField });

/** "Pr•• K. · 0007": a masked name, told apart from a family member's by the end of the member ID. */
function chooserName(m: Pick<Member, "fullName" | "memberCode">): string {
  const digits = m.memberCode.replace(/\D/g, "");
  return digits ? `${maskName(m.fullName)} · ${digits.slice(-4)}` : maskName(m.fullName);
}

export async function identifyMemberAction(raw: FormData | Record<string, unknown>): Promise<ActionResult<IdentifyResult>> {
  const parsed = parse(identifySchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  const { t } = await memberLang();
  try {
    const club = await openClub(input.qrToken, t);
    const meta = await getRequestMeta();
    // Per number (guessing one member), with a high ceiling per network (a club's Wi-Fi is shared).
    await limit(`member-identify-ip:${club.clinicId}:${meta.ipAddress ?? "unknown"}`, 100, 10, t);
    await limit(`member-identify:${club.clinicId}:${input.mobile}`, 10, 10, t);
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx): Promise<IdentifyResult> => {
        const { rules } = await clubScope(tx, club.clinicId);
        const found = await findMembersByMobile(tx, input.mobile);
        if (found.length === 0) {
          const [waiting] = await tx
            .select({ fullName: registrationRequests.fullName })
            .from(registrationRequests)
            .where(and(eq(registrationRequests.mobile, input.mobile), inArray(registrationRequests.status, ["pending", "correction_requested"])))
            .limit(1);
          if (waiting) return { next: "waiting", name: maskName(waiting.fullName) };
          const rows = await tx.execute<{ club: string | null }>(sql`select app.member_club_in_org(${club.organizationId}, ${club.clinicId}, ${input.mobile}) as club`);
          if (rows[0]?.club) return { next: "elsewhere", club: rows[0].club, mobile: input.mobile };
          return { next: "register", mobile: input.mobile };
        }
        const usable = found.filter((m) => m.status === "active");
        // Blocked or inactive: never send them to "Join" (the number is taken).
        if (usable.length === 0) throw new AppError(t.notActive);
        const chosen = input.memberId ? usable.find((m) => m.id === input.memberId) : usable.length === 1 ? usable[0] : undefined;
        if (!chosen) return { next: "choose", options: usable.map((m) => ({ id: m.id, name: chooserName(m) })) };

        if (!rules["checkin.requireCode"]) {
          return { next: "confirm", memberId: chosen.id, name: maskName(chosen.fullName), reconsent: await reconsentNeeded(tx, club.clinicId, chosen.id, rules) };
        }
        if (!input.code) return { next: "code", memberId: chosen.id, name: maskName(chosen.fullName) };
        await limit(`member-identify-code:${club.clinicId}:${input.mobile}`, 6, 10, t);
        if (!(await verifyCode(tx, club.clinicId, rules, input.code))) {
          await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "MEMBER_PHONE_REFUSED", targetType: "member", targetId: chosen.id, memberId: chosen.id, outcome: "denied", details: { reason: "wrong code" }, meta });
          throw new AppError(t.wrongCode, { code: t.wrongCode });
        }
        await rememberPhone(chosen, rules["checkin.rememberDays"]);
        await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "MEMBER_PHONE_REMEMBERED", targetType: "member", targetId: chosen.id, memberId: chosen.id, details: { via: "code" }, meta });
        return { next: "status" };
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

const registerFields = {
  qrToken,
  fullName: requiredText(100, "Your name"),
  mobile: mobileField,
  email: optionalEmail,
  sex: z.enum(["male", "female", "other"]).optional(),
  age: optionalInt(1, 120, "Age"),
  weightKg: optionalNumber(10, 400, "Weight"),
  heightCm: optionalNumber(50, 250, "Height"),
  dateOfBirth: optionalDate,
  referredBy: optionalText(200),
  // Absent: the form did not ask. Empty: asked and left blank (refused when the club asks it).
  heardFrom: z.union([z.literal(""), z.enum(HEARD_FROM)]).optional().transform((v) => (v === undefined ? undefined : v || null)),
  emergencyName: optionalText(100),
  emergencyMobile: optionalMobile,
  guardianName: optionalText(100),
  guardianMobile: optionalMobile,
  guardianConsent: checkbox,
  health: stringList.transform((list) => list.filter(isHealthFlag)),
  healthNote: optionalText(300),
};

const registerSchema = z.object({
  ...registerFields,
  consent: checkbox,
  noticeVersion: z.coerce.number().int().min(1),
  siteCode: codeField,
});

type RegisterFields = z.infer<z.ZodObject<typeof registerFields>>;

function detailsOf(input: RegisterFields) {
  return {
    emergencyName: input.emergencyName,
    emergencyMobile: input.emergencyMobile,
    guardianName: input.guardianName,
    guardianMobile: input.guardianMobile,
    health: input.health,
    healthNote: input.healthNote,
  };
}

export async function registerMemberAction(raw: FormData): Promise<ActionResult<{ approved: boolean }>> {
  const parsed = parse(registerSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  const { lang, t } = await memberLang();
  try {
    const club = await openClub(input.qrToken, t);
    const meta = await getRequestMeta();
    await limit(`member-register-m:${club.clinicId}:${input.mobile}`, 5, 30, t);
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const { club: info, rules, today } = await clubScope(tx, club.clinicId);
        if (rules["registration.requireSiteCode"]) {
          if (!(await verifyCode(tx, club.clinicId, rules, input.siteCode))) {
            throw new AppError("Enter the code shown at reception.", { siteCode: "The code shown at reception" });
          }
        } else {
          // Without the code, a sign-up drive on one network still has room; with it, the code proves presence.
          await limit(`member-register-ip:${club.clinicId}:${meta.ipAddress ?? "unknown"}`, 60, 30, t);
        }
        const { request, token, approved } = await submitRegistration(
          tx,
          info,
          {
            fullName: input.fullName,
            mobile: input.mobile,
            email: input.email ?? null,
            sex: input.sex ?? null,
            age: input.age,
            weightKg: input.weightKg,
            heightCm: input.heightCm,
            consent: input.consent,
            noticeVersion: input.noticeVersion,
            dateOfBirth: input.dateOfBirth ?? null,
            referredBy: input.referredBy ?? null,
            heardFrom: input.heardFrom,
            details: detailsOf(input),
            language: lang,
            guardianConsent: input.guardianConsent,
          },
          rules,
          today,
        );
        await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "REGISTRATION_SUBMITTED", targetType: "registration", targetId: request.id, details: { source: "qr" }, meta });
        if (approved) {
          await recordAudit(tx, { clinicId: club.clinicId, actorType: "system", action: "REGISTRATION_APPROVED", targetType: "registration", targetId: request.id, memberId: approved.member.id, details: { memberCode: approved.member.memberCode, source: "automatic" } });
          await rememberPhone(approved.member, rules["checkin.rememberDays"]);
        } else {
          await setRegistrationCookie(club.clinicId, token);
        }
        return { approved: Boolean(approved) };
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

const resubmitSchema = z.object(registerFields);

export async function resubmitRegistrationAction(raw: FormData): Promise<ActionResult<undefined>> {
  const parsed = parse(resubmitSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  const { lang, t } = await memberLang();
  try {
    const club = await openClub(input.qrToken, t);
    const meta = await getRequestMeta();
    await withClinic({ clinicId: club.clinicId }, async (tx) => {
      const { rules, today } = await clubScope(tx, club.clinicId);
      const who = await identify(tx, club.clinicId);
      if (who.kind !== "request") throw new AppError("There is no request waiting for a correction on this phone.");
      const token = (await cookies()).get(registrationCookieName(club.clinicId))?.value ?? "";
      await resubmitRequest(
        tx,
        token,
        {
          fullName: input.fullName,
          mobile: input.mobile,
          email: input.email ?? null,
          sex: input.sex ?? null,
          age: input.age,
          weightKg: input.weightKg,
          heightCm: input.heightCm,
          dateOfBirth: input.dateOfBirth ?? null,
          referredBy: input.referredBy ?? null,
          heardFrom: input.heardFrom,
          details: detailsOf(input),
          language: lang,
          guardianConsent: input.guardianConsent,
        },
        rules,
        today,
      );
      await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "REGISTRATION_RESUBMITTED", targetType: "registration", targetId: who.request.id, meta });
    });
    return ok();
  } catch (error) {
    return errorToResult(error);
  }
}

// ---------------------------------------------------------------------------
// Check in / check out from the member's phone
// ---------------------------------------------------------------------------

export type VisitSummary = { checkedIn: string; checkedOut: string; duration: string | null; visits: string | null; validUntil: string | null };
/** `note`: a small celebration (a round-number visit), shown softly under the message. */
export type VisitResult = { message: string; warning: string | null; summary: VisitSummary | null; note?: string | null };

/** Visits worth a word of thanks: the 25th and the 50th (client's choice). */
function isMilestone(n: number): boolean {
  return n === 25 || n === 50;
}

/** Checks the member in (closing a visit left open on an earlier day first). */
async function doCheckIn(tx: Tx, member: Member, scope: Awaited<ReturnType<typeof clubScope>>, t: MemberText, meta: Awaited<ReturnType<typeof getRequestMeta>>): Promise<VisitResult> {
  const { club: info, rules, today } = scope;
  let checked: Awaited<ReturnType<typeof checkIn>>;
  try {
    checked = await checkIn(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null }, today, rules, timeZone: info.timezone });
  } catch (error) {
    // Today's visit is already complete (one visit a day): not an error; the page then shows it.
    if (error instanceof VisitDoneError) return { message: t.visitDoneText, warning: null, summary: null };
    throw error;
  }
  const { visit, replayed, closedStale, overdue } = checked;
  if (closedStale) {
    await recordAudit(tx, { clinicId: info.id, actorType: "system", action: "CHECK_OUT", targetType: "visit", targetId: closedStale.id, memberId: member.id, details: { source: "auto", reason: "left open from an earlier day" } });
  }
  if (!replayed) await recordAudit(tx, { clinicId: info.id, actorType: "member", action: "CHECK_IN", targetType: "visit", targetId: visit.id, memberId: member.id, details: { source: "member", billingStatus: visit.billingStatus }, meta });
  // "Visit 4 of 10": where they are on the package, said at the moment it matters.
  const [sub] = !replayed && visit.subscriptionId ? await tx.select().from(subscriptions).where(eq(subscriptions.id, visit.subscriptionId)).limit(1) : [];
  const message = replayed
    ? t.alreadyIn
    : closedStale
      ? fmt(t.closedStaleAndIn, { date: day(closedStale.checkInAt, info.timezone) })
      : visit.billingStatus === "to_bill"
        ? t.checkedInPay
        : sub
          ? fmt(t.checkedInVisit, { n: sub.visitsConsumed + sub.visitsReserved, total: sub.visitsAllocated })
          : t.checkedIn;
  const warning = rules["checkin.dues"] !== "off" && toMinor(overdue) > 0 ? fmt(t.overdueWarn, { amount: formatMoney(overdue, info.currency) }) : null;
  let note: string | null = null;
  if (!replayed) {
    const [row] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(visitSessions)
      .where(and(eq(visitSessions.memberId, member.id), isNull(visitSessions.reversedAt), sql`coalesce(${visitSessions.closedReason}, '') <> 'cancelled'`));
    if (row && isMilestone(Number(row.n))) note = fmt(t.milestone, { n: Number(row.n) });
  }
  return { message, warning, summary: null, note };
}

const visitSchema = z.object({ qrToken, code: codeField, reconsent: checkbox });

async function memberVisit(raw: FormData | Record<string, unknown>, direction: "in" | "out"): Promise<ActionResult<VisitResult>> {
  const parsed = parse(visitSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  const { t } = await memberLang();
  try {
    const club = await openClub(input.qrToken, t);
    const meta = await getRequestMeta();
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const scope = await clubScope(tx, club.clinicId);
        const { club: info, rules, today } = scope;
        const who = await identify(tx, club.clinicId);
        if (who.kind !== "member") throw new AppError(t.enterMobileFirst);
        const member = who.member;

        if (rules["checkin.requireCode"]) {
          await limit(`member-code:${member.id}`, 10, 10, t);
          if (!(await verifyCode(tx, club.clinicId, rules, input.code))) {
            await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: direction === "in" ? "CHECK_IN_REFUSED" : "CHECK_OUT_REFUSED", targetType: "member", targetId: member.id, memberId: member.id, outcome: "denied", details: { reason: "wrong code" }, meta });
            throw new AppError(t.wrongCode, { code: t.wrongCode });
          }
        }

        if (direction === "in") {
          await recordReconsentIfNeeded(tx, club.clinicId, member.id, rules, input.reconsent, t);
          const result = await doCheckIn(tx, member, scope, t, meta);
          if (who.via === "registration") await rememberPhone(member, rules["checkin.rememberDays"]);
          return result;
        }
        const { visit, replayed } = await checkOut(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null }, club: { today, timeZone: info.timezone, closingTime: rules["checkin.closingTime"] } });
        if (!replayed) await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "CHECK_OUT", targetType: "visit", targetId: visit.id, memberId: member.id, details: { source: "member", durationMinutes: visit.durationMinutes }, meta });

        // The check-out summary: times, time inside, and the package after this visit.
        let visits: string | null = null;
        let validUntil: string | null = null;
        if (visit.subscriptionId) {
          const [sub] = await tx.select().from(subscriptions).where(eq(subscriptions.id, visit.subscriptionId)).limit(1);
          if (sub) {
            visits = fmt(t.summaryVisits, { used: sub.visitsConsumed + sub.visitsReserved, total: sub.visitsAllocated, left: visitsRemaining(sub) });
            validUntil = sub.endsOn ? fmt(t.summaryValid, { date: day(sub.endsOn, info.timezone) }) : null;
          }
        }
        const sameDay = visit.checkOutAt && toZonedDateTime(visit.checkInAt, info.timezone).date === toZonedDateTime(visit.checkOutAt, info.timezone).date;
        const when = (d: Date) => (sameDay ? formatTime(d, info.timezone) : `${day(d, info.timezone)} ${formatTime(d, info.timezone)}`);
        return {
          message: t.checkedOut,
          warning: null,
          summary: {
            checkedIn: when(visit.checkInAt),
            checkedOut: visit.checkOutAt ? when(visit.checkOutAt) : "—",
            duration: visit.durationMinutes !== null ? formatDuration(visit.durationMinutes) : null,
            visits,
            validUntil,
          },
        };
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

export async function memberCheckInAction(raw: FormData): Promise<ActionResult<VisitResult>> {
  return memberVisit(raw, "in");
}

export async function memberCheckOutAction(raw: FormData): Promise<ActionResult<VisitResult>> {
  return memberVisit(raw, "out");
}

/**
 * The first check-in from a phone when the reception code is off: the person
 * saw only a masked name and confirms it is them by checking in. The phone is
 * remembered once that check-in is recorded.
 */
const confirmSchema = z.object({ qrToken, mobile: mobileField, memberId: z.uuid(), reconsent: checkbox });

export async function confirmAndCheckInAction(raw: FormData): Promise<ActionResult<VisitResult>> {
  const parsed = parse(confirmSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  const { t } = await memberLang();
  try {
    const club = await openClub(input.qrToken, t);
    const meta = await getRequestMeta();
    await limit(`member-confirm:${club.clinicId}:${input.mobile}`, 6, 10, t);
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const scope = await clubScope(tx, club.clinicId);
        const { rules } = scope;
        // The code rule may have been switched on meanwhile: then the code step is the way in.
        if (rules["checkin.requireCode"]) throw new AppError(t.enterMobileFirst);
        const member = (await findMembersByMobile(tx, input.mobile)).find((m) => m.id === input.memberId && m.status === "active");
        if (!member) throw new AppError(t.notActive);
        await recordReconsentIfNeeded(tx, club.clinicId, member.id, rules, input.reconsent, t);
        const result = await doCheckIn(tx, member, scope, t, meta);
        await rememberPhone(member, rules["checkin.rememberDays"]);
        await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "MEMBER_PHONE_REMEMBERED", targetType: "member", targetId: member.id, memberId: member.id, details: { via: "check_in" }, meta });
        return result;
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

// ---------------------------------------------------------------------------
// Renewal request, language, family phones
// ---------------------------------------------------------------------------

/** "Ask reception to renew": recorded for reception (audit + live update), at most 3 a day. */
export async function requestRenewalAction(raw: Record<string, unknown>): Promise<ActionResult<{ message: string }>> {
  const parsed = parse(z.object({ qrToken }), raw);
  if (!parsed.success) return fail("Invalid club link");
  const { t } = await memberLang();
  try {
    const club = await openClub(parsed.data.qrToken, t);
    const meta = await getRequestMeta();
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const who = await identify(tx, club.clinicId);
        if (who.kind !== "member") throw new AppError(t.enterMobileFirst);
        await limit(`member-renewal:${who.member.id}`, 3, 24 * 60, t);
        await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "RENEWAL_REQUESTED", targetType: "member", targetId: who.member.id, memberId: who.member.id, details: { source: "member_page" }, meta });
        await notifyLive(tx, { c: club.clinicId, k: "member", m: who.member.id });
        return { message: t.renewalRequested };
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

/** The member pages' language toggle; saved on the member too when the phone knows them. */
export async function setLanguageAction(raw: Record<string, unknown>): Promise<ActionResult<undefined>> {
  const parsed = parse(z.object({ qrToken: qrToken.optional(), lang: z.string() }), raw);
  if (!parsed.success || !isLang(parsed.data.lang)) return fail("Choose a language");
  const lang = parsed.data.lang;
  await saveLangCookie(lang);
  if (parsed.data.qrToken) {
    const club = await clubByQr(parsed.data.qrToken);
    if (club?.open) {
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const who = await identify(tx, club.clinicId);
        if (who.kind === "member" && who.member.language !== lang) {
          await tx.update(members).set({ language: lang, updatedAt: new Date() }).where(eq(members.id, who.member.id));
        }
      }).catch(() => undefined);
    }
  }
  return ok();
}

/** A family phone: picks which remembered member is using it now. */
export async function chooseRememberedAction(raw: Record<string, unknown>): Promise<ActionResult<undefined>> {
  const parsed = parse(z.object({ qrToken, memberId: z.uuid() }), raw);
  if (!parsed.success) return fail("Invalid choice");
  const club = await clubByQr(parsed.data.qrToken);
  if (!club) return fail("Invalid club link");
  const known = await withClinic({ clinicId: club.clinicId }, (tx) => rememberedMembers(tx, club.clinicId));
  if (!known.some((m) => m.id === parsed.data.memberId)) return fail("This phone does not know that member any more. Enter the mobile number again.");
  await chooseMember(club.clinicId, parsed.data.memberId);
  return ok();
}

/** "Switch member" on a family phone. */
export async function switchMemberAction(raw: Record<string, unknown>): Promise<ActionResult<undefined>> {
  const parsed = parse(z.object({ qrToken }), raw);
  if (!parsed.success) return fail("Invalid club link");
  const club = await clubByQr(parsed.data.qrToken);
  if (club) await clearChosenMember(club.clinicId);
  return ok();
}

/** "Not you?" / "Start again": forgets this phone at this club. */
export async function forgetThisPhoneAction(raw: Record<string, unknown>): Promise<ActionResult<undefined>> {
  const parsed = parse(z.object({ qrToken }), raw);
  if (!parsed.success) return fail("Invalid club link");
  const club = await clubByQr(parsed.data.qrToken);
  if (club) await forgetPhone(club.clinicId);
  return ok();
}
