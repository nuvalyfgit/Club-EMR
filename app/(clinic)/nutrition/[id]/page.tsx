import Link from "next/link";
import { notFound } from "next/navigation";
import { Apple, FileDown } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { ConfirmAction } from "@/components/app/dialogs";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { ReportTable, ReportTrends } from "@/components/app/nutrition-report";
import { StatusBadge } from "@/components/app/status-badge";
import { recordViewAudit } from "@/lib/audit";
import { emailEnabled } from "@/lib/email/config";
import { can, requireClinic } from "@/lib/auth/clinic-session";
import { formatDate, formatDateTime, formatRelative } from "@/lib/format";
import { getRequestMeta } from "@/lib/request";
import { getMember } from "@/features/members/members.service";
import { getAssessment, listShares, memberAssessments } from "@/features/nutrition/nutrition.service";
import { buildReport } from "@/features/nutrition/report-data";
import { withClub } from "@/features/club/page-data";
import { revokeShareAction, voidAssessmentAction } from "@/features/club/nutrition.actions";
import { CorrectionDialog, ShareLink } from "./AssessmentTools";

export const metadata = { title: "Assessment" };

export default async function AssessmentPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireClinic({ permission: "nutrition:read", module: "nutrition" });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const meta = await getRequestMeta();

  const data = await withClub(ctx, async (tx, { club, rules }) => {
    const found = await getAssessment(tx, id);
    if (!found) return null;
    const member = await getMember(tx, found.assessment.memberId);
    if (!member) return null;
    await recordViewAudit(tx, { clinicId: ctx.clinicId, actorUserId: ctx.userId, action: "ASSESSMENT_VIEWED", targetType: "assessment", targetId: id, memberId: member.id, meta });
    // A void assessment still opens here, read-only, judged among all of the member's assessments.
    const history = await memberAssessments(tx, member.id, { includeVoided: Boolean(found.assessment.voidedAt) });
    return { club, rules, found, member, history, shares: can(ctx, "nutrition:share") && !found.assessment.voidedAt ? await listShares(tx, id) : [] };
  });
  if (!data) notFound();
  const report = buildReport(data.history, id);
  if (!report) notFound();
  const a = data.found.assessment;
  const tz = data.club.timezone;
  const now = new Date();
  const isVoid = Boolean(a.voidedAt);
  const canWrite = can(ctx, "nutrition:write") && !isVoid;

  return (
    <PageShell width="default">
      <PageHeader
        icon={Apple}
        eyebrow={
          <Link href={`/members/${data.member.id}`} className="hover:underline">
            {data.member.fullName} · <span className="font-mono">{data.member.memberCode}</span>
          </Link>
        }
        title={`Assessment of ${formatDate(a.assessedOn, tz)}`}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {report.isBaseline ? <StatusBadge tone="accent">Baseline</StatusBadge> : <StatusBadge>{`${report.number} of ${report.total}`}</StatusBadge>}
            {a.version > 1 && <StatusBadge tone="warning">Corrected</StatusBadge>}
            {isVoid && <StatusBadge tone="danger">Void</StatusBadge>}
            <span className="text-sm">
              {a.ageYears} yrs · {a.sex}
              {a.deviceModel ? ` · ${a.deviceModel}` : ""}
            </span>
          </span>
        }
        actions={
          <>
            {!isVoid && (
              <a href={`/api/club/assessments/${a.id}/pdf`} target="_blank" rel="noopener" className={buttonClass("secondary", "md")}>
                <FileDown className="h-4 w-4" aria-hidden /> Report PDF
              </a>
            )}
            {canWrite && (
              <ReasonDialog
                action={voidAssessmentAction}
                hidden={{ assessmentId: a.id }}
                trigger="Void"
                variant="ghost"
                size="md"
                title="Void this assessment?"
                description="For an assessment recorded for the wrong member or on the wrong date. It stays on record, leaves reports and progress, gives back an included assessment it used, and its share links stop working."
                placeholder="Recorded for the wrong member"
                submitLabel="Void assessment"
                successMessage="Assessment voided"
                destructive
              />
            )}
            {canWrite && (
              <CorrectionDialog
                assessmentId={a.id}
                initial={{
                  heightCm: Number(a.heightCm),
                  weightKg: Number(a.weightKg),
                  bodyFatPct: a.bodyFatPct === null ? null : Number(a.bodyFatPct),
                  visceralFat: a.visceralFat === null ? null : Number(a.visceralFat),
                  muscleMassKg: a.muscleMassKg === null ? null : Number(a.muscleMassKg),
                  skeletalMusclePct: a.skeletalMusclePct === null ? null : Number(a.skeletalMusclePct),
                  bodyWaterPct: a.bodyWaterPct === null ? null : Number(a.bodyWaterPct),
                  boneMassKg: a.boneMassKg === null ? null : Number(a.boneMassKg),
                  metabolicAge: a.metabolicAge,
                  deviceBmr: a.deviceBmr,
                  waistCm: a.waistCm === null ? null : Number(a.waistCm),
                  tsfMm: a.tsfMm === null ? null : Number(a.tsfMm),
                  observations: a.observations,
                  recommendations: a.recommendations,
                }}
              />
            )}
          </>
        }
      />

      {isVoid && (
        <div role="status" className="rounded-2xl border border-red-200 bg-red-50 px-5 py-4 text-sm text-red-800 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
          Void since {formatDateTime(a.voidedAt!, tz)}
          {a.voidReason ? `: ${a.voidReason}` : ""}. It is kept on record only and is left out of reports and progress.
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: "BMI", value: Number(a.bmi) },
          { label: "BMR estimate", value: a.bmrEstimate ? `${a.bmrEstimate.toLocaleString()} kcal` : "—" },
          { label: "Next assessment", value: a.nextAssessmentOn ? formatDate(a.nextAssessmentOn, tz) : "—" },
        ].map((s) => (
          <div key={s.label} className="rounded-2xl border border-zinc-200 bg-white/70 p-5 dark:border-zinc-800 dark:bg-zinc-900/50">
            <p className="text-sm text-zinc-500">{s.label}</p>
            <p className="mt-1 text-2xl font-bold text-zinc-900 dark:text-white">{s.value}</p>
          </div>
        ))}
      </div>

      <Panel title="Results" description={report.isBaseline ? "This is the first assessment: later ones are compared with it." : "Compared with the previous assessment and the first one."}>
        <ReportTable report={report} />
      </Panel>

      {report.trends.length > 0 && (
        <Panel title="Progress" description="The green band is the normal range.">
          <ReportTrends report={report} />
        </Panel>
      )}

      {(a.goals || a.observations || a.recommendations) && (
        <Panel title="Notes">
          <DetailList
            items={[
              ...(a.goals ? [{ label: "Goals", value: a.goals }] : []),
              ...(a.observations ? [{ label: "Observations", value: <span className="whitespace-pre-wrap">{a.observations}</span> }] : []),
              ...(a.recommendations ? [{ label: "Recommendations", value: <span className="whitespace-pre-wrap">{a.recommendations}</span> }] : []),
            ]}
          />
        </Panel>
      )}

      {can(ctx, "nutrition:share") && !isVoid && (
        <Panel
          title="Share with the member"
          description={`A secure link valid for ${data.rules["sharing.linkDays"]} days${data.rules["sharing.verify"] === "last4" ? ", opened with the last 4 digits of the member's mobile" : ""}.`}
        >
          <ShareLink
            assessmentId={a.id}
            mobile={data.member.mobile}
            firstName={data.member.fullName.split(" ")[0]}
            clubName={data.club.displayName}
            whatsapp={data.rules["sharing.whatsapp"] !== "off"}
            verify={data.rules["sharing.verify"] === "last4"}
            email={data.rules["sharing.email"] && emailEnabled() ? data.member.email ?? null : null}
          />
          {data.shares.length > 0 && (
            <ul className="mt-6 divide-y divide-zinc-100 border-t border-zinc-100 dark:divide-zinc-800 dark:border-zinc-800">
              {data.shares.map((s) => {
                const live = !s.revokedAt && s.expiresAt > now;
                return (
                  <li key={s.id} className="flex items-center justify-between gap-4 py-3 text-sm">
                    <span className="text-zinc-700 dark:text-zinc-300">
                      {s.channel === "whatsapp" ? "WhatsApp" : "Link"} · created {formatRelative(s.createdAt)}
                      <span className="block text-xs text-zinc-500">
                        {s.openCount ? `Opened ${s.openCount} time${s.openCount === 1 ? "" : "s"}${s.lastOpenedAt ? `, last ${formatDateTime(s.lastOpenedAt, tz)}` : ""}` : "Not opened yet"}
                      </span>
                    </span>
                    {live ? (
                      <ConfirmAction action={revokeShareAction} input={{ shareId: s.id }} trigger="Revoke" title="Revoke this link?" description="The link stops working straight away." confirmLabel="Revoke" successMessage="Link revoked" destructive />
                    ) : (
                      <StatusBadge>{s.revokedAt ? "Revoked" : "Expired"}</StatusBadge>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      )}

      {data.found.corrections.length > 0 && (
        <Panel title="Corrections" description="Every change to the measured values, with the reason.">
          <ul className="space-y-3 text-sm">
            {data.found.corrections.map((c) => (
              <li key={c.id} className="rounded-xl bg-zinc-50 px-4 py-3 dark:bg-zinc-800/60">
                <span className="font-medium">{formatDateTime(c.createdAt, tz)}</span> · {c.reason}
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </PageShell>
  );
}
