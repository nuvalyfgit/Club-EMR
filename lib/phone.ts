// Mobile numbers: stored as digits with the country code ("919876543210").
// Not verified (client decision); normalised so one person has one form.

/** Digits with country code, or null if it can't be a mobile number. */
export function normalizeMobile(input: string, countryCode = "91"): string | null {
  let digits = (input ?? "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  else if (digits.startsWith("00")) digits = digits.slice(2);
  else if (digits.startsWith("0") && digits.length === 11) digits = countryCode + digits.slice(1);
  else if (digits.length === 10) digits = countryCode + digits;
  digits = digits.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return null;
  if (countryCode === "91" && digits.startsWith("91") && digits.length === 12 && !/^91[6-9]/.test(digits)) return null;
  return digits;
}

/** "+91 98765 43210" for Indian numbers, "+<digits>" otherwise. */
export function formatMobile(stored: string): string {
  if (/^91\d{10}$/.test(stored)) return `+91 ${stored.slice(2, 7)} ${stored.slice(7)}`;
  return `+${stored}`;
}

/** "+91 •••••• 3210": shown to someone who only typed a number. */
export function maskMobile(stored: string): string {
  return `+${stored.slice(0, stored.length - 10)} •••••• ${stored.slice(-4)}`;
}

export const lastFour = (stored: string) => stored.slice(-4);

/** "Priya S." / "R. Kumar" style: enough for a member to recognise themselves, little for anyone else. */
export function maskName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "Member";
  const first = parts[0];
  const shown = first.length <= 2 ? first : `${first.slice(0, 2)}${"•".repeat(Math.min(first.length - 2, 4))}`;
  return parts.length > 1 ? `${shown} ${parts[parts.length - 1][0]}.` : shown;
}

/** wa.me link with the message typed in (click-to-chat; no Meta setup needed). */
export function whatsappLink(stored: string, message: string): string {
  return `https://wa.me/${stored}?text=${encodeURIComponent(message)}`;
}
