// "How did you hear about us?" on the registration forms (the member's phone
// and reception's Add member). "A friend or member" also asks who referred them.
export const HEARD_FROM = ["friend", "social", "saw_club", "online", "event", "other"] as const;
export type HeardFrom = (typeof HEARD_FROM)[number];

export const HEARD_FROM_LABELS: Record<HeardFrom, { en: string; hi: string }> = {
  friend: { en: "A friend or member told me", hi: "किसी दोस्त या सदस्य ने बताया" },
  social: { en: "Social media (Instagram, Facebook, WhatsApp)", hi: "सोशल मीडिया (Instagram, Facebook, WhatsApp)" },
  saw_club: { en: "I saw the club", hi: "क्लब देखकर" },
  online: { en: "Google or an online search", hi: "Google या ऑनलाइन खोज" },
  event: { en: "A flyer, camp or event", hi: "पर्चा, कैंप या कार्यक्रम" },
  other: { en: "Something else", hi: "कुछ और" },
};

export function isHeardFrom(value: unknown): value is HeardFrom {
  return typeof value === "string" && (HEARD_FROM as readonly string[]).includes(value);
}

/** "A friend or member told me (Ravi Kumar)", for staff screens. */
export function heardFromText(heardFrom: string | null | undefined, referredBy: string | null | undefined): string | null {
  const label = isHeardFrom(heardFrom) ? HEARD_FROM_LABELS[heardFrom].en : null;
  if (label && referredBy) return `${label} (${referredBy})`;
  return label ?? (referredBy ? `Referred by ${referredBy}` : null);
}
