// Settings that protect patient data, checked at start-up. A misconfigured
// server exits with the reason instead of staying up and answering every
// request with an error, which would hide the problem from Docker and from
// whoever is watching.
import { assertKeyring } from "./lib/keyring";
import { databaseSsl } from "./lib/db/ssl";

export async function checkProtections() {
  try {
    assertKeyring();
    for (const name of ["DATABASE_URL", "PLATFORM_DATABASE_URL", "PROVISIONER_DATABASE_URL"]) {
      if (process.env[name]) databaseSsl(process.env[name]);
    }
  } catch (error) {
    console.error(`NuvaLyf will not start: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}

/**
 * Starts the background housekeeping (XC-1): every JOBS_INTERVAL_MINUTES
 * (default 15) the server calls its own /api/jobs/housekeeping. On by default
 * in production; JOBS_ENABLED=false turns it off (for example when an outside
 * scheduler calls the route with CRON_SECRET), JOBS_ENABLED=true turns it on
 * in development.
 */
export async function startJobs() {
  const enabled = process.env.JOBS_ENABLED ? process.env.JOBS_ENABLED === "true" : process.env.NODE_ENV === "production";
  if (!enabled || !process.env.DATABASE_URL) return;
  const { processJobsKey } = await import("./lib/jobs/key");
  const key = processJobsKey();
  const minutes = Math.max(5, Number(process.env.JOBS_INTERVAL_MINUTES) || 15);
  const url = `http://127.0.0.1:${process.env.PORT || 3000}/api/jobs/housekeeping`;
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const res = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(5 * 60_000) });
      if (!res.ok) console.error(`[jobs] housekeeping answered ${res.status}`);
    } catch (error) {
      console.error(`[jobs] housekeeping could not run: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      running = false;
    }
  };
  // First run a minute after start-up, when the server is taking requests.
  setTimeout(run, 60_000).unref();
  setInterval(run, minutes * 60_000).unref();
}
