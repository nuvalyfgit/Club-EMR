// The reception display link (UI-15): a screen that shows only the club's QR
// code and the rotating check-in code, with no staff sign-in. Its key is an
// HMAC of the club's check-in secret, so it needs no extra storage, and a new
// secret ("New display link") retires the old link at once. It is not the QR
// token: that one is printed on posters, and must never reveal the code.
import { createHmac, timingSafeEqual } from "crypto";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function keyFor(clubId: string, secret: string): string {
  return createHmac("sha256", secret).update(`display:${clubId}`).digest("base64url").slice(0, 32);
}

/** The path segment of the club's display link: `<club id>.<key>`. */
export function displayToken(clubId: string, secret: string): string {
  return `${clubId}.${keyFor(clubId, secret)}`;
}

/** The club a display token names, before its key is checked. */
export function displayTokenClub(token: string): string | null {
  const [clubId, key, extra] = token.split(".");
  return clubId && key && extra === undefined && UUID.test(clubId) && /^[A-Za-z0-9_-]{32}$/.test(key) ? clubId.toLowerCase() : null;
}

export function displayTokenValid(token: string, secret: string): boolean {
  const clubId = displayTokenClub(token);
  if (!clubId) return false;
  const a = Buffer.from(token.split(".")[1]);
  const b = Buffer.from(keyFor(clubId, secret));
  return a.length === b.length && timingSafeEqual(a, b);
}
