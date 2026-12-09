// The rotating code shown at reception. A member enters it on their phone to
// prove they are at the club. TOTP-style: HMAC of the club's secret over the
// current time window; the previous window is also accepted so a code read
// just before it changes still works.
import { createHmac } from "crypto";

export function checkinCode(secret: string, windowSeconds: number, at = Date.now()): string {
  const step = Math.floor(at / 1000 / windowSeconds);
  return codeForStep(secret, step);
}

function codeForStep(secret: string, step: number): string {
  const digest = createHmac("sha256", secret).update(`checkin:${step}`).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 10000;
  return value.toString().padStart(4, "0");
}

export function verifyCheckinCode(secret: string, windowSeconds: number, code: string, at = Date.now()): boolean {
  const clean = (code ?? "").replace(/\D/g, "");
  if (clean.length !== 4) return false;
  const step = Math.floor(at / 1000 / windowSeconds);
  return clean === codeForStep(secret, step) || clean === codeForStep(secret, step - 1);
}

/** Seconds until the code shown now changes. */
export function secondsLeft(windowSeconds: number, at = Date.now()): number {
  return windowSeconds - (Math.floor(at / 1000) % windowSeconds);
}
