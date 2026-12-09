import "server-only";

// Signed values for member pages (no passwords, no accounts):
//   * the "remembered phone" cookie: member id + club + device version + expiry
//   * the registration-status token
// HMAC-SHA256 under MEMBER_LINK_SECRET. A bumped device version (reception
// "forget this member's phones") invalidates every remembered phone at once.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "crypto";

function secret(): string {
  const value = process.env.MEMBER_LINK_SECRET || process.env.AUTH_SECRET;
  if (!value) throw new Error("MEMBER_LINK_SECRET is not set");
  return value;
}

function sign(payload: string): string {
  return createHmac("sha256", secret()).update(payload).digest("base64url");
}

export type RememberedMember = { memberId: string; clinicId: string; deviceVersion: number; expiresAt: number };

export function encodeRemembered(value: RememberedMember): string {
  const payload = Buffer.from(JSON.stringify([value.memberId, value.clinicId, value.deviceVersion, value.expiresAt])).toString("base64url");
  return `${payload}.${sign(`member:${payload}`)}`;
}

export function decodeRemembered(token: string | undefined | null, now = Date.now()): RememberedMember | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(`member:${payload}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const [memberId, clinicId, deviceVersion, expiresAt] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof memberId !== "string" || typeof clinicId !== "string" || typeof deviceVersion !== "number" || typeof expiresAt !== "number") return null;
    if (expiresAt < now) return null;
    return { memberId, clinicId, deviceVersion, expiresAt };
  } catch {
    return null;
  }
}

/** Cookie name per club, so one phone can be remembered at two clubs. */
export function rememberCookieName(clinicId: string): string {
  const secure = (process.env.AUTH_URL ?? "").startsWith("https://");
  return `${secure ? "__Secure-" : ""}nuvaclub.m.${clinicId.slice(0, 8)}`;
}

export function registrationCookieName(clinicId: string): string {
  const secure = (process.env.AUTH_URL ?? "").startsWith("https://");
  return `${secure ? "__Secure-" : ""}nuvaclub.r.${clinicId.slice(0, 8)}`;
}

/** A random token for a link; only its hash is stored. */
export function newToken(bytes = 24): { token: string; hash: string } {
  const token = randomBytes(bytes).toString("base64url");
  return { token, hash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** A short signed value ("<payload>.<sig>") with an expiry, for one-purpose cookies. */
export function signShort(purpose: string, value: string, ttlSeconds: number, now = Date.now()): string {
  const payload = Buffer.from(JSON.stringify([value, now + ttlSeconds * 1000])).toString("base64url");
  return `${payload}.${sign(`${purpose}:${payload}`)}`;
}

export function verifyShort(purpose: string, token: string | undefined | null, now = Date.now()): string | null {
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(`${purpose}:${payload}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const [value, expiresAt] = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof value === "string" && typeof expiresAt === "number" && expiresAt > now ? value : null;
  } catch {
    return null;
  }
}
