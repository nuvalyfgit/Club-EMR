// The nutrition report body, shared by the club panel and the member's
// shared-link page (server component; charts are client islands).
import { StatusBadge, type BadgeTone } from "@/components/app/status-badge";
import { TrendChart } from "@/components/app/charts";
import { formatChange, type buildReport } from "@/features/nutrition/report-data";
import type { Category } from "@/features/nutrition/nutrition-rules";

const TONE: Record<Category, BadgeTone> = { low: "info", normal: "success", high: "warning", very_high: "danger", not_assessed: "neutral" };

type Report = NonNullable<ReturnType<typeof buildReport>>;

export function ReportTable({ report, compact = false }: { report: Report; compact?: boolean }) {
  const showCompare = !report.isBaseline;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="border-b border-zinc-100 text-xs uppercase tracking-wider text-zinc-500 dark:border-zinc-800">
            <th className="py-3 pr-4 font-semibold">Measurement</th>
            <th className="py-3 pr-4 font-semibold">Result</th>
            <th className="py-3 pr-4 font-semibold">Category</th>
            {!compact && <th className="hidden py-3 pr-4 font-semibold md:table-cell">Normal range</th>}
            {showCompare && <th className="py-3 pr-4 text-right font-semibold">Since last</th>}
            {showCompare && report.baseline && report.previous?.id !== report.baseline.id && <th className="hidden py-3 text-right font-semibold sm:table-cell">Since first</th>}
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {report.rows.map((r) => (
            <tr key={r.key}>
              <td className="py-3 pr-4 font-medium text-zinc-800 dark:text-zinc-200">{r.label}</td>
              <td className="py-3 pr-4 tabular-nums text-zinc-900 dark:text-zinc-100">
                {r.value} <span className="text-xs text-zinc-500">{r.unit}</span>
              </td>
              <td className="py-3 pr-4">
                <StatusBadge tone={TONE[r.category]}>{r.categoryLabel}</StatusBadge>
              </td>
              {!compact && <td className="hidden py-3 pr-4 text-xs text-zinc-500 md:table-cell">{r.normalRange || "—"}</td>}
              {showCompare && <td className="py-3 pr-4 text-right tabular-nums text-zinc-600 dark:text-zinc-400">{formatChange(r.sincePrevious, r.unit)}</td>}
              {showCompare && report.baseline && report.previous?.id !== report.baseline.id && (
                <td className="hidden py-3 text-right tabular-nums text-zinc-600 sm:table-cell dark:text-zinc-400">{formatChange(r.sinceBaseline, r.unit)}</td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ReportTrends({ report }: { report: Report }) {
  if (report.trends.length === 0) return null;
  return (
    <div className="grid gap-6 md:grid-cols-2">
      {report.trends.map((t) => (
        <div key={t.key}>
          <p className="mb-2 text-sm font-medium text-zinc-700 dark:text-zinc-300">
            {t.label} <span className="text-xs text-zinc-500">({t.unit})</span>
          </p>
          <TrendChart data={t.points} label={t.label} unit={t.unit} low={t.low === null ? null : Number(t.low)} high={t.high === null ? null : Number(t.high)} />
        </div>
      ))}
    </div>
  );
}
