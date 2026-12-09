// Pure nutrition calculations (unit tested).
//
// BMI = weight (kg) / height (m)². BMR by the Mifflin–St Jeor equation:
//   men   10 × weight + 6.25 × height − 5 × age + 5
//   women 10 × weight + 6.25 × height − 5 × age − 161
// Fixture from the client's workflow: 32-year-old man, 175 cm, 81.2 kg →
// BMI 26.5, BMR 1,751 kcal/day.

export function bmi(weightKg: number, heightCm: number): number {
  const m = heightCm / 100;
  return Math.round((weightKg / (m * m)) * 10) / 10;
}

export function mifflinStJeor(input: { sex: "male" | "female"; weightKg: number; heightCm: number; ageYears: number }): number {
  const base = 10 * input.weightKg + 6.25 * input.heightCm - 5 * input.ageYears;
  return Math.round(input.sex === "male" ? base + 5 : base - 161);
}

export const MEASUREMENTS = {
  bmi: { label: "BMI", unit: "kg/m²" },
  bodyFatPct: { label: "Body fat", unit: "%" },
  visceralFat: { label: "Visceral fat", unit: "level" },
  muscleMassKg: { label: "Muscle mass", unit: "kg" },
  skeletalMusclePct: { label: "Skeletal muscle", unit: "%" },
  bodyWaterPct: { label: "Body water", unit: "%" },
  boneMassKg: { label: "Bone mass", unit: "kg" },
  metabolicAge: { label: "Metabolic age", unit: "years" },
  waistCm: { label: "Waist", unit: "cm" },
  tsfMm: { label: "Triceps skinfold", unit: "mm" },
  weightKg: { label: "Weight", unit: "kg" },
} as const;
export type MeasurementKey = keyof typeof MEASUREMENTS;
export const MEASUREMENT_KEYS = Object.keys(MEASUREMENTS) as MeasurementKey[];

export type Category = "low" | "normal" | "high" | "very_high" | "not_assessed";
export const CATEGORY_LABELS: Record<Category, string> = { low: "Low", normal: "Normal", high: "High", very_high: "Very high", not_assessed: "Not assessed" };

export type ReferenceRange = {
  id: string;
  measurement: string;
  unit: string;
  sex: string;
  ageMin: number;
  ageMax: number;
  low: string | null;
  high: string | null;
  veryHigh: string | null;
  version: number;
};

/** The most specific active range for a measurement, sex and age (sex-specific beats "any"). */
export function findRange(ranges: ReferenceRange[], measurement: string, sex: string, age: number): ReferenceRange | null {
  const fits = ranges.filter((r) => r.measurement === measurement && (r.sex === sex || r.sex === "any") && age >= r.ageMin && age <= r.ageMax);
  fits.sort((a, b) => (a.sex === "any" ? 1 : 0) - (b.sex === "any" ? 1 : 0) || a.ageMax - a.ageMin - (b.ageMax - b.ageMin));
  return fits[0] ?? null;
}

/** value < low → low; < high → normal; < veryHigh → high; else very high. No range → "not assessed". */
export function categorize(value: number | null, range: ReferenceRange | null): Category {
  if (value === null || value === undefined || !range) return "not_assessed";
  const low = range.low === null ? null : Number(range.low);
  const high = range.high === null ? null : Number(range.high);
  const veryHigh = range.veryHigh === null ? null : Number(range.veryHigh);
  if (low !== null && value < low) return "low";
  if (high === null) return "normal";
  if (value < high) return "normal";
  if (veryHigh === null || value < veryHigh) return "high";
  return "very_high";
}

export type Indicator = { value: number | null; unit: string; category: Category; rangeId: string | null; rangeVersion: number | null; low: string | null; high: string | null; veryHigh: string | null };

/** Category for every measurement present, with the range used frozen alongside. */
export function buildIndicators(values: Partial<Record<MeasurementKey, number | null>>, ranges: ReferenceRange[], sex: string, age: number): Record<string, Indicator> {
  const out: Record<string, Indicator> = {};
  for (const key of MEASUREMENT_KEYS) {
    const value = values[key];
    if (value === undefined || value === null) continue;
    const range = findRange(ranges, key, sex, age);
    out[key] = {
      value,
      unit: MEASUREMENTS[key].unit,
      category: categorize(value, range),
      rangeId: range?.id ?? null,
      rangeVersion: range?.version ?? null,
      low: range?.low ?? null,
      high: range?.high ?? null,
      veryHigh: range?.veryHigh ?? null,
    };
  }
  return out;
}

/** Change from the previous assessment, rounded to one decimal; null when either is missing. */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || current === undefined || previous === undefined) return null;
  return Math.round((current - previous) * 10) / 10;
}
