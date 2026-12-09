import { describe, expect, it } from "vitest";
import {
  EMAIL_CODE_MAX_ATTEMPTS,
  EMAIL_CODE_RESEND_MS,
  EMAIL_CODE_TTL_MS,
  checkEmailCode,
  hashEmailCode,
  issueEmailCode,
  newEmailCode,
  resendWait,
  verificationEmail,
  type EmailCodeRow,
} from "@/features/auth/email-code-rules";
import { emailEnabled, maskEmail } from "@/lib/email/config";

const SECRET = "unit-test-secret-for-email-codes";
const ACCOUNT = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-11-26T10:00:00Z");

function issued(at = now) {
  const { code, update } = issueEmailCode(SECRET, ACCOUNT, at);
  const row: EmailCodeRow = { emailVerifiedAt: null, emailCodeHash: null, emailCodeExpiresAt: null, emailCodeSentAt: null, emailCodeAttempts: 0, ...update } as EmailCodeRow;
  return { code, row };
}

describe("email codes", () => {
  it("are six digits, and only their HMAC is stored", () => {
    for (let i = 0; i < 50; i++) expect(newEmailCode()).toMatch(/^\d{6}$/);
    const { code, row } = issued();
    expect(row.emailCodeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.emailCodeHash).not.toContain(code);
    expect(row.emailCodeExpiresAt!.getTime() - now.getTime()).toBe(EMAIL_CODE_TTL_MS);
  });

  it("are bound to the account and the secret", () => {
    expect(hashEmailCode(SECRET, ACCOUNT, "123456")).not.toBe(hashEmailCode(SECRET, "22222222-2222-4222-8222-222222222222", "123456"));
    expect(hashEmailCode(SECRET, ACCOUNT, "123456")).not.toBe(hashEmailCode("other-secret", ACCOUNT, "123456"));
  });

  it("verify with the right code, spaces allowed, and clear the code", () => {
    const { code, row } = issued();
    const check = checkEmailCode(SECRET, ACCOUNT, row, `${code.slice(0, 3)} ${code.slice(3)}`, now);
    expect(check.result).toBe("verified");
    expect(check.update).toMatchObject({ emailVerifiedAt: now, emailCodeHash: null, emailCodeAttempts: 0 });
  });

  it("count wrong codes, and need a new code after the limit", () => {
    const { code, row } = issued();
    const wrong = code === "000000" ? "111111" : "000000";
    let attempts = 0;
    for (let i = 1; i < EMAIL_CODE_MAX_ATTEMPTS; i++) {
      const check = checkEmailCode(SECRET, ACCOUNT, { ...row, emailCodeAttempts: attempts }, wrong, now);
      expect(check).toMatchObject({ result: "wrong", attemptsLeft: EMAIL_CODE_MAX_ATTEMPTS - i });
      attempts = check.update!.emailCodeAttempts!;
    }
    const last = checkEmailCode(SECRET, ACCOUNT, { ...row, emailCodeAttempts: attempts }, wrong, now);
    expect(last.result).toBe("too_many");
    expect(last.update).toMatchObject({ emailCodeHash: null });
    // Even the right code is refused once the limit is reached.
    expect(checkEmailCode(SECRET, ACCOUNT, { ...row, emailCodeAttempts: EMAIL_CODE_MAX_ATTEMPTS }, code, now).result).toBe("too_many");
  });

  it("expire, and refuse junk or a missing code", () => {
    const { code, row } = issued();
    expect(checkEmailCode(SECRET, ACCOUNT, row, code, new Date(now.getTime() + EMAIL_CODE_TTL_MS)).result).toBe("expired");
    expect(checkEmailCode(SECRET, ACCOUNT, row, "abcdef", now).result).toBe("wrong");
    expect(checkEmailCode(SECRET, ACCOUNT, row, "12345", now).result).toBe("wrong");
    expect(checkEmailCode(SECRET, ACCOUNT, { ...row, emailCodeHash: null }, code, now).result).toBe("no_code");
  });

  it("can be sent again only after a minute", () => {
    expect(resendWait({ emailCodeSentAt: null }, now)).toBe(0);
    expect(resendWait({ emailCodeSentAt: now }, new Date(now.getTime() + 15_000))).toBe(45);
    expect(resendWait({ emailCodeSentAt: now }, new Date(now.getTime() + EMAIL_CODE_RESEND_MS))).toBe(0);
  });
});

describe("the email", () => {
  it("puts the code in the subject and escapes the clinic name", () => {
    const mail = verificationEmail("042317", 'Sunrise <Clinic> & "Care"');
    expect(mail.subject).toBe("042317 is your NuvaLyf code");
    expect(mail.text).toContain("042317");
    expect(mail.html).toContain("Sunrise &lt;Clinic&gt; &amp; &quot;Care&quot;");
    expect(mail.html).not.toContain("<Clinic>");
  });
});

describe("email settings", () => {
  it("is on only with host, user and password (or the log driver)", () => {
    const saved = { ...process.env };
    try {
      delete process.env.EMAIL_DRIVER;
      process.env.SMTP_HOST = "smtp.gmail.com";
      delete process.env.SMTP_USER;
      delete process.env.SMTP_PASSWORD;
      expect(emailEnabled()).toBe(false);
      process.env.SMTP_USER = "clinic@gmail.com";
      process.env.SMTP_PASSWORD = "abcd efgh ijkl mnop";
      expect(emailEnabled()).toBe(true);
      delete process.env.SMTP_HOST;
      process.env.EMAIL_DRIVER = "log";
      expect(emailEnabled()).toBe(true);
    } finally {
      process.env = saved;
    }
  });

  it("masks an address for screens and logs", () => {
    expect(maskEmail("priya.sharma@clinic.in")).toBe("p***********@clinic.in");
    expect(maskEmail("ab@x.com")).toBe("a***@x.com");
    expect(maskEmail("not-an-email")).toBe("****");
  });
});
