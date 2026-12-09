// Pure rules for confirming an email address with a code (unit tested).
// Each account confirms its address once, at its first sign-in: a 6-digit
// code is emailed, and entering it marks the address verified. Only an HMAC
// of the code is stored, bound to the account, so a copied database cannot
// be used to look codes up.
import { createHmac, randomInt, timingSafeEqual } from "crypto";

export const EMAIL_CODE_TTL_MS = 10 * 60_000;
/** A new code no sooner than this after the last one. */
export const EMAIL_CODE_RESEND_MS = 60_000;
/** Wrong entries allowed for one code; then a new code must be sent. */
export const EMAIL_CODE_MAX_ATTEMPTS = 5;

export type EmailCodeRow = {
  emailVerifiedAt: Date | null;
  emailCodeHash: string | null;
  emailCodeExpiresAt: Date | null;
  emailCodeSentAt: Date | null;
  emailCodeAttempts: number;
};

export type EmailCodeUpdate = Partial<Omit<EmailCodeRow, "emailCodeAttempts">> & { emailCodeAttempts?: number };

export const EMAIL_CODE_CLEARED: EmailCodeUpdate = { emailCodeHash: null, emailCodeExpiresAt: null, emailCodeSentAt: null, emailCodeAttempts: 0 };

export function newEmailCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

export function hashEmailCode(secret: string, accountId: string, code: string): string {
  return createHmac("sha256", secret).update(`email-code|${accountId}|${code}`).digest("hex");
}

/** Seconds until another code may be sent; 0 when it may be sent now. */
export function resendWait(row: Pick<EmailCodeRow, "emailCodeSentAt">, now: Date): number {
  if (!row.emailCodeSentAt) return 0;
  const left = row.emailCodeSentAt.getTime() + EMAIL_CODE_RESEND_MS - now.getTime();
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** What to store when a new code is sent. */
export function issueEmailCode(secret: string, accountId: string, now: Date): { code: string; update: EmailCodeUpdate } {
  const code = newEmailCode();
  return {
    code,
    update: {
      emailCodeHash: hashEmailCode(secret, accountId, code),
      emailCodeExpiresAt: new Date(now.getTime() + EMAIL_CODE_TTL_MS),
      emailCodeSentAt: now,
      emailCodeAttempts: 0,
    },
  };
}

export type EmailCodeCheck =
  | { result: "verified"; update: EmailCodeUpdate }
  | { result: "wrong"; attemptsLeft: number; update: EmailCodeUpdate }
  | { result: "expired" | "no_code" | "too_many"; update: EmailCodeUpdate | null };

/** Checks an entered code. The update is saved whatever the result (attempts count). */
export function checkEmailCode(secret: string, accountId: string, row: EmailCodeRow, entered: string, now: Date): EmailCodeCheck {
  if (!row.emailCodeHash || !row.emailCodeExpiresAt) return { result: "no_code", update: null };
  if (row.emailCodeExpiresAt.getTime() <= now.getTime()) return { result: "expired", update: EMAIL_CODE_CLEARED };
  if (row.emailCodeAttempts >= EMAIL_CODE_MAX_ATTEMPTS) return { result: "too_many", update: EMAIL_CODE_CLEARED };

  const digits = entered.replace(/\s/g, "");
  const expected = Buffer.from(row.emailCodeHash, "hex");
  const given = Buffer.from(/^\d{6}$/.test(digits) ? hashEmailCode(secret, accountId, digits) : "00", "hex");
  if (expected.length === given.length && timingSafeEqual(expected, given)) {
    return { result: "verified", update: { ...EMAIL_CODE_CLEARED, emailVerifiedAt: now } };
  }
  const attempts = row.emailCodeAttempts + 1;
  if (attempts >= EMAIL_CODE_MAX_ATTEMPTS) return { result: "too_many", update: EMAIL_CODE_CLEARED };
  return { result: "wrong", attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - attempts, update: { emailCodeAttempts: attempts } };
}

/** The message people see for each outcome other than success. */
export const EMAIL_CODE_MESSAGES: Record<Exclude<EmailCodeCheck["result"], "verified">, string> = {
  wrong: "That code is not right. Check the newest email from NuvaLyf.",
  expired: "That code has expired. Send a new one.",
  no_code: "Send a code to your email first.",
  too_many: "Too many wrong codes. Send a new one.",
};

export function verificationEmail(code: string, place: string): { subject: string; text: string; html: string } {
  const minutes = EMAIL_CODE_TTL_MS / 60_000;
  const text = [
    `Your NuvaLyf code is ${code}`,
    "",
    `Enter it to confirm this email address for your account at ${place}. It expires in ${minutes} minutes.`,
    "",
    "If you did not just sign in to NuvaLyf, ignore this email and tell your administrator.",
  ].join("\n");
  const safePlace = place.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);
  const html = `<!doctype html><html><body style="margin:0;background:#f2f6f6;font-family:Arial,Helvetica,sans-serif;color:#1d2b32">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border-radius:16px;border:1px solid #d9e4e3" cellpadding="0" cellspacing="0">
<tr><td style="padding:28px 28px 8px;font-size:13px;font-weight:bold;letter-spacing:1px;color:#0b7a78">NUVALYF</td></tr>
<tr><td style="padding:0 28px;font-size:20px;font-weight:bold">Confirm your email</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">Enter this code to confirm this address for your account at ${safePlace}:</td></tr>
<tr><td style="padding:20px 28px"><div style="font-size:32px;font-weight:bold;letter-spacing:8px;font-family:Consolas,Menlo,monospace;color:#0b7a78">${code}</div></td></tr>
<tr><td style="padding:0 28px 28px;font-size:13px;line-height:1.5;color:#5b6c71">It expires in ${minutes} minutes. If you did not just sign in to NuvaLyf, ignore this email and tell your administrator.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `${code} is your NuvaLyf code`, text, html };
}
