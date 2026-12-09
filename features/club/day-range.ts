// Club-local calendar days to UTC instants, for range queries.
import { addDaysToDateString, zonedTimeToUtc } from "@/lib/time";

export function dayRange(fromDate: string, toDate: string, timeZone: string): { from: Date; to: Date } {
  return { from: zonedTimeToUtc(fromDate, "00:00", timeZone), to: zonedTimeToUtc(addDaysToDateString(toDate, 1), "00:00", timeZone) };
}
