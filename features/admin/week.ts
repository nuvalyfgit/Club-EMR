// "This week" for head-office reports, by the club rule alerts.weekStartsOn (AD-6). Pure.
import { addDaysToDateString } from "@/lib/time";

/** The first day of the week containing `today` (YYYY-MM-DD). */
export function weekStartOf(today: string, startsOn: string): string {
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  const back = startsOn === "sunday" ? dow : (dow + 6) % 7;
  return addDaysToDateString(today, -back);
}

/**
 * Month to date and the same days of last month (AD-13): on 31 March the
 * comparison is 1–28/29 February, the whole of the shorter month.
 */
export function monthToDate(today: string): { from: string; to: string; prevFrom: string; prevTo: string } {
  const [y, m, d] = today.split("-").map(Number);
  const pad = (n: number) => String(n).padStart(2, "0");
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  const prevDays = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return { from: `${y}-${pad(m)}-01`, to: today, prevFrom: `${py}-${pad(pm)}-01`, prevTo: `${py}-${pad(pm)}-${pad(Math.min(d, prevDays))}` };
}
