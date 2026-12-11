// How client organisations reach NuvaLyf (suspension, read-only and payment
// messages). Set on the server:
//   NUVALYF_SUPPORT_EMAIL   e.g. support@nuvalyf.com
//   NUVALYF_SUPPORT_PHONE   e.g. +91 98450 00000
// Both are public contact details, never secrets. Without them the messages
// still read correctly, just without the details.

export type SupportContact = { email: string | null; phone: string | null };

export function supportContact(env: Record<string, string | undefined> = process.env): SupportContact {
  const email = env.NUVALYF_SUPPORT_EMAIL?.trim();
  const phone = env.NUVALYF_SUPPORT_PHONE?.trim();
  return {
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
    phone: phone && /^[+0-9 ()-]{6,25}$/.test(phone) ? phone : null,
  };
}

/** "Contact NuvaLyf support at support@x.com or +91 …." */
export function supportSentence(contact: SupportContact = supportContact()): string {
  const ways = [contact.email, contact.phone].filter(Boolean);
  return ways.length ? `Contact NuvaLyf support at ${ways.join(" or ")}.` : "Contact NuvaLyf support.";
}

/** The suspended-account message for sign-in pages. */
export function suspendedMessage(contact: SupportContact = supportContact()): string {
  return `Your organisation's account is suspended. ${supportSentence(contact)}`;
}
