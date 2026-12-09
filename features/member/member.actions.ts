"use server";

// Actions on the public member pages (club QR page). No member accounts:
// each action finds the club from the QR token, recognises the phone from
// its signed cookie, and rate-limits anything that could be guessed.
import { z } from "zod";
import { cookies } from "next/headers";
import { and, desc, eq } from "drizzle-orm";
import { fail, formDataToObject, fromZodError, ok, type ActionResult } from "@/lib/action-result";
import { recordAudit } from "@/lib/audit";
import { verifyCheckinCode } from "@/lib/checkin-code";
import { DEFAULT_COUNTRY_CODE } from "@/lib/config";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { memberConsents } from "@/lib/db/schema";
import { AppError, errorToResult } from "@/lib/errors";
import { normalizeMobile, maskName } from "@/lib/phone";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { registrationCookieName } from "@/lib/member-link";
import { checkbox, optionalEmail, optionalInt, optionalNumber, requiredText } from "@/lib/validation";
import { checkIn, checkOut } from "@/features/attendance/attendance.service";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { findMembersByMobile } from "@/features/members/members.service";
import { currentNotice, resubmitRequest, submitRegistration } from "@/features/members/registration.service";
import { clubScope } from "@/features/club/club-context";
import { clubByQr, forgetPhone, identify, rememberPhone, setRegistrationCookie, type QrClub } from "./member-session";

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

async function openClub(token: string): Promise<QrClub> {
  const club = await clubByQr(token);
  if (!club) throw new AppError("This club link is not valid. Please scan the QR code at the club again.");
  if (!club.open) throw new AppError("This club is not taking check-ins online right now. Please see reception.");
  return club;
}

async function limit(key: string, max: number, minutes: number) {
  const { allowed } = await withAppConnection((db) => rateLimit(db, key, { limit: max, windowMs: minutes * 60_000 }));
  if (!allowed) throw new AppError("Too many attempts. Please wait a few minutes and try again, or ask at reception.");
}

function parse<S extends z.ZodType>(schema: S, raw: FormData | Record<string, unknown>) {
  return schema.safeParse(raw instanceof FormData ? formDataToObject(raw) : raw);
}

// ---------------------------------------------------------------------------
// "Enter your mobile number"
// ---------------------------------------------------------------------------

export type IdentifyResult = { next: "status" } | { next: "choose"; options: { id: string; name: string }[] } | { next: "register"; mobile: string };

const identifySchema = z.object({ qrToken, mobile: mobileField, memberId: z.uuid().optional() });

export async function identifyMemberAction(raw: FormData | Record<string, unknown>): Promise<ActionResult<IdentifyResult>> {
  const parsed = parse(identifySchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  try {
    const club = await openClub(input.qrToken);
    const meta = await getRequestMeta();
    await limit(`member-identify:${club.clinicId}:${meta.ipAddress ?? "unknown"}`, 12, 10);
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const { rules } = await clubScope(tx, club.clinicId);
        const found = (await findMembersByMobile(tx, input.mobile)).filter((m) => m.status !== "blocked");
        if (found.length === 0) return { next: "register", mobile: input.mobile } as const;
        const chosen = input.memberId ? found.find((m) => m.id === input.memberId) : found.length === 1 ? found[0] : undefined;
        if (!chosen) return { next: "choose", options: found.map((m) => ({ id: m.id, name: maskName(m.fullName) })) } as const;
        if (chosen.status !== "active") throw new AppError("This membership is not active. Please see reception.");
        await rememberPhone(chosen, rules["checkin.rememberDays"]);
        await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "MEMBER_PHONE_REMEMBERED", targetType: "member", targetId: chosen.id, memberId: chosen.id, meta });
        return { next: "status" } as const;
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

// ---------------------------------------------------------------------------
// Registration
// ---------------------------------------------------------------------------

const registerSchema = z.object({
  qrToken,
  fullName: requiredText(100, "Your name"),
  mobile: mobileField,
  email: optionalEmail,
  sex: z.enum(["male", "female", "other"]).optional(),
  age: optionalInt(1, 120, "Age"),
  weightKg: optionalNumber(10, 400, "Weight"),
  heightCm: optionalNumber(50, 250, "Height"),
  consent: checkbox,
  noticeVersion: z.coerce.number().int().min(1),
  siteCode: z.string().trim().max(8).optional(),
});

export async function registerMemberAction(raw: FormData): Promise<ActionResult<{ approved: boolean }>> {
  const parsed = parse(registerSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  try {
    const club = await openClub(input.qrToken);
    const meta = await getRequestMeta();
    await limit(`member-register:${club.clinicId}:${meta.ipAddress ?? "unknown"}`, 5, 30);
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const { club: info, rules, today } = await clubScope(tx, club.clinicId);
        if (rules["registration.requireSiteCode"]) {
          const secret = await getCheckinSecret(tx, club.clinicId);
          if (!input.siteCode || !verifyCheckinCode(secret, rules["checkin.codeSeconds"], input.siteCode)) {
            throw new AppError("Enter the code shown at reception.", { siteCode: "The code shown at reception" });
          }
        }
        const { request, token, approved } = await submitRegistration(
          tx,
          info,
          { fullName: input.fullName, mobile: input.mobile, email: input.email ?? null, sex: input.sex ?? null, age: input.age, weightKg: input.weightKg, heightCm: input.heightCm, consent: input.consent, noticeVersion: input.noticeVersion },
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

const resubmitSchema = registerSchema.omit({ consent: true, noticeVersion: true, siteCode: true });

export async function resubmitRegistrationAction(raw: FormData): Promise<ActionResult<undefined>> {
  const parsed = parse(resubmitSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  try {
    const club = await openClub(input.qrToken);
    const meta = await getRequestMeta();
    await withClinic({ clinicId: club.clinicId }, async (tx) => {
      const { rules } = await clubScope(tx, club.clinicId);
      const who = await identify(tx, club.clinicId);
      if (who.kind !== "request") throw new AppError("There is no request waiting for a correction on this phone.");
      const token = (await cookies()).get(registrationCookieName(club.clinicId))?.value ?? "";
      await resubmitRequest(tx, token, { fullName: input.fullName, mobile: input.mobile, email: input.email ?? null, sex: input.sex ?? null, age: input.age, weightKg: input.weightKg, heightCm: input.heightCm }, rules);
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

const visitSchema = z.object({ qrToken, code: z.string().trim().max(8).optional(), reconsent: checkbox });

async function memberVisit(raw: FormData | Record<string, unknown>, direction: "in" | "out"): Promise<ActionResult<{ message: string }>> {
  const parsed = parse(visitSchema, raw);
  if (!parsed.success) return fromZodError(parsed.error);
  const input = parsed.data;
  try {
    const club = await openClub(input.qrToken);
    const meta = await getRequestMeta();
    return ok(
      await withClinic({ clinicId: club.clinicId }, async (tx) => {
        const { rules, today } = await clubScope(tx, club.clinicId);
        const who = await identify(tx, club.clinicId);
        if (who.kind !== "member") throw new AppError("Please enter your mobile number first.");
        const member = who.member;

        if (rules["checkin.requireCode"]) {
          await limit(`member-code:${member.id}`, 10, 10);
          const secret = await getCheckinSecret(tx, club.clinicId);
          if (!input.code || !verifyCheckinCode(secret, rules["checkin.codeSeconds"], input.code)) {
            await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: direction === "in" ? "CHECK_IN_REFUSED" : "CHECK_OUT_REFUSED", targetType: "member", targetId: member.id, memberId: member.id, outcome: "denied", details: { reason: "wrong code" }, meta });
            throw new AppError("That code is not right. Type the 4 digits shown at reception now.", { code: "Check the code at reception" });
          }
        }

        if (direction === "in") {
          await recordReconsentIfNeeded(tx, club.clinicId, member.id, rules, input.reconsent);
          const { visit, replayed } = await checkIn(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null }, today, rules });
          if (!replayed) await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "CHECK_IN", targetType: "visit", targetId: visit.id, memberId: member.id, details: { source: "member", billingStatus: visit.billingStatus }, meta });
          if (who.via === "registration") await rememberPhone(member, rules["checkin.rememberDays"]);
          return { message: replayed ? "You are already checked in." : visit.billingStatus === "to_bill" ? "Checked in. Please pay for this visit at reception." : "Checked in. Enjoy your session!" };
        }
        const { visit, replayed } = await checkOut(tx, { memberId: member.id, source: "member", actor: { type: "member", id: null } });
        if (!replayed) await recordAudit(tx, { clinicId: club.clinicId, actorType: "member", action: "CHECK_OUT", targetType: "visit", targetId: visit.id, memberId: member.id, details: { source: "member", durationMinutes: visit.durationMinutes }, meta });
        return { message: "Checked out. See you next time!" };
      }),
    );
  } catch (error) {
    return errorToResult(error);
  }
}

/** When the club's notice changed since the member agreed, the new one must be accepted at check-in. */
async function recordReconsentIfNeeded(tx: Tx, clinicId: string, memberId: string, rules: Parameters<typeof currentNotice>[2], agreed: boolean) {
  if (!rules["registration.reconsent"]) return;
  const notice = await currentNotice(tx, clinicId, rules);
  const [latest] = await tx
    .select({ version: memberConsents.noticeVersion })
    .from(memberConsents)
    .where(and(eq(memberConsents.memberId, memberId), eq(memberConsents.purpose, "data_collection"), eq(memberConsents.granted, true)))
    .orderBy(desc(memberConsents.createdAt))
    .limit(1);
  if (latest && latest.version >= notice.version) return;
  if (!agreed) throw new AppError("Please read the club's notice and tick the box to continue.", { reconsent: "Please agree to continue" });
  await tx.insert(memberConsents).values({ clinicId, memberId, purpose: "data_collection", noticeVersion: notice.version, granted: true, source: "member" });
}

export async function memberCheckInAction(raw: FormData): Promise<ActionResult<{ message: string }>> {
  return memberVisit(raw, "in");
}

export async function memberCheckOutAction(raw: FormData): Promise<ActionResult<{ message: string }>> {
  return memberVisit(raw, "out");
}

/** "Not you?" / "Start again": forgets this phone at this club. */
export async function forgetThisPhoneAction(raw: Record<string, unknown>): Promise<ActionResult<undefined>> {
  const parsed = parse(z.object({ qrToken }), raw);
  if (!parsed.success) return fail("Invalid club link");
  const club = await clubByQr(parsed.data.qrToken);
  if (club) await forgetPhone(club.clinicId);
  return ok();
}
