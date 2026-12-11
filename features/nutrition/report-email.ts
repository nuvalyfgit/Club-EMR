// The email that carries a member's report link. Plain text plus a simple HTML
// version; every value from the database is escaped.
import type { Email } from "@/lib/email/mailer";

const escapeHtml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * `timeZone` is the club's (MB-26): without it the expiry date was written in
 * the server's zone and could show the wrong day near midnight.
 */
export function reportEmail(input: { to: string; firstName: string; clubName: string; url: string; expiresAt: Date; verify: boolean; timeZone?: string }): Email {
  const until = input.expiresAt.toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: input.timeZone ?? "Asia/Kolkata" });
  const check = input.verify ? " It asks for the last 4 digits of your mobile number." : "";
  const text = [
    `Hello ${input.firstName},`,
    "",
    `Here is your nutrition report from ${input.clubName}:`,
    input.url,
    "",
    `The link works until ${until}.${check}`,
    "",
    `If you were not expecting this, you can ignore it or tell ${input.clubName}.`,
  ].join("\n");
  const name = escapeHtml(input.firstName);
  const club = escapeHtml(input.clubName);
  const url = escapeHtml(input.url);
  const html = `<!doctype html><html><body style="margin:0;background:#f4f4f5;font-family:Arial,Helvetica,sans-serif;color:#18181b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#ffffff;border-radius:16px;border:1px solid #e4e4e7" cellpadding="0" cellspacing="0">
<tr><td style="padding:28px 28px 8px;font-size:13px;font-weight:bold;letter-spacing:1px;color:#047857">${escapeHtml(input.clubName.toUpperCase())}</td></tr>
<tr><td style="padding:0 28px;font-size:20px;font-weight:bold">Your nutrition report</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">Hello ${name}, your latest report is ready.</td></tr>
<tr><td style="padding:24px 28px"><a href="${url}" style="display:inline-block;background:#047857;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:10px">Open my report</a></td></tr>
<tr><td style="padding:0 28px 28px;font-size:13px;line-height:1.5;color:#52525b">The link works until ${escapeHtml(until)}.${escapeHtml(check)} If you were not expecting this, you can ignore it or tell ${club}.</td></tr>
</table></td></tr></table></body></html>`;
  return { to: input.to, subject: `Your nutrition report from ${input.clubName}`, text, html };
}
