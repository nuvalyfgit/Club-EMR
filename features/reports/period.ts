// Report periods from URL params: last 7/30/90 days or a custom from/to.
import { addDaysToDateString, isValidDateString } from "@/lib/time";

export type Period = { from: string; to: string; preset: "7" | "30" | "90" | "custom" };

export function parsePeriod(params: Record<string, string | undefined>, today: string): Period {
  if (params.from && params.to && isValidDateString(params.from) && isValidDateString(params.to)) {
    const to = params.to > today ? today : params.to;
    let from = params.from > to ? to : params.from;
    if (from < addDaysToDateString(to, -366)) from = addDaysToDateString(to, -366);
    return { from, to, preset: "custom" };
  }
  const preset = params.days === "7" || params.days === "90" ? params.days : "30";
  return { from: addDaysToDateString(today, -(Number(preset) - 1)), to: today, preset };
}

/** Every day from..to, for charts that must show empty days. */
export function eachDay(from: string, to: string): string[] {
  const days: string[] = [];
  for (let d = from; d <= to && days.length < 400; d = addDaysToDateString(d, 1)) days.push(d);
  return days;
}
