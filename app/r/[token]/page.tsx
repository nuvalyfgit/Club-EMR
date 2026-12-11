import type { Metadata } from "next";
import { eq, sql } from "drizzle-orm";
import { recordAudit } from "@/lib/audit";
import { reportShares } from "@/lib/db/schema";
import { getRequestMeta } from "@/lib/request";
import { getAssessment, memberAssessments } from "@/features/nutrition/nutrition.service";
import { buildReport } from "@/features/nutrition/report-data";
import { withShare } from "@/features/member/report-share";
import { memberLang } from "@/features/member/language";
import { clubFace } from "@/features/member/member-page";
import { ClubFooter, ClubHeader, MessageCard } from "../../m/_components/club-chrome";
import { ReportView, reportCard } from "../../m/_components/report-view";
import { VerifyForm } from "./VerifyForm";

export const metadata: Metadata = { title: "Nutrition report", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function SharedReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const meta = await getRequestMeta();
  const { lang, t } = await memberLang();

  const view = await withShare(token, async (tx, open) => {
    const face = await clubFace(tx, open.scope);
    if (open.state === "verify") return { kind: "verify" as const, face };
    if (open.state !== "ok") {
      const message = open.state === "expired" ? t.linkExpired : open.state === "revoked" ? t.linkRevoked : open.state === "locked" ? t.linkLocked : t.linkUnknownText;
      return { kind: "closed" as const, face, message };
    }
    const found = await getAssessment(tx, open.share.assessmentId);
    if (!found) return null;
    const report = buildReport(await memberAssessments(tx, open.member.id), found.assessment.id);
    if (!report) return null;
    await tx.update(reportShares).set({ openCount: sql`${reportShares.openCount} + 1`, lastOpenedAt: new Date() }).where(eq(reportShares.id, open.share.id));
    await recordAudit(tx, { clinicId: open.share.clinicId, actorType: "member", action: "REPORT_LINK_OPENED", targetType: "assessment", targetId: found.assessment.id, memberId: open.member.id, meta });
    return {
      kind: "report" as const,
      face,
      tz: open.scope.club.timezone,
      today: open.scope.today,
      disclaimer: open.scope.rules["nutrition.disclaimer"],
      firstName: open.member.fullName.split(" ")[0],
      a: found.assessment,
      report,
      linkUntil: open.share.expiresAt,
    };
  });

  if (!view) return <MessageCard title={t.linkUnknownTitle} text={t.linkUnknownText} />;
  const header = <ClubHeader face={view.face} subtitle={t.reportTitle} lang={lang} t={t} />;
  if (view.kind === "closed") {
    return (
      <>
        {header}
        <div className={reportCard}>
          <p className="text-sm text-zinc-700 dark:text-zinc-300">{view.message}</p>
        </div>
        <ClubFooter face={view.face} t={t} />
      </>
    );
  }
  if (view.kind === "verify") {
    return (
      <>
        {header}
        <div className={`${reportCard} mx-auto max-w-md`}>
          <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.verifyTitle}</h1>
          <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.verifyText}</p>
          <VerifyForm token={token} label={t.last4} button={t.openMyReport} />
        </div>
        <ClubFooter face={view.face} t={t} />
      </>
    );
  }
  return (
    <div lang={lang}>
      {header}
      <ReportView t={t} firstName={view.firstName} a={view.a} report={view.report} tz={view.tz} pdfHref={`/r/${token}/pdf`} disclaimer={view.disclaimer} linkUntil={view.linkUntil} today={view.today} />
      <ClubFooter face={view.face} t={t} />
    </div>
  );
}
