// Turns stored assessments into what a report shows: each measurement with
// its category, the range it was judged by, and the change since the
// previous and the first (baseline) assessment. Pure (shared by the club
// page, the PDF and the member's shared link).
import { CATEGORY_LABELS, change, MEASUREMENTS, type Category, type Indicator, type MeasurementKey } from "./nutrition-rules";

export const REPORT_ORDER: MeasurementKey[] = ["weightKg", "bmi", "bodyFatPct", "visceralFat", "muscleMassKg", "skeletalMusclePct", "bodyWaterPct", "boneMassKg", "metabolicAge", "waistCm", "tsfMm"];

export type AssessmentLike = {
  id: string;
  assessedOn: string;
  weightKg: string;
  heightCm: string;
  bmi: string;
  bodyFatPct: string | null;
  visceralFat: string | null;
  muscleMassKg: string | null;
  skeletalMusclePct: string | null;
  bodyWaterPct: string | null;
  boneMassKg: string | null;
  metabolicAge: number | null;
  waistCm: string | null;
  tsfMm: string | null;
  indicators: unknown;
};

export function valueOf(a: AssessmentLike, key: MeasurementKey): number | null {
  const raw = (a as unknown as Record<string, string | number | null>)[key];
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

export function rangeText(ind: Pick<Indicator, "low" | "high"> | undefined): string {
  if (!ind) return "";
  const low = ind.low === null ? null : Number(ind.low);
  const high = ind.high === null ? null : Number(ind.high);
  if (low !== null && high !== null) return `${low}–${high}`;
  if (high !== null) return `below ${high}`;
  if (low !== null) return `${low} or more`;
  return "";
}

export type ReportRow = {
  key: MeasurementKey;
  label: string;
  unit: string;
  value: number;
  category: Category;
  categoryLabel: string;
  normalRange: string;
  previous: number | null;
  sincePrevious: number | null;
  baseline: number | null;
  sinceBaseline: number | null;
};

/** `history` is the member's assessments oldest first; `current` is one of them. */
export function buildReport(history: AssessmentLike[], currentId: string) {
  const index = history.findIndex((a) => a.id === currentId);
  const current = history[index];
  if (!current) return null;
  const previous = index > 0 ? history[index - 1] : null;
  const baseline = index > 0 ? history[0] : null;
  const indicators = (current.indicators ?? {}) as Record<string, Indicator>;

  const rows: ReportRow[] = [];
  for (const key of REPORT_ORDER) {
    const value = valueOf(current, key);
    if (value === null) continue;
    const ind = indicators[key];
    const category = (ind?.category ?? "not_assessed") as Category;
    const prev = previous ? valueOf(previous, key) : null;
    const base = baseline ? valueOf(baseline, key) : null;
    rows.push({
      key,
      label: MEASUREMENTS[key].label,
      unit: MEASUREMENTS[key].unit,
      value,
      category,
      categoryLabel: CATEGORY_LABELS[category],
      normalRange: rangeText(ind),
      previous: prev,
      sincePrevious: change(value, prev),
      baseline: base,
      sinceBaseline: change(value, base),
    });
  }

  const upTo = history.slice(0, index + 1);
  const series = (key: MeasurementKey) => upTo.map((a) => ({ date: a.assessedOn, value: valueOf(a, key) })).filter((p): p is { date: string; value: number } => p.value !== null);
  const trends = (["weightKg", "bmi", "bodyFatPct", "muscleMassKg"] as MeasurementKey[])
    .map((key) => ({ key, label: MEASUREMENTS[key].label, unit: MEASUREMENTS[key].unit, points: series(key), low: indicators[key]?.low ?? null, high: indicators[key]?.high ?? null }))
    .filter((t) => t.points.length >= 2);

  return { current, previous, baseline, isBaseline: index === 0, number: index + 1, total: history.length, rows, trends };
}

export function formatChange(n: number | null, unit: string): string {
  if (n === null) return "—";
  if (n === 0) return "no change";
  return `${n > 0 ? "+" : "−"}${Math.abs(n)} ${unit}`;
}
