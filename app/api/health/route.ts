import { sql } from "drizzle-orm";
import { withAppConnection } from "@/lib/db";
import { describeError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/**
 * Liveness + readiness for load balancers and Docker. 503 only when the
 * database is unreachable. No internal detail is exposed beyond the commit the
 * image was built from, which the deploy pipeline waits for.
 */
const version = process.env.APP_VERSION || "dev";

export async function GET() {
  try {
    await withAppConnection((db) => db.execute(sql`select 1`));
    return Response.json({ status: "ok", database: "ok", version });
  } catch (error) {
    console.error("[health] database check failed:", describeError(error));
    return Response.json({ status: "error", database: "unreachable", version }, { status: 503 });
  }
}
