// One of the member's own nutrition reports, opened from the club QR page
// (MB-17): no separate link or last-4 check, the phone already knows them.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getAssessment, memberAssessments } from "@/features/nutrition/nutrition.service";
import { buildReport } from "@/features/nutrition/report-data";
import { memberLang } from "@/features/member/language";
import { clubFace, ownAssessment } from "@/features/member/member-page";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { isUuid } from "@/features/member/member-status";
import { ClubFooter, ClubHeader } from "../../../_components/club-chrome";
import { ReportView } from "../../../_components/report-view";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nutrition report", robots: { index: false, follow: false } };

export default async function MemberReportPage({ params }: { params: Promise<{ token: string; id: string }> }) {
  const { token, id } = await params;
  const club = await clubByQr(token);
  if (!club || !club.open || !isUuid(id)) notFound();
  const page = await withMemberPage(club, async (tx, scope, who) => {
    if (who.kind !== "member") return { kind: "away" as const };
    if (!(await ownAssessment(tx, who.member.id, id))) return { kind: "missing" as const };
    const found = await getAssessment(tx, id);
    const report = found ? buildReport(await memberAssessments(tx, who.member.id), id) : null;
    if (!found || !report) return { kind: "missing" as const };
    const { lang, t } = await memberLang(who.member.language);
    return {
      kind: "ok" as const,
      lang,
      t,
      face: await clubFace(tx, scope),
      firstName: who.member.fullName.split(" ")[0],
      a: found.assessment,
      report,
      tz: scope.club.timezone,
      today: scope.today,
      disclaimer: scope.rules["nutrition.disclaimer"],
    };
  });
  if (page.kind === "away") redirect(`/m/${token}`);
  if (page.kind === "missing") notFound();
  const { lang, t, face } = page;
  return (
    <div lang={lang}>
      <ClubHeader face={face} subtitle={t.reportTitle} lang={lang} t={t} qrToken={token} />
      <Link href={`/m/${token}`} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {face.name}
      </Link>
      <ReportView t={t} firstName={page.firstName} a={page.a} report={page.report} tz={page.tz} pdfHref={`/m/${token}/reports/${id}/pdf`} disclaimer={page.disclaimer} linkUntil={null} today={page.today} />
      <ClubFooter face={face} t={t} />
    </div>
  );
}
