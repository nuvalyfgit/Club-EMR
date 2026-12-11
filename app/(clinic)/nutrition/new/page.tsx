import Link from "next/link";
import { notFound } from "next/navigation";
import { Apple, Search } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { requireClinic } from "@/lib/auth/clinic-session";
import { and, desc, eq, sql } from "drizzle-orm";
import { memberConsents, subscriptions } from "@/lib/db/schema";
import { ageToday } from "@/features/members/member-rules";
import { getMember, listMembers } from "@/features/members/members.service";
import { assessmentNotice } from "@/features/members/registration.service";
import { withClub } from "@/features/club/page-data";
import { AssessmentForm } from "../AssessmentForm";

export const metadata = { title: "New assessment" };

export default async function NewAssessmentPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireClinic({ permission: "nutrition:write", module: "nutrition" });
  const { member: memberId, q } = await searchParams;
  if (!memberId) return <ChooseMember ctx={ctx} q={q?.trim().slice(0, 100) ?? ""} />;
  if (!/^[0-9a-f-]{36}$/i.test(memberId)) notFound();

  const data = await withClub(ctx, async (tx, { club, rules, today }) => {
    const member = await getMember(tx, memberId);
    if (!member) return null;
    const [consent] = await tx
      .select({ granted: memberConsents.granted, noticeVersion: memberConsents.noticeVersion })
      .from(memberConsents)
      .where(and(eq(memberConsents.memberId, memberId), eq(memberConsents.purpose, "assessment")))
      .orderBy(desc(memberConsents.createdAt))
      .limit(1);
    const notice = await assessmentNotice(tx, club.id, rules);
    // Included assessments of the packages running now (UI-14: "1 of 2 used").
    const [credits] = await tx
      .select({ allocated: sql<number>`coalesce(sum(${subscriptions.assessmentsAllocated}), 0)::int`, used: sql<number>`coalesce(sum(${subscriptions.assessmentsUsed}), 0)::int` })
      .from(subscriptions)
      .where(and(eq(subscriptions.memberId, memberId), eq(subscriptions.status, "active")));
    return { club, rules, today, member, notice, consented: Boolean(consent?.granted) && consent!.noticeVersion >= notice.version, credits: { allocated: Number(credits?.allocated ?? 0), used: Number(credits?.used ?? 0) } };
  });
  if (!data) notFound();
  const { member, rules } = data;
  const age = ageToday({ age: member.age, ageRecordedOn: member.ageRecordedOn, dateOfBirth: member.dateOfBirth }, data.today);
  const devices = rules["nutrition.devices"].split(",").map((d) => d.trim()).filter(Boolean);

  return (
    <PageShell width="default">
      <PageHeader icon={Apple} eyebrow={<span className="font-mono">{member.memberCode}</span>} title={`Assessment for ${member.fullName}`} description="Height and weight are required. Add whatever the body-composition device shows." />
      {member.status !== "active" && (
        <p role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
          This member is not active. Check with reception before assessing.
        </p>
      )}
      {rules["packages.assessmentUsesCredit"] && (
        <p className={data.credits.allocated > 0 && data.credits.used >= data.credits.allocated ? "text-sm font-medium text-amber-700 dark:text-amber-400" : "text-sm text-zinc-600 dark:text-zinc-400"}>
          {data.credits.allocated > 0
            ? `Included assessments: ${data.credits.used} of ${data.credits.allocated} used${data.credits.used >= data.credits.allocated ? (rules["nutrition.creditRequired"] ? ". None left: sell a package that includes assessments first." : ". None left: this one is not covered by the package.") : "."}`
            : rules["nutrition.creditRequired"]
              ? "The running package includes no assessments: sell one that does first."
              : "The running package includes no assessments."}
        </p>
      )}
      <Panel>
        <AssessmentForm
          memberId={member.id}
          today={data.today}
          defaultSex={member.sex}
          age={age}
          defaultHeight={member.heightCm}
          needsConsent={!data.consented}
          consentText={data.notice.text}
          devices={devices}
          bmrMinAge={rules["nutrition.bmrMinAge"]}
        />
      </Panel>
    </PageShell>
  );
}

/** No member chosen yet: find one first. */
async function ChooseMember({ ctx, q }: { ctx: Awaited<ReturnType<typeof requireClinic>>; q: string }) {
  const found = q ? await withClub(ctx, (tx) => listMembers(tx, { q, status: "active", limit: 20 })) : null;
  return (
    <PageShell width="default">
      <PageHeader icon={Apple} title="New assessment" description="Find the member first." />
      <Panel>
        <form role="search" className="flex items-center gap-2">
          <label className="sr-only" htmlFor="assess-q">Find a member</label>
          <input id="assess-q" name="q" defaultValue={q} autoFocus placeholder="Name, mobile or member ID" className={cn(inputClass, "h-11 flex-1")} />
          <button type="submit" className={buttonClass("primary", "md")}>
            <Search className="h-4 w-4" /> Find
          </button>
        </form>
        {found && (
          <ul className="mt-5 divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
            {found.rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-zinc-500">No active members match.</li>}
            {found.rows.map((m) => (
              <li key={m.id}>
                <Link href={`/nutrition/new?member=${m.id}`} className="flex items-center justify-between px-4 py-3 text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800/40">
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{m.fullName}</span>
                  <span className="font-mono text-xs text-zinc-500">{m.memberCode}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageShell>
  );
}
