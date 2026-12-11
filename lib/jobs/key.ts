// Who may start the background jobs: the in-process scheduler (a random key
// made when the server starts, shared through globalThis because
// instrumentation and route handlers are separate bundles in one process), or
// an outside scheduler that sends CRON_SECRET (at least 32 characters).
import { randomBytes, timingSafeEqual } from "crypto";

const holder = globalThis as unknown as { nuvaJobsKey?: string };

/** The scheduler's key for this server process (made on first use). */
export function processJobsKey(): string {
  return (holder.nuvaJobsKey ??= randomBytes(32).toString("hex"));
}

function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** True when the Authorization header carries a valid job key. */
export function jobsAuthorized(header: string | null): boolean {
  const token = header?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return false;
  if (holder.nuvaJobsKey && same(token, holder.nuvaJobsKey)) return true;
  const secret = process.env.CRON_SECRET;
  return Boolean(secret && secret.length >= 32 && same(token, secret));
}
