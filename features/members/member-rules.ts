// Pure rules for members and registration (unit tested).
import type { RuleValues } from "@/lib/club-rules/registry";
import { shortClubPrefix } from "@/lib/club-code";

export { shortClubPrefix };

/** "GLI-00007": prefix (the rule, or a short form of the club code) + zero-padded number. */
export function formatMemberCode(prefixRule: string, clubCode: string, n: number, digits: number): string {
  const prefix = (prefixRule.trim() ? prefixRule.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12) : shortClubPrefix(clubCode)) || "M";
  return `${prefix}-${String(n).padStart(digits, "0")}`;
}


/** Age today from the age told on a given day (or the date of birth when known). */
export function ageToday(input: { age: number | null; ageRecordedOn: string | null; dateOfBirth?: string | null }, today: string): number | null {
  if (input.dateOfBirth) return fullYearsBetween(input.dateOfBirth, today);
  if (input.age === null || input.age === undefined) return null;
  if (!input.ageRecordedOn) return input.age;
  return input.age + fullYearsBetween(input.ageRecordedOn, today);
}

export function fullYearsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  let years = ty - fy;
  if (tm < fm || (tm === fm && td < fd)) years -= 1;
  return Math.max(0, years);
}

export type RegistrationFields = { fullName: string; age: number | null; weightKg: number | null };

/** Problems with a registration against the club's rules, keyed by field. */
export function registrationProblems(input: RegistrationFields, rules: RuleValues): Record<string, string> {
  const problems: Record<string, string> = {};
  if (input.fullName.trim().length < 2) problems.fullName = "Enter your full name.";
  const ageMin = rules["registration.ageMin"];
  const ageMax = rules["registration.ageMax"];
  if (input.age === null) {
    if (rules["registration.ageRequired"]) problems.age = "Enter your age.";
  } else if (!Number.isInteger(input.age) || input.age < ageMin || input.age > ageMax) {
    problems.age = `Age must be between ${ageMin} and ${ageMax}.`;
  }
  const wMin = rules["registration.weightMin"];
  const wMax = rules["registration.weightMax"];
  if (input.weightKg === null) {
    if (rules["registration.weightRequired"]) problems.weightKg = "Enter your weight.";
  } else if (input.weightKg < wMin || input.weightKg > wMax) {
    problems.weightKg = `Weight must be between ${wMin} and ${wMax} kg.`;
  }
  return problems;
}

/** Age below which a parent or guardian's details and consent are required (DPDP Act: under 18). */
export const ADULT_AGE = 18;

/** A minor needs a parent or guardian's name and mobile (their consent is the one recorded). */
export function guardianProblems(input: { age: number | null; guardianName?: string | null; guardianMobile?: string | null }): Record<string, string> {
  if (input.age === null || input.age >= ADULT_AGE) return {};
  const problems: Record<string, string> = {};
  if (!input.guardianName?.trim()) problems.guardianName = "Under 18: enter a parent or guardian's name.";
  if (!input.guardianMobile?.trim()) problems.guardianMobile = "Under 18: enter a parent or guardian's mobile.";
  return problems;
}

export const REQUEST_STATUS_LABELS: Record<string, string> = {
  pending: "Waiting for reception",
  correction_requested: "Needs a correction",
  approved: "Approved",
  rejected: "Not approved",
  withdrawn: "Withdrawn",
};
