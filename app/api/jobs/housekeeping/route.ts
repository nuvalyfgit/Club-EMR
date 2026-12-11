import { runHousekeeping } from "@/features/jobs/housekeeping";
import { jobsAuthorized } from "@/lib/jobs/key";
import { describeError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * Runs the background housekeeping for every club (XC-1): auto-close, purge
 * of old rejected requests, daily summary emails. Called every 15 minutes by
 * the server itself (instrumentation.ts), or by an outside scheduler with
 * `Authorization: Bearer $CRON_SECRET`. Returns counts only.
 */
export async function POST(request: Request) {
  if (!jobsAuthorized(request.headers.get("authorization"))) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }
  try {
    const results = await runHousekeeping();
    return Response.json({
      clubs: results.length,
      closed: results.reduce((n, r) => n + r.closed, 0),
      purged: results.reduce((n, r) => n + r.purged, 0),
      summaries: results.filter((r) => r.summary === "sent").length,
      failed: results.filter((r) => r.error || r.summary === "failed").length,
    });
  } catch (error) {
    console.error("[jobs] housekeeping failed:", describeError(error));
    return Response.json({ error: "Housekeeping failed." }, { status: 500 });
  }
}
