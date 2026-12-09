import "server-only";

// Shared report links (/r/<token>): the token is stored only as a hash. A
// link works until it expires or is revoked, and, by the club's rule, opens
// only after the last 4 digits of the member's mobile are entered (5 wrong
// tries lock it).
import { cookies } from "next/headers";
import { eq, sql } from "drizzle-orm";
import { withAppConnection, withClinic, type Tx } from "@/lib/db";
import { members, reportShares } from "@/lib/db/schema";
import { hashToken, signShort, verifyShort } from "@/lib/member-link";
import { clubScope, type ClubScope } from "@/features/club/club-context";

export const MAX_FAILED_CHECKS = 5;
const TOKEN = /^[A-Za-z0-9_-]{20,80}$/;

export type ShareState = "ok" | "verify" | "expired" | "revoked" | "locked" | "missing";

export function shareCookieName(hash: string) {
  const secure = (process.env.AUTH_URL ?? "").startsWith("https://");
  return `${secure ? "__Secure-" : ""}nuvaclub.rv.${hash.slice(0, 10)}`;
}

export async function shareClub(token: string): Promise<{ clinicId: string; hash: string } | null> {
  if (!TOKEN.test(token)) return null;
  const hash = hashToken(token);
  const rows = await withAppConnection((db) => db.execute<{ clinic_id: string | null }>(sql`select app.report_share_club(${hash}) as clinic_id`));
  const clinicId = rows[0]?.clinic_id;
  return clinicId ? { clinicId, hash } : null;
}

export type OpenShare = { share: typeof reportShares.$inferSelect; member: { id: string; fullName: string; mobile: string }; scope: ClubScope; state: ShareState };

/** Loads a share in its club's scope and works out whether it may be shown now. */
export async function withShare<T>(token: string, fn: (tx: Tx, open: OpenShare) => Promise<T>): Promise<T | null> {
  const found = await shareClub(token);
  if (!found) return null;
  const jar = await cookies();
  const verified = verifyShort("report", jar.get(shareCookieName(found.hash))?.value) === found.hash;
  return withClinic({ clinicId: found.clinicId }, async (tx) => {
    const [share] = await tx.select().from(reportShares).where(eq(reportShares.tokenHash, found.hash)).limit(1);
    if (!share) return null;
    const [member] = await tx.select({ id: members.id, fullName: members.fullName, mobile: members.mobile }).from(members).where(eq(members.id, share.memberId)).limit(1);
    if (!member) return null;
    const scope = await clubScope(tx, found.clinicId);
    const state: ShareState = share.revokedAt
      ? "revoked"
      : share.expiresAt < new Date()
        ? "expired"
        : share.failedChecks >= MAX_FAILED_CHECKS
          ? "locked"
          : scope.rules["sharing.verify"] === "last4" && !verified
            ? "verify"
            : "ok";
    return fn(tx, { share, member, scope, state });
  });
}

export async function markVerified(hash: string) {
  const jar = await cookies();
  jar.set(shareCookieName(hash), signShort("report", hash, 30 * 60), { httpOnly: true, sameSite: "lax", secure: (process.env.AUTH_URL ?? "").startsWith("https://"), path: "/r", maxAge: 30 * 60 });
}
