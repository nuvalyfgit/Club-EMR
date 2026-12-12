// The welcome email to a new organisation owner: where to sign in and with
// which email. Never the password: NuvaLyf hands that over separately (the
// console shows it once), so a mailbox compromise alone does not open the account.
import { supportSentence, type SupportContact } from "./support-contact";

const escapeHtml = (s: string) => s.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" })[c]!);

export function adminInviteEmail(input: { name: string; email: string; organizationName: string; signInUrl: string; support: SupportContact }) {
  const firstName = input.name.trim().split(/\s+/)[0] || "there";
  const text = [
    `Hello ${firstName},`,
    "",
    `Your NuvaLyf Admin panel for ${input.organizationName} is ready.`,
    "",
    `Sign in at: ${input.signInUrl}`,
    `Email: ${input.email}`,
    "",
    "Your first password is given to you separately by NuvaLyf. You will choose your own password when you first sign in.",
    "We recommend turning on two-step sign-in from My account once you are in.",
    "",
    supportSentence(input.support),
  ].join("\n");
  const name = escapeHtml(firstName);
  const org = escapeHtml(input.organizationName);
  const url = escapeHtml(input.signInUrl);
  const email = escapeHtml(input.email);
  const support = escapeHtml(supportSentence(input.support));
  const html = `<!doctype html><html><body style="margin:0;background:#f2f6f6;font-family:Arial,Helvetica,sans-serif;color:#1d2b32">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:16px;border:1px solid #d9e4e3" cellpadding="0" cellspacing="0">
<tr><td style="padding:28px 28px 8px;font-size:13px;font-weight:bold;letter-spacing:1px;color:#01787b">NUVALYF</td></tr>
<tr><td style="padding:0 28px;font-size:20px;font-weight:bold">Your Admin panel is ready</td></tr>
<tr><td style="padding:12px 28px 0;font-size:15px;line-height:1.5">Hello ${name}, the NuvaLyf Admin panel for <strong>${org}</strong> is ready.</td></tr>
<tr><td style="padding:20px 28px 0"><a href="${url}" style="display:inline-block;background:#01787b;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 20px;border-radius:10px">Open the Admin panel</a></td></tr>
<tr><td style="padding:16px 28px 0;font-size:14px;line-height:1.6">Address: <a href="${url}" style="color:#01787b">${url}</a><br>Email: ${email}</td></tr>
<tr><td style="padding:16px 28px 0;font-size:14px;line-height:1.5">Your first password is given to you separately by NuvaLyf. You will choose your own password when you first sign in. We recommend turning on two-step sign-in from My account.</td></tr>
<tr><td style="padding:16px 28px 28px;font-size:13px;line-height:1.5;color:#5b6c71">${support}</td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `Your NuvaLyf Admin panel for ${input.organizationName}`, text, html };
}
