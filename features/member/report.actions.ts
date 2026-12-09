"use server";

// The check before a shared report opens: last 4 digits of the member's mobile.
import { z } from "zod";
import { eq, sql } from "drizzle-orm";
import { fail, formDataToObject, ok, type ActionResult } from "@/lib/action-result";
import { recordAudit } from "@/lib/audit";
import { withAppConnection } from "@/lib/db";
import { reportShares } from "@/lib/db/schema";
import { lastFour } from "@/lib/phone";
import { rateLimit } from "@/lib/rate-limit";
import { getRequestMeta } from "@/lib/request";
import { markVerified, MAX_FAILED_CHECKS, withShare } from "./report-share";

const schema = z.object({ token: z.string().min(20).max(80), last4: z.string().trim().regex(/^\d{4}$/, "Enter 4 digits") });

export async function verifyReportAction(raw: FormData): Promise<ActionResult<undefined>> {
  const parsed = schema.safeParse(formDataToObject(raw));
  if (!parsed.success) return fail("Enter the last 4 digits of your mobile number.", { last4: "Enter 4 digits" });
  const meta = await getRequestMeta();
  const { allowed } = await withAppConnection((db) => rateLimit(db, `report-verify:${meta.ipAddress ?? "unknown"}`, { limit: 20, windowMs: 15 * 60_000 }));
  if (!allowed) return fail("Too many attempts. Please try again later.");

  const result = await withShare(parsed.data.token, async (tx, open) => {
    if (open.state !== "verify" && open.state !== "ok") return { ok: false as const, error: "This link can no longer be opened. Ask the club for a new one." };
    if (lastFour(open.member.mobile) !== parsed.data.last4) {
      await tx.update(reportShares).set({ failedChecks: sql`${reportShares.failedChecks} + 1` }).where(eq(reportShares.id, open.share.id));
      const left = MAX_FAILED_CHECKS - open.share.failedChecks - 1;
      await recordAudit(tx, { clinicId: open.share.clinicId, actorType: "member", action: "REPORT_LINK_REFUSED", targetType: "assessment", targetId: open.share.assessmentId, memberId: open.member.id, outcome: "denied", meta });
      return { ok: false as const, error: left > 0 ? `Those digits don't match. ${left} ${left === 1 ? "try" : "tries"} left.` : "Too many wrong tries: this link is now locked. Ask the club for a new one." };
    }
    await markVerified(open.share.tokenHash);
    return { ok: true as const };
  });
  if (!result) return fail("This link is not valid.");
  return result.ok ? ok() : fail(result.error, { last4: "Check the digits" });
}
