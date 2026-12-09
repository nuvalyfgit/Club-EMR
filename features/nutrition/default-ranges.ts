// Starter reference ranges every new club gets. They are common published
// adult values, not medical advice: the club's nutrition lead reviews and
// edits them in the Admin panel (each edit becomes a new version, and every
// assessment keeps the range it was judged by).
//
// Boundaries: value < low → Low; < high → Normal; < veryHigh → High; else Very high.

type Row = { measurement: string; unit: string; sex: "any" | "male" | "female"; ageMin: number; ageMax: number; low: string | null; high: string | null; veryHigh: string | null; source: string };

const BODY_FAT = "Gallagher et al. 2000 (used by Omron/Tanita charts)";
const SMM = "Omron body composition guide";

export const DEFAULT_RANGES: Row[] = [
  { measurement: "bmi", unit: "kg/m²", sex: "any", ageMin: 18, ageMax: 120, low: "18.5", high: "25", veryHigh: "30", source: "WHO adult BMI classification" },

  { measurement: "bodyFatPct", unit: "%", sex: "male", ageMin: 18, ageMax: 39, low: "8", high: "20", veryHigh: "25", source: BODY_FAT },
  { measurement: "bodyFatPct", unit: "%", sex: "male", ageMin: 40, ageMax: 59, low: "11", high: "22", veryHigh: "28", source: BODY_FAT },
  { measurement: "bodyFatPct", unit: "%", sex: "male", ageMin: 60, ageMax: 120, low: "13", high: "25", veryHigh: "30", source: BODY_FAT },
  { measurement: "bodyFatPct", unit: "%", sex: "female", ageMin: 18, ageMax: 39, low: "21", high: "33", veryHigh: "39", source: BODY_FAT },
  { measurement: "bodyFatPct", unit: "%", sex: "female", ageMin: 40, ageMax: 59, low: "23", high: "34", veryHigh: "40", source: BODY_FAT },
  { measurement: "bodyFatPct", unit: "%", sex: "female", ageMin: 60, ageMax: 120, low: "24", high: "36", veryHigh: "42", source: BODY_FAT },

  { measurement: "visceralFat", unit: "level", sex: "any", ageMin: 18, ageMax: 120, low: null, high: "10", veryHigh: "15", source: "Omron visceral fat levels" },

  { measurement: "skeletalMusclePct", unit: "%", sex: "male", ageMin: 18, ageMax: 39, low: "33.3", high: "39.4", veryHigh: "44.1", source: SMM },
  { measurement: "skeletalMusclePct", unit: "%", sex: "male", ageMin: 40, ageMax: 59, low: "33.1", high: "39.2", veryHigh: "43.9", source: SMM },
  { measurement: "skeletalMusclePct", unit: "%", sex: "male", ageMin: 60, ageMax: 120, low: "32.9", high: "39", veryHigh: "43.7", source: SMM },
  { measurement: "skeletalMusclePct", unit: "%", sex: "female", ageMin: 18, ageMax: 39, low: "24.3", high: "30.4", veryHigh: "35.4", source: SMM },
  { measurement: "skeletalMusclePct", unit: "%", sex: "female", ageMin: 40, ageMax: 59, low: "24.1", high: "30.2", veryHigh: "35.2", source: SMM },
  { measurement: "skeletalMusclePct", unit: "%", sex: "female", ageMin: 60, ageMax: 120, low: "23.9", high: "30", veryHigh: "35", source: SMM },

  { measurement: "bodyWaterPct", unit: "%", sex: "male", ageMin: 18, ageMax: 120, low: "50", high: "65", veryHigh: null, source: "Tanita body water guide" },
  { measurement: "bodyWaterPct", unit: "%", sex: "female", ageMin: 18, ageMax: 120, low: "45", high: "60", veryHigh: null, source: "Tanita body water guide" },

  { measurement: "waistCm", unit: "cm", sex: "male", ageMin: 18, ageMax: 120, low: null, high: "90", veryHigh: "102", source: "IDF South Asian / WHO waist cut-offs" },
  { measurement: "waistCm", unit: "cm", sex: "female", ageMin: 18, ageMax: 120, low: null, high: "80", veryHigh: "88", source: "IDF South Asian / WHO waist cut-offs" },
];
