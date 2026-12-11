// The health declaration a member can tick at registration (MemberDetails.health).
// Shared by the member's form and the club screens that show it to staff.
import type { Lang } from "@/lib/i18n/member";

export const HEALTH_FLAGS = [
  { key: "diabetes", en: "Diabetes", hi: "मधुमेह (डायबिटीज़)" },
  { key: "blood_pressure", en: "High or low blood pressure", hi: "उच्च या निम्न रक्तचाप" },
  { key: "heart", en: "Heart condition", hi: "हृदय रोग" },
  { key: "thyroid", en: "Thyroid condition", hi: "थायरॉइड" },
  { key: "pregnant", en: "Pregnant or breastfeeding", hi: "गर्भवती या स्तनपान" },
  { key: "allergy", en: "Food allergy", hi: "खाने से एलर्जी" },
  { key: "kidney_liver", en: "Kidney or liver condition", hi: "गुर्दे या लिवर की बीमारी" },
  { key: "medication", en: "Taking regular medication", hi: "नियमित दवा लेते हैं" },
] as const;

export type HealthFlag = (typeof HEALTH_FLAGS)[number]["key"];

export function isHealthFlag(value: string): value is HealthFlag {
  return HEALTH_FLAGS.some((f) => f.key === value);
}

/** Labels for stored keys, in a language (unknown keys are dropped). */
export function healthLabels(keys: readonly string[] | null | undefined, lang: Lang = "en"): string[] {
  return (keys ?? []).flatMap((k) => {
    const flag = HEALTH_FLAGS.find((f) => f.key === k);
    return flag ? [flag[lang]] : [];
  });
}
