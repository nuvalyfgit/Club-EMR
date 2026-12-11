import "server-only";

// Who is on a member page. There are no member accounts: a club is found
// from the QR token, and the phone is recognised by a signed cookie (a
// remembered member) or by the registration-status cookie of a request.
import { cookies } from "next/headers";
import { eq, inArray, sql } from "drizzle-orm";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { members } from "@/lib/db/schema";
import {
  currentMemberCookieName,
  decodeRememberedList,
  encodeRememberedList,
  registrationCookieName,
  rememberCookieName,
  signShort,
  verifyShort,
  withRemembered,
} from "@/lib/member-link";
import { requestByToken, type RegistrationRequest } from "@/features/members/registration.service";
import type { Member } from "@/features/members/members.service";
import { clubScope, type ClubScope } from "@/features/club/club-context";

export type QrClub = { clinicId: string; organizationId: string; name: string; code: string; open: boolean };

const TOKEN = /^[A-Za-z0-9_-]{16,80}$/;

/** The club behind a QR token, or null. `open` is false for a suspended club or organisation. */
export async function clubByQr(token: string): Promise<QrClub | null> {
  if (!TOKEN.test(token)) return null;
  const rows = await withAppConnection((db) =>
    db.execute<{ clinic_id: string; organization_id: string; name: string; code: string; status: string; org_status: string }>(sql`select * from app.club_by_qr(${token})`),
  );
  const row = rows[0];
  if (!row) return null;
  return { clinicId: row.clinic_id, organizationId: row.organization_id, name: row.name, code: row.code, open: row.status === "active" && row.org_status === "active" };
}

export type MemberIdentity =
  | { kind: "member"; member: Member; via: "remembered" | "registration"; family: number }
  /** The phone remembers several members (a family) and none is chosen yet. */
  | { kind: "choose"; options: Member[] }
  | { kind: "request"; request: RegistrationRequest }
  | { kind: "none" };

/** The members this phone remembers at this club who can still use it (active, not signed out by reception). */
export async function rememberedMembers(tx: Tx, clinicId: string): Promise<Member[]> {
  const jar = await cookies();
  const list = decodeRememberedList(jar.get(rememberCookieName(clinicId))?.value).filter((r) => r.clinicId === clinicId);
  if (list.length === 0) return [];
  const rows = await tx.select().from(members).where(inArray(members.id, list.map((r) => r.memberId)));
  return list.flatMap((r) => rows.filter((m) => m.id === r.memberId && m.deviceVersion === r.deviceVersion && m.status === "active"));
}

/** Reads the phone's cookies for this club (inside the club's transaction). */
export async function identify(tx: Tx, clinicId: string): Promise<MemberIdentity> {
  const jar = await cookies();
  const remembered = await rememberedMembers(tx, clinicId);
  if (remembered.length === 1) return { kind: "member", member: remembered[0], via: "remembered", family: 1 };
  if (remembered.length > 1) {
    const current = verifyShort("member-current", jar.get(currentMemberCookieName(clinicId))?.value);
    const chosen = remembered.find((m) => m.id === current);
    return chosen ? { kind: "member", member: chosen, via: "remembered", family: remembered.length } : { kind: "choose", options: remembered };
  }
  const regToken = jar.get(registrationCookieName(clinicId))?.value;
  if (regToken && regToken.length < 100) {
    const request = await requestByToken(tx, regToken);
    if (request && request.clinicId === clinicId) {
      if (request.status === "approved" && request.memberId) {
        const [member] = await tx.select().from(members).where(eq(members.id, request.memberId)).limit(1);
        if (member && member.status === "active") return { kind: "member", member, via: "registration", family: 1 };
      }
      return { kind: "request", request };
    }
  }
  return { kind: "none" };
}

/** Runs `fn` in the club's scope with the phone's identity. */
export async function withMemberPage<T>(club: QrClub, fn: (tx: Tx, scope: ClubScope, who: MemberIdentity) => Promise<T>): Promise<T> {
  return withClinic({ clinicId: club.clinicId }, async (tx) => {
    const scope = await clubScope(tx, club.clinicId);
    return fn(tx, scope, await identify(tx, club.clinicId));
  });
}

const secure = () => (process.env.AUTH_URL ?? "").startsWith("https://");

// "__Secure-" cookies are only replaced by a Secure cookie, so expire them explicitly.
function expire(jar: Awaited<ReturnType<typeof cookies>>, name: string) {
  jar.set(name, "", { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 0 });
}

/**
 * Remembers this phone for the member (session-only when the club's rule is 0
 * days), alongside any other members it already remembers at this club, and
 * makes them the one using the phone now.
 */
export async function rememberPhone(member: Pick<Member, "id" | "clinicId" | "deviceVersion">, days: number) {
  const jar = await cookies();
  const expiresAt = Date.now() + Math.max(days, 1) * 86400_000;
  const existing = decodeRememberedList(jar.get(rememberCookieName(member.clinicId))?.value).filter((r) => r.clinicId === member.clinicId);
  const list = withRemembered(existing, { memberId: member.id, clinicId: member.clinicId, deviceVersion: member.deviceVersion, expiresAt });
  jar.set(rememberCookieName(member.clinicId), encodeRememberedList(list), {
    httpOnly: true,
    sameSite: "lax",
    secure: secure(),
    path: "/",
    ...(days > 0 ? { maxAge: days * 86400 } : {}),
  });
  await chooseMember(member.clinicId, member.id);
  expire(jar, registrationCookieName(member.clinicId));
}

/** Which remembered member is using the phone now (until the browser closes, at most 12 hours). */
export async function chooseMember(clinicId: string, memberId: string) {
  const jar = await cookies();
  jar.set(currentMemberCookieName(clinicId), signShort("member-current", memberId, 12 * 3600), { httpOnly: true, sameSite: "lax", secure: secure(), path: "/" });
}

/** "Switch member": back to the "Who is checking in?" list. */
export async function clearChosenMember(clinicId: string) {
  expire(await cookies(), currentMemberCookieName(clinicId));
}

export async function setRegistrationCookie(clinicId: string, token: string) {
  const jar = await cookies();
  jar.set(registrationCookieName(clinicId), token, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 30 * 86400 });
}

export async function forgetPhone(clinicId: string) {
  const jar = await cookies();
  expire(jar, rememberCookieName(clinicId));
  expire(jar, registrationCookieName(clinicId));
  expire(jar, currentMemberCookieName(clinicId));
}
