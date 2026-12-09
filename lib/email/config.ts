// Whether NuvaLyf can send email, kept apart from the mailer so the session
// code can ask without loading it. On when SMTP_HOST, SMTP_USER and
// SMTP_PASSWORD are all set: every account then confirms its address once
// with a code (features/auth/email-code-rules.ts).
//
//   SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASSWORD, SMTP_FROM
//   EMAIL_DRIVER=log   development and tests: nothing is sent, codes are kept in memory
export function emailEnabled(): boolean {
  if (process.env.EMAIL_DRIVER === "log") return true;
  // All three, or it is off: a half-filled .env must not send everyone to a
  // code screen that can never receive a code.
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

/** a****@clinic.com: enough to recognise the address, not enough to harvest it. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain) return "****";
  return `${local.slice(0, 1)}${"*".repeat(Math.max(3, local.length - 1))}@${domain}`;
}
