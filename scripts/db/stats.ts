// Development helper: row counts and a few consistency checks.
//   npx tsx scripts/db/stats.ts
import dotenv from "dotenv";
import postgres from "postgres";

dotenv.config({ path: [".env.local", ".env"], quiet: true });

async function main() {
  const sql = postgres(process.env.DATABASE_OWNER_URL ?? "", { onnotice: () => {} });
  try {
    const rows = await sql`
      select 'members' t, count(*) from app.members union all
      select 'visits closed', count(*) from app.visit_sessions where status = 'closed' union all
      select 'visits open', count(*) from app.visit_sessions where status = 'open' union all
      select 'packages active', count(*) from app.subscriptions where status = 'active' union all
      select 'invoices', count(*) from app.invoices union all
      select 'payments', count(*) from app.payments union all
      select 'assessments', count(*) from app.nutrition_assessments union all
      select 'requests pending', count(*) from app.registration_requests where status = 'pending' union all
      select 'audit events', count(*) from app.audit_events union all
      select 'over-used packages (must be 0)', count(*) from app.subscriptions where visits_consumed + visits_reserved > visits_allocated union all
      select 'ledger mismatches (must be 0)', count(*) from app.subscriptions s where s.visits_consumed <> (select count(*) from app.visit_credits c where c.subscription_id = s.id and c.kind = 'consume')`;
    for (const r of rows) console.log(`${String(r.t).padEnd(34)} ${r.count}`);
  } finally {
    await sql.end();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
