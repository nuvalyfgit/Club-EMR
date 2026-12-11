// One nutrition report as the member sees it: on the shared link (/r) and on
// the club QR page (/m/.../reports/...). Shows the observations, the BMI
// category and the next assessment date (MB-22), and the link's expiry (MB-23).
import { FileDown } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { ReportTable, ReportTrends } from "@/components/app/nutrition-report";
import { fmt, type MemberText } from "@/lib/i18n/member";
import { formatDate } from "@/lib/format";
import type { buildReport } from "@/features/nutrition/report-data";

export const reportCard = "rounded-3xl border border-white/60 bg-white/95 p-5 shadow-xl sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/95";

type Report = NonNullable<ReturnType<typeof buildReport>>;

export type ReportAssessment = {
  assessedOn: string;
  weightKg: string | null;
  bmi: string | null;
  bmrEstimate: number | null;
  goals: string | null;
  observations: string | null;
  recommendations: string | null;
  nextAssessmentOn: string | null;
};

export function ReportView({
  t,
  firstName,
  a,
  report,
  tz,
  pdfHref,
  disclaimer,
  linkUntil,
  today,
}: {
  t: MemberText;
  firstName: string;
  a: ReportAssessment;
  report: Report;
  tz: string;
  pdfHref: string;
  disclaimer: string;
  /** When the shared link stops working; null on the member's own page. */
  linkUntil: Date | null;
  today: string;
}) {
  const bmiRow = report.rows.find((r) => r.key === "bmi");
  const bmiCategory = bmiRow && bmiRow.category !== "not_assessed" ? bmiRow.categoryLabel : null;
  const nextDue = a.nextAssessmentOn && a.nextAssessmentOn >= today ? a.nextAssessmentOn : null;
  const stats = [
    { label: t.weightLabel, value: a.weightKg ? String(Number(a.weightKg)) : "—", unit: a.weightKg ? "kg" : null, note: null as string | null },
    { label: t.bmiLabel, value: a.bmi ? String(Number(a.bmi)) : "—", unit: null, note: bmiCategory },
    { label: t.bmrLabel, value: a.bmrEstimate ? a.bmrEstimate.toLocaleString("en-IN") : "—", unit: a.bmrEstimate ? "kcal" : null, note: null },
  ];
  return (
    <div className="space-y-6">
      <div className={reportCard}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 dark:text-white">{fmt(t.resultsOf, { name: firstName })}</h1>
            <p className="text-sm text-zinc-500">
              {formatDate(a.assessedOn, tz)} · {report.isBaseline ? t.firstAssessment : fmt(t.assessmentNofM, { n: report.number, total: report.total })}
            </p>
          </div>
          <a href={pdfHref} className={buttonClass("secondary", "md", "w-full sm:w-auto")}>
            <FileDown className="h-4 w-4" aria-hidden /> {t.downloadPdf}
          </a>
        </div>
        <div className="mt-5 grid grid-cols-3 gap-2 text-center sm:mt-6 sm:gap-3">
          {stats.map((s) => (
            <div key={s.label} className="rounded-2xl bg-zinc-50 px-1.5 py-3 sm:px-2 sm:py-4 dark:bg-zinc-800/60">
              <p className="text-lg font-bold tabular-nums leading-tight text-zinc-900 sm:text-2xl dark:text-white">
                {s.value}
                {s.unit && <span className="ml-0.5 inline-block text-xs font-medium text-zinc-500 sm:text-sm">{s.unit}</span>}
              </p>
              <p className="text-xs text-zinc-500">{s.label}</p>
              {s.note && <p className="mt-1 text-xs font-medium text-zinc-700 dark:text-zinc-300">{s.note}</p>}
            </div>
          ))}
        </div>
        {nextDue && <p className="mt-4 text-sm font-medium text-zinc-700 dark:text-zinc-300">{fmt(t.nextAssessment, { date: formatDate(nextDue, tz) })}</p>}
      </div>

      <div className={reportCard}>
        <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-white">{t.results}</h2>
        <ReportTable report={report} compact sinceLastLabel={t.sinceLast} />
      </div>

      {report.trends.length > 0 && (
        <div className={reportCard}>
          <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-white">{t.yourProgress}</h2>
          <ReportTrends report={report} />
        </div>
      )}

      {(a.goals || a.observations || a.recommendations) && (
        <div className={`${reportCard} space-y-4`}>
          {a.goals && (
            <section>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">{t.goals}</h2>
              <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">{a.goals}</p>
            </section>
          )}
          {a.observations && (
            <section>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">{t.observations}</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{a.observations}</p>
            </section>
          )}
          {a.recommendations && (
            <section>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">{t.recommendations}</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{a.recommendations}</p>
            </section>
          )}
        </div>
      )}
      <div className="space-y-2 px-2 text-xs leading-relaxed text-zinc-500">
        {linkUntil && <p>{fmt(t.linkWorksUntil, { date: formatDate(linkUntil, tz) })}</p>}
        <p>{disclaimer}</p>
      </div>
    </div>
  );
}
