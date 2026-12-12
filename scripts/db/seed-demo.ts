// Development only: a demo organisation with two trial clubs, staff, members,
// packages, visits and assessments, so every screen has something to show.
//
//   npm run db:seed-demo
//
// Refuses to run when NODE_ENV=production. Prints the demo sign-ins.
import "./load-env";
import { eq, sql as dsql } from "drizzle-orm";
import { withClinic, withPlatform, withProvisioner } from "@/lib/db";
import { admins, plans } from "@/lib/db/schema";
import { hashPassword } from "@/lib/auth/passwords";
import { addDaysToDateString } from "@/lib/time";
import { createPlan } from "@/features/platform/plans.service";
import { onboardOrganization } from "@/features/platform/onboarding.service";
import { createStaff } from "@/features/staff/staff.service";
import { clubScope } from "@/features/club/club-context";
import { createMember } from "@/features/members/members.service";
import { submitRegistration, currentNotice } from "@/features/members/registration.service";
import { listPlans, sellPackage } from "@/features/billing/billing.service";
import { checkIn, checkOut } from "@/features/attendance/attendance.service";
import { recordAssessment } from "@/features/nutrition/nutrition.service";
import { ensurePlatformAdmin, ownerConnection } from "./tasks";

const DEMO_PASSWORD = "NuvaClub-Demo-2026";
const TZ = "Asia/Kolkata";

const FIRST = ["Aarav", "Priya", "Rohan", "Ananya", "Vikram", "Sneha", "Karan", "Meera", "Arjun", "Divya", "Rahul", "Kavya", "Siddharth", "Pooja"];
const LAST = ["Sharma", "Iyer", "Reddy", "Nair", "Patel", "Gupta", "Rao", "Menon", "Singh", "Das"];

function rnd(seed: number) {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("The demo seed never runs in production.");
  const owner = ownerConnection();
  try {
    const email = process.env.PLATFORM_ADMIN_EMAIL || "superadmin@nuvaclub.local";
    await ensurePlatformAdmin(owner, { email, password: process.env.PLATFORM_ADMIN_PASSWORD || DEMO_PASSWORD, name: "Super Admin" });
    const [operator] = await owner`select id from platform.operators where lower(email) = ${email.toLowerCase()}`;

    const existing = await owner`select id from platform.organizations where code = 'demo'`;
    if (existing.length) {
      console.log("✓ Demo organisation already exists; nothing to do. Run npm run db:reset first for a fresh demo.");
      return;
    }

    // A plan with both modules.
    const planId = await withPlatform(async (db) => {
      const [found] = await db.select({ id: plans.id }).from(plans).where(eq(plans.name, "Club Pro")).limit(1);
      if (found) return found.id;
      return (await createPlan(db, { name: "Club Pro", description: "Attendance, billing, reports and nutrition", maxClubs: 5, modules: ["nutrition", "reports"] })).id;
    });

    const org = await withProvisioner((tx) =>
      onboardOrganization(
        tx,
        {
          name: "Green Leaf Nutrition",
          code: "demo",
          planId,
          timezone: TZ,
          contactName: "Demo Owner",
          contactEmail: "owner@demo.nuvaclub.local",
          owner: { name: "Demo Owner", email: "owner@demo.nuvaclub.local" },
          clubs: [
            { name: "Green Leaf Indiranagar", code: "gl-indiranagar", city: "Bengaluru" },
            { name: "Green Leaf Koramangala", code: "gl-koramangala", city: "Bengaluru" },
          ],
        },
        operator.id,
        { ipAddress: null, userAgent: "seed-demo" },
      ),
    );

    // Known demo passwords (dev only), so nobody has to copy one-time passwords.
    const demoHash = await hashPassword(DEMO_PASSWORD);
    await withProvisioner((tx) => tx.update(admins).set({ passwordHash: demoHash, mustChangePassword: false }).where(eq(admins.organizationId, org.organizationId)));

    const logins: string[] = [`Admin panel   /admin/login   owner@demo.nuvaclub.local`];
    for (const [i, club] of org.clubs.entries()) {
      const short = club.code.replace("gl-", "");
      const staff = [
        { firstName: "Maya", lastName: "Manager", email: `manager.${short}@demo.nuvaclub.local`, roleKeys: ["club_manager"] },
        { firstName: "Ravi", lastName: "Reception", email: `reception.${short}@demo.nuvaclub.local`, roleKeys: ["reception"] },
        { firstName: "Nisha", lastName: "Coach", email: `coach.${short}@demo.nuvaclub.local`, roleKeys: ["coach"] },
      ];
      const ids = await withProvisioner(async (tx) => {
        await tx.execute(dsql`select set_config('app.clinic_id', ${club.id}, true)`);
        const out: string[] = [];
        for (const s of staff) out.push((await createStaff(tx, club.id, s, operator.id)).id);
        await tx.execute(dsql`update app.users set password_hash = ${demoHash}, must_change_password = false where clinic_id = ${club.id}`);
        return out;
      });
      for (const s of staff) logins.push(`Club panel    /login?club=${club.code}   ${s.email}`);
      await seedClub(club.id, ids[0], ids[2], 1000 + i * 77);
    }

    await backdate(owner);
    console.log("\n✓ Demo data ready. Password for every demo account:", DEMO_PASSWORD);
    console.log(`  Super Admin   /platform/login   ${email}${process.env.PLATFORM_ADMIN_PASSWORD ? " (password from PLATFORM_ADMIN_PASSWORD)" : ""}`);
    for (const l of logins) console.log(`  ${l}`);
  } finally {
    await owner.end();
  }
}

/** Members, packages, today's visits and assessments, written through the real services. */
async function seedClub(clinicId: string, managerId: string, coachId: string, seed: number) {
  const random = rnd(seed);
  const pick = <T,>(list: T[]) => list[Math.floor(random() * list.length)];
  await withClinic({ clinicId, userId: managerId }, async (tx) => {
    const scope = await clubScope(tx, clinicId);
    const { club, today } = scope;
    // The demo makes several visits a day per member (moved into the past afterwards).
    const rules = { ...scope.rules, "checkin.oncePerDay": false };
    const plansList = await listPlans(tx);
    const actor = { type: "staff" as const, id: managerId };
    const memberIds: string[] = [];
    for (let n = 0; n < 14; n++) {
      const sex = n % 2 === 0 ? "male" : "female";
      const member = await createMember(
        tx,
        club,
        {
          fullName: `${FIRST[(n + seed) % FIRST.length]} ${pick(LAST)}`,
          mobile: `9198${String(seed).slice(-3)}${String(10000 + n * 137).slice(-5)}`,
          sex,
          age: 22 + Math.floor(random() * 30),
          weightKg: Math.round((sex === "male" ? 70 : 58) + random() * 25),
          heightCm: sex === "male" ? 165 + Math.round(random() * 18) : 152 + Math.round(random() * 15),
          source: n % 3 === 0 ? "reception" : "qr",
          approvedBy: managerId,
          createdBy: managerId,
        },
        rules,
        today,
      );
      memberIds.push(member.id);
      if (n < 10) {
        const plan = plansList[n % 4 === 0 ? 1 : 2] ?? plansList[0];
        await sellPackage(tx, { club, memberId: member.id, planId: plan.id, discount: "0", payment: { amount: plan.price, method: n % 2 ? "upi" : "cash", reference: n % 2 ? `UPI${seed}${n}` : undefined }, actor, rules, today, canDiscountAbove: true });
      }
    }
    // Visits: closed ones are moved into the past afterwards (backdate()).
    for (let day = 1; day <= 12; day++) {
      for (const id of memberIds.slice(0, 10)) {
        if (random() < 0.45) continue;
        try {
          // Refused (in code, before any write) once a package is used up.
          await checkIn(tx, { memberId: id, source: "member", actor, today, rules, timeZone: club.timezone });
        } catch {
          continue;
        }
        await checkOut(tx, { memberId: id, source: "member", actor });
        await tx.execute(dsql`insert into app.seed_backdate (visit_id, days) select id, ${day} from app.visit_sessions where member_id = ${id} and status = 'closed' and id not in (select visit_id from app.seed_backdate) order by created_at desc limit 1`);
      }
    }
    // Three members inside right now, one unbilled walk-in.
    for (const id of memberIds.slice(0, 6)) {
      try {
        await checkIn(tx, { memberId: id, source: "member", actor, today, rules, timeZone: club.timezone });
      } catch {
        // package used up
      }
    }
    await checkIn(tx, { memberId: memberIds[12], source: "reception", actor, today, rules, timeZone: club.timezone });

    // Assessments: a baseline and follow-ups for three members.
    for (const [k, id] of memberIds.slice(0, 3).entries()) {
      const sex = k % 2 === 0 ? "male" : "female";
      const base = sex === "male" ? 84 : 68;
      for (const [j, daysAgo] of [42, 21, 0].entries()) {
        await recordAssessment(tx, {
          clinicId,
          memberId: id,
          assessedOn: addDaysToDateString(today, -daysAgo),
          sex,
          measurements: {
            heightCm: sex === "male" ? 175 : 160,
            weightKg: base - j * 1.6,
            bodyFatPct: (sex === "male" ? 27 : 34) - j * 1.2,
            visceralFat: 11 - j,
            muscleMassKg: (sex === "male" ? 56 : 41) + j * 0.4,
            skeletalMusclePct: (sex === "male" ? 31 : 24) + j * 0.5,
            bodyWaterPct: (sex === "male" ? 52 : 47) + j * 0.6,
            metabolicAge: 41 - j * 2,
          },
          deviceModel: "Omron HBF-375",
          goals: "Lose 6 kg in 3 months",
          observations: j === 0 ? "Starting point recorded." : "Good progress, keep it up.",
          recommendations: "Two shakes a day, 2.5 L water, 30 minutes of walking.",
          consentNow: true,
          actorId: coachId,
          rules,
          today,
        });
      }
    }

    // Two people waiting at reception.
    const notice = await currentNotice(tx, clinicId, rules);
    for (const [k, name] of ["Neha Kapoor", "Imran Khan"].entries()) {
      await submitRegistration(tx, club, { fullName: name, mobile: `9177${String(seed).slice(-3)}0000${k}`, sex: k ? "male" : "female", age: 29 + k * 6, weightKg: 64 + k * 15, heightCm: 160 + k * 12, consent: true, noticeVersion: notice.version }, { ...rules, "registration.approval": "reception" }, today);
    }
  });
}

/** Moves seeded visits, packages and payments into the past (owner connection, triggers off for this session only). */
async function backdate(owner: ReturnType<typeof ownerConnection>) {
  await owner.begin(async (sql) => {
    await sql`set local session_replication_role = replica`;
    await sql`
      with s as (
        select b.visit_id,
               ((current_date - b.days)::timestamp + interval '6 hours' + random() * interval '13 hours') at time zone ${TZ} as at_in,
               (30 + random() * 45)::int as mins
        from app.seed_backdate b
      )
      update app.visit_sessions v set check_in_at = s.at_in, check_out_at = s.at_in + make_interval(mins => s.mins), duration_minutes = s.mins, created_at = s.at_in
      from s where s.visit_id = v.id`;
    await sql`update app.subscriptions set starts_on = starts_on - 14, ends_on = ends_on - 14, activated_at = activated_at - interval '14 days', created_at = created_at - interval '14 days'`;
    await sql`update app.invoices set issued_at = issued_at - interval '14 days', created_at = created_at - interval '14 days' where kind = 'package'`;
    await sql`update app.payments p set received_at = p.received_at - interval '14 days' from app.invoices i where i.id = p.invoice_id and i.kind = 'package'`;
    await sql`update app.members set created_at = created_at - make_interval(days => 15 + (random() * 30)::int)`;
    await sql`drop table app.seed_backdate`;
  });
}

async function prepare() {
  const owner = ownerConnection();
  try {
    await owner`create table if not exists app.seed_backdate (visit_id uuid primary key, days int not null)`;
    await owner`grant select, insert on app.seed_backdate to medflow_app`;
  } finally {
    await owner.end();
  }
}

prepare()
  .then(main)
  .catch((error) => {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : "";
    console.error("✗ Demo seed failed:", error instanceof Error ? error.message.split(String.fromCharCode(10) + "params")[0] : error, cause);
    process.exit(1);
  });
