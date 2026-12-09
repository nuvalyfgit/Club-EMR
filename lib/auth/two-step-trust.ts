// "Don't ask again on this computer today": after a correct two-step code, the
// browser keeps a signed token per person that skips the code until midnight
// (clinic time). The token is bound to the person's current two-step setup and
// session version, so resetting two-step, changing the password or disabling
// the account cancels it at once. A shared counter computer keeps tokens for
// several people, each checked separately.
//
// Pure functions (the secret is passed in) so they can be tested without a
// request; lib/auth/two-step-cookie.ts reads and writes the cookie.
import { createHmac, timingSafeEqual } from "crypto";
import { addDaysToDateString, todayInTimeZone, zonedTimeToUtc } from "@/lib/time";

export type TrustPanel = "clinic" | "admin" | "platform";
/** How the second step was satisfied: not set up, a code now, or a code earlier today on this browser. */
export type TwoStepOutcome = "off" | "code" | "remembered";
export type TrustSubject = { id: string; mfaEnabledAt: Date; sessionVersion: number };

const VERSION = "t1";
/** People remembered on one browser; the oldest drop off first. */
export const MAX_REMEMBERED = 10;
const SEPARATOR = "~";

/** Midnight at the end of today in `timeZone`. */
export function endOfToday(now: Date, timeZone: string): Date {
  return zonedTimeToUtc(addDaysToDateString(todayInTimeZone(timeZone, now), 1), "00:00", timeZone);
}

function signature(secret: string, panel: TrustPanel, subject: TrustSubject, expiresAtSec: number): string {
  return createHmac("sha256", secret)
    .update([VERSION, panel, subject.id, subject.mfaEnabledAt.getTime(), subject.sessionVersion, expiresAtSec].join("|"))
    .digest("base64url");
}

function parse(token: string): { id: string; exp: number; sig: string } | null {
  const [version, id, exp, sig, extra] = token.split(".");
  if (version !== VERSION || !id || !sig || extra !== undefined || !/^\d{1,12}$/.test(exp ?? "")) return null;
  return { id, exp: Number(exp), sig };
}

function tokens(cookieValue: string | undefined): string[] {
  // Bounded: a tampered cookie cannot make us check thousands of entries.
  return (cookieValue ?? "").split(SEPARATOR).filter(Boolean).slice(0, MAX_REMEMBERED * 2);
}

export function mintTrustToken(secret: string, panel: TrustPanel, subject: TrustSubject, expiresAt: Date): string {
  const exp = Math.floor(expiresAt.getTime() / 1000);
  return `${VERSION}.${subject.id}.${exp}.${signature(secret, panel, subject, exp)}`;
}

/** True when the cookie holds an unexpired token for exactly this person and setup. */
export function isRememberedToday(cookieValue: string | undefined, secret: string, panel: TrustPanel, subject: TrustSubject, now: Date): boolean {
  for (const token of tokens(cookieValue)) {
    const parsed = parse(token);
    if (!parsed || parsed.id !== subject.id || parsed.exp * 1000 <= now.getTime()) continue;
    const expected = Buffer.from(signature(secret, panel, subject, parsed.exp));
    const given = Buffer.from(parsed.sig);
    if (expected.length === given.length && timingSafeEqual(expected, given)) return true;
  }
  return false;
}

/** The cookie value with `token` added, replacing that person's older token and dropping expired ones. */
export function withTrustToken(cookieValue: string | undefined, token: string, now: Date): { value: string; expiresAt: Date } {
  const added = parse(token);
  if (!added) throw new Error("Invalid two-step trust token");
  const kept = tokens(cookieValue).filter((t) => {
    const parsed = parse(t);
    return parsed !== null && parsed.id !== added.id && parsed.exp * 1000 > now.getTime();
  });
  const all = [...kept, token].slice(-MAX_REMEMBERED);
  const latest = Math.max(...all.map((t) => parse(t)!.exp));
  return { value: all.join(SEPARATOR), expiresAt: new Date(latest * 1000) };
}
