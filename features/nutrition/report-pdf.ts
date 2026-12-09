import "server-only";

// Builds the nutrition report PDF for one assessment, inside the caller's
// scoped transaction (club panel, or a member's shared link).
import type { Tx } from "@/lib/db";
import { renderNutritionPdf } from "@/lib/pdf/nutrition-pdf";
import type { ClubScope } from "@/features/club/club-context";
import { getMember } from "@/features/members/members.service";
import { getAssessment, memberAssessments } from "./nutrition.service";
import { buildReport } from "./report-data";

export async function nutritionReportPdf(tx: Tx, scope: ClubScope, assessmentId: string): Promise<{ bytes: Uint8Array; filename: string; memberId: string } | null> {
  const found = await getAssessment(tx, assessmentId);
  if (!found) return null;
  const a = found.assessment;
  const member = await getMember(tx, a.memberId);
  if (!member) return null;
  const report = buildReport(await memberAssessments(tx, member.id), a.id);
  if (!report) return null;
  const { club, rules } = scope;
  const bytes = await renderNutritionPdf(
    {
      report,
      member: { name: member.fullName, code: member.memberCode, age: a.ageYears, sex: a.sex },
      assessedOn: a.assessedOn,
      bmr: a.bmrEstimate || a.deviceBmr || null,
      deviceModel: a.deviceModel,
      goals: a.goals,
      observations: a.observations,
      recommendations: a.recommendations,
      nextAssessmentOn: a.nextAssessmentOn,
      disclaimer: rules["nutrition.disclaimer"],
      reference: `${member.memberCode}/${a.assessedOn}`,
    },
    { name: club.displayName, addressLine: club.addressLine, city: club.city, phone: club.phone, email: club.email, letterheadText: club.letterheadText, footerText: club.footerText },
    club.timezone,
  );
  return { bytes, filename: `nutrition-report-${member.memberCode}-${a.assessedOn}.pdf`.replace(/[^A-Za-z0-9.-]/g, "_"), memberId: member.id };
}
