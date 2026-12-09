import Link from "next/link";
import { notFound } from "next/navigation";
import { Apple, Search } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { requireClinic } from "@/lib/auth/clinic-session";
import { and, desc, eq } from "drizzle-orm";
import { memberConsents } from "@/lib/db/schema";
import { ageToday } from "@/features/members/member-rules";
import { getMember, listMembers } from "@/features/members/members.service";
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
      .select({ granted: memberConsents.granted })
      .from(memberConsents)
      .where(and(eq(memberConsents.memberId, memberId), eq(memberConsents.purpose, "assessment")))
      .orderBy(desc(memberConsents.createdAt))
      .limit(1);
    return { club, rules, today, member, consented: Boolean(consent?.granted) };
  });
  if (!data) notFound();
  const { member, rules } = data;
  const age = ageToday({ age: member.age, ageRecordedOn: member.ageRecordedOn, dateOfBirth: member.dateOfBirth }, data.today);
  const devices = rules["nutrition.devices"].split(",").map((d) => d.trim()).filter(Boolean);

  return (
    <PageShell width="default">
      <PageHeader icon={Apple} eyebrow={<span className="font-mono">{member.memberCode}</span>} title={`Assessment for ${member.fullName}`} description="Height and weight are required. Add whatever the body-composition device shows." />
      <Panel>
        {age === null ? (
          <p className="text-sm text-amber-700">Add the member&apos;s age or date of birth on their profile first: the reference ranges depend on it.</p>
        ) : (
          <AssessmentForm
            memberId={member.id}
            today={data.today}
            defaultSex={member.sex}
            age={age}
            defaultHeight={member.heightCm}
            needsConsent={!data.consented}
            consentText="I agree to have my body measurements taken and recorded by the club, to receive a report of them, and to have them compared with my later assessments. I can ask the club to stop at any time."
            devices={devices}
            bmrMinAge={rules["nutrition.bmrMinAge"]}
          />
        )}
      </Panel>
    </PageShell>
  );
}

/** No member chosen yet: find one first. */
async function ChooseMember({ ctx, q }: { ctx: Awaited<ReturnType<typeof requireClinic>>; q: string }) {
  const found = q ? await withClub(ctx, (tx) => listMembers(tx, { q, limit: 20 })) : null;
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
            {found.rows.length === 0 && <li className="px-4 py-6 text-center text-sm text-zinc-500">No members match.</li>}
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
