import type { Metadata } from "next";
import { eq, sql } from "drizzle-orm";
import { FileDown, Leaf } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { ReportTable, ReportTrends } from "@/components/app/nutrition-report";
import { recordAudit } from "@/lib/audit";
import { reportShares } from "@/lib/db/schema";
import { formatDate } from "@/lib/format";
import { getRequestMeta } from "@/lib/request";
import { getAssessment, memberAssessments } from "@/features/nutrition/nutrition.service";
import { buildReport } from "@/features/nutrition/report-data";
import { withShare } from "@/features/member/report-share";
import { VerifyForm } from "./VerifyForm";

export const metadata: Metadata = { title: "Nutrition report", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function Shell({ club, children }: { club: string; children: React.ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <div className="accent-gradient flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg">
          <Leaf className="h-6 w-6 text-white" aria-hidden />
        </div>
        <div>
          <p className="text-lg font-semibold text-zinc-900 dark:text-white">{club}</p>
          <p className="text-xs text-zinc-500">Nutrition report</p>
        </div>
      </div>
      {children}
    </div>
  );
}

const card = "rounded-3xl border border-white/60 bg-white/95 p-6 shadow-xl sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/95";

const MESSAGES = {
  expired: "This link has expired. Ask the club to send a new one.",
  revoked: "This link was withdrawn by the club.",
  locked: "Too many wrong tries: this link is locked. Ask the club for a new one.",
};

export default async function SharedReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const meta = await getRequestMeta();

  const view = await withShare(token, async (tx, open) => {
    const clubName = open.scope.club.displayName;
    if (open.state === "verify") return { kind: "verify" as const, clubName };
    if (open.state !== "ok") return { kind: "closed" as const, clubName, message: MESSAGES[open.state as keyof typeof MESSAGES] ?? "This link cannot be opened." };
    const found = await getAssessment(tx, open.share.assessmentId);
    if (!found) return null;
    const report = buildReport(await memberAssessments(tx, open.member.id), found.assessment.id);
    if (!report) return null;
    await tx.update(reportShares).set({ openCount: sql`${reportShares.openCount} + 1`, lastOpenedAt: new Date() }).where(eq(reportShares.id, open.share.id));
    await recordAudit(tx, { clinicId: open.share.clinicId, actorType: "member", action: "REPORT_LINK_OPENED", targetType: "assessment", targetId: found.assessment.id, memberId: open.member.id, meta });
    return { kind: "report" as const, clubName, tz: open.scope.club.timezone, disclaimer: open.scope.rules["nutrition.disclaimer"], firstName: open.member.fullName.split(" ")[0], a: found.assessment, report };
  });

  if (!view) {
    return (
      <div className={card}>
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">Link not recognised</h1>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Check that the whole link was copied, or ask the club for a new one.</p>
      </div>
    );
  }
  if (view.kind === "closed") {
    return (
      <Shell club={view.clubName}>
        <div className={card}>
          <p className="text-sm text-zinc-700 dark:text-zinc-300">{view.message}</p>
        </div>
      </Shell>
    );
  }
  if (view.kind === "verify") {
    return (
      <Shell club={view.clubName}>
        <div className={`${card} mx-auto max-w-md`}>
          <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">Your report is ready</h1>
          <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">For your privacy, confirm it&apos;s you.</p>
          <VerifyForm token={token} />
        </div>
      </Shell>
    );
  }

  const { a, report, tz } = view;
  return (
    <Shell club={view.clubName}>
      <div className={card}>
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <h1 className="text-2xl font-semibold text-zinc-900 dark:text-white">{view.firstName}&apos;s results</h1>
            <p className="text-sm text-zinc-500">
              {formatDate(a.assessedOn, tz)} · {report.isBaseline ? "first assessment" : `assessment ${report.number} of ${report.total}`}
            </p>
          </div>
          <a href={`/r/${token}/pdf`} className={buttonClass("secondary", "md")}>
            <FileDown className="h-4 w-4" /> Download PDF
          </a>
        </div>
        <div className="mt-6 grid grid-cols-3 gap-3 text-center">
          {[
            { label: "Weight", value: `${Number(a.weightKg)} kg` },
            { label: "BMI", value: Number(a.bmi) },
            { label: "BMR", value: a.bmrEstimate ? `${a.bmrEstimate.toLocaleString()} kcal` : "—" },
          ].map((s) => (
            <div key={s.label} className="rounded-2xl bg-zinc-50 px-2 py-4 dark:bg-zinc-800/60">
              <p className="text-xl font-bold text-zinc-900 sm:text-2xl dark:text-white">{s.value}</p>
              <p className="text-xs text-zinc-500">{s.label}</p>
            </div>
          ))}
        </div>
      </div>

      <div className={card}>
        <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-white">Results</h2>
        <ReportTable report={report} compact />
      </div>

      {report.trends.length > 0 && (
        <div className={card}>
          <h2 className="mb-4 text-lg font-semibold text-zinc-900 dark:text-white">Your progress</h2>
          <ReportTrends report={report} />
        </div>
      )}

      {(a.recommendations || a.goals) && (
        <div className={card}>
          {a.goals && (
            <>
              <h2 className="text-lg font-semibold text-zinc-900 dark:text-white">Goals</h2>
              <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">{a.goals}</p>
            </>
          )}
          {a.recommendations && (
            <>
              <h2 className="mt-4 text-lg font-semibold text-zinc-900 dark:text-white">Recommendations</h2>
              <p className="mt-1 whitespace-pre-wrap text-sm text-zinc-700 dark:text-zinc-300">{a.recommendations}</p>
            </>
          )}
        </div>
      )}
      <p className="px-2 text-xs leading-relaxed text-zinc-500">{view.disclaimer}</p>
    </Shell>
  );
}
