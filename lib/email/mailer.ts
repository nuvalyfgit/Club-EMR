import "server-only";

// Sends email through SMTP (Google Workspace / Gmail: smtp.gmail.com, port 465
// with SSL, the account's email and a Google App Password). TLS 1.2 or later
// only, and short timeouts so a mail server problem never hangs a request.
import nodemailer, { type Transporter } from "nodemailer";
import { maskEmail } from "./config";

export type EmailAttachment = { filename: string; content: Uint8Array; contentType: string };
export type Email = {
  to: string;
  subject: string;
  text: string;
  html: string;
  attachments?: EmailAttachment[];
  /** Shown as the sender's name (the club), still sent from SMTP_FROM. */
  fromName?: string;
  /** Where the member's reply goes (the club's own address). */
  replyTo?: string;
};

/** EMAIL_DRIVER=log keeps the last messages here (tests read codes from it). */
export const logOutbox: Email[] = [];

let transport: Transporter | null = null;

function smtp(): Transporter {
  if (transport) return transport;
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASSWORD;
  if (!host || !user || !pass) throw new Error("Email is not set up: SMTP_HOST, SMTP_USER and SMTP_PASSWORD are required.");
  const port = Number(process.env.SMTP_PORT || 465);
  // Port 465 is SSL from the first byte; 587 upgrades with STARTTLS, which is then required.
  const secure = process.env.SMTP_SECURE ? process.env.SMTP_SECURE === "true" : port === 465;
  transport = nodemailer.createTransport({
    host,
    port,
    secure,
    requireTLS: !secure,
    auth: { user, pass },
    tls: { minVersion: "TLSv1.2", servername: host },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  return transport;
}

export async function sendEmail(email: Email): Promise<void> {
  if (process.env.EMAIL_DRIVER === "log") {
    logOutbox.push(email);
    if (logOutbox.length > 50) logOutbox.shift();
    // Development only: show the message, so the code can be typed in. Never in production.
    if (process.env.NODE_ENV !== "production") console.info(`[email:log] to ${email.to}: ${email.subject}\n${email.text}`);
    return;
  }
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  try {
    await smtp().sendMail({
      from: email.fromName && from ? { name: email.fromName.replace(/["<>\r\n]/g, "").slice(0, 80), address: from } : from,
      replyTo: email.replyTo || undefined,
      to: email.to,
      subject: email.subject,
      text: email.text,
      html: email.html,
      attachments: email.attachments?.map((a) => ({ filename: a.filename, content: Buffer.from(a.content), contentType: a.contentType })),
    });
  } catch (error) {
    // The reason goes to the server log; the address is masked there.
    console.error(`[email] could not send to ${maskEmail(email.to)}:`, error instanceof Error ? error.message : error);
    throw new Error("EMAIL_SEND_FAILED");
  }
}
