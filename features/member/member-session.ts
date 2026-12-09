import "server-only";

// Who is on a member page. There are no member accounts: a club is found
// from the QR token, and the phone is recognised by a signed cookie (a
// remembered member) or by the registration-status cookie of a request.
import { cookies } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { members } from "@/lib/db/schema";
import { decodeRemembered, encodeRemembered, registrationCookieName, rememberCookieName } from "@/lib/member-link";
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
  | { kind: "member"; member: Member; via: "remembered" | "registration" }
  | { kind: "request"; request: RegistrationRequest }
  | { kind: "none" };

/** Reads the phone's cookies for this club (inside the club's transaction). */
export async function identify(tx: Tx, clinicId: string): Promise<MemberIdentity> {
  const jar = await cookies();
  const remembered = decodeRemembered(jar.get(rememberCookieName(clinicId))?.value);
  if (remembered && remembered.clinicId === clinicId) {
    const [member] = await tx.select().from(members).where(eq(members.id, remembered.memberId)).limit(1);
    if (member && member.deviceVersion === remembered.deviceVersion && member.status === "active") return { kind: "member", member, via: "remembered" };
  }
  const regToken = jar.get(registrationCookieName(clinicId))?.value;
  if (regToken && regToken.length < 100) {
    const request = await requestByToken(tx, regToken);
    if (request && request.clinicId === clinicId) {
      if (request.status === "approved" && request.memberId) {
        const [member] = await tx.select().from(members).where(eq(members.id, request.memberId)).limit(1);
        if (member && member.status === "active") return { kind: "member", member, via: "registration" };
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

/** Remembers this phone for the member (session-only when the club's rule is 0 days). */
export async function rememberPhone(member: Pick<Member, "id" | "clinicId" | "deviceVersion">, days: number) {
  const jar = await cookies();
  const expiresAt = Date.now() + Math.max(days, 1) * 86400_000;
  jar.set(rememberCookieName(member.clinicId), encodeRemembered({ memberId: member.id, clinicId: member.clinicId, deviceVersion: member.deviceVersion, expiresAt }), {
    httpOnly: true,
    sameSite: "lax",
    secure: secure(),
    path: "/",
    ...(days > 0 ? { maxAge: days * 86400 } : {}),
  });
  expire(jar, registrationCookieName(member.clinicId));
}

export async function setRegistrationCookie(clinicId: string, token: string) {
  const jar = await cookies();
  jar.set(registrationCookieName(clinicId), token, { httpOnly: true, sameSite: "lax", secure: secure(), path: "/", maxAge: 30 * 86400 });
}

export async function forgetPhone(clinicId: string) {
  const jar = await cookies();
  expire(jar, rememberCookieName(clinicId));
  expire(jar, registrationCookieName(clinicId));
}
