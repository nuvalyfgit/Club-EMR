// CSV of the Super Admin audit trail, with the same filters as the page.
import { getOperatorSession } from "@/lib/auth/platform-session";
import { withPlatform } from "@/lib/db";
import { recordPlatformAudit } from "@/lib/audit";
import { requestMetaFrom } from "@/lib/request";
import { CSV_MAX_ROWS, csvFileName, csvResponse, toCsv } from "@/lib/csv";
import { PLATFORM_TIMEZONE } from "@/lib/format";
import { todayInTimeZone } from "@/lib/time";
import { listPlatformAudit, parsePlatformAuditFilter } from "@/features/platform/platform-audit.service";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const state = await getOperatorSession();
  if (state.status !== "ok") return new Response("Unauthorized", { status: 401 });
  const operator = state.ctx;
  if (operator.mustChangePassword || operator.mustEnrollMfa || operator.mustVerifyEmail) return new Response("Forbidden", { status: 403 });

  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const filter = parsePlatformAuditFilter(params);
  const rows = await withPlatform(async (db) => {
    const list = await listPlatformAudit(db, filter, PLATFORM_TIMEZONE, CSV_MAX_ROWS + 1);
    await recordPlatformAudit(db, { operatorId: operator.id, action: "PLATFORM_AUDIT_EXPORTED", targetType: "audit", details: { filter, rows: Math.min(list.length, CSV_MAX_ROWS) }, meta: requestMetaFrom(request) });
    return list;
  });

  const csv = toCsv(
    [
      { header: "Time (UTC)", value: (r) => r.createdAt },
      { header: "Action", value: (r) => r.action },
      { header: "Outcome", value: (r) => r.outcome },
      { header: "Operator", value: (r) => r.operatorName ?? r.operatorId ?? "" },
      { header: "Operator email", value: (r) => r.operatorEmail },
      { header: "Target type", value: (r) => r.targetType },
      { header: "Target", value: (r) => r.targetId },
      { header: "Organisation", value: (r) => (r.organizationCode ? `${r.organizationName} (${r.organizationCode})` : "") },
      { header: "IP address", value: (r) => r.ipAddress },
      { header: "Details", value: (r) => (r.details ? JSON.stringify(r.details) : "") },
    ],
    rows,
  );
  return csvResponse(csvFileName("super-admin-audit", todayInTimeZone(PLATFORM_TIMEZONE)), csv);
}
