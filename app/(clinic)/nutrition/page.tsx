import Link from "next/link";
import { Apple, CalendarClock } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";
import { formatDate } from "@/lib/format";
import { addDaysToDateString } from "@/lib/time";
import { dueAssessments, recentAssessments } from "@/features/nutrition/nutrition.service";
import { withClub } from "@/features/club/page-data";

export const metadata = { title: "Nutrition" };

export default async function NutritionPage() {
  const ctx = await requireClinic({ permission: "nutrition:read", module: "nutrition" });
  const data = await withClub(ctx, async (tx, { club, today }) => ({
    club,
    today,
    due: await dueAssessments(tx, addDaysToDateString(today, 7), 50),
    recent: await recentAssessments(tx, 30),
  }));
  const tz = data.club.timezone;

  return (
    <PageShell>
      <PageHeader icon={Apple} eyebrow={data.club.displayName} title="Nutrition" description="Body-composition assessments and reports. Start a new assessment from the member's profile." />

      <div className="grid gap-8 lg:grid-cols-2">
        <Panel flush title="Due soon" description="Next assessment due within a week, or overdue.">
          <DataTable
            rows={data.due}
            rowKey={(m) => m.id}
            empty={<EmptyState icon={CalendarClock} title="Nobody is due" />}
            columns={[
              {
                key: "m",
                header: "Member",
                cell: (m) => (
                  <Link href={`/members/${m.id}`} className="hover:underline">
                    {m.fullName}
                    <span className="block font-mono text-xs text-zinc-500">{m.memberCode}</span>
                  </Link>
                ),
              },
              {
                key: "d",
                header: "Due",
                align: "right",
                cell: (m) => (m.nextAssessmentOn && m.nextAssessmentOn < data.today ? <StatusBadge tone="warning">Overdue {formatDate(m.nextAssessmentOn, tz)}</StatusBadge> : formatDate(m.nextAssessmentOn, tz)),
              },
              {
                key: "a",
                header: "",
                align: "right",
                cell: (m) => (
                  <Link href={`/nutrition/new?member=${m.id}`} className="text-sm font-medium text-(--accent-text) hover:underline">
                    Assess
                  </Link>
                ),
              },
            ]}
          />
        </Panel>

        <Panel flush title="Recent assessments">
          <DataTable
            rows={data.recent}
            rowKey={(a) => a.id}
            empty={<EmptyState icon={Apple} title="No assessments yet" />}
            columns={[
              {
                key: "m",
                header: "Member",
                cell: (a) => (
                  <Link href={`/nutrition/${a.id}`} className="hover:underline">
                    {a.memberName}
                    <span className="block text-xs text-zinc-500">{formatDate(a.assessedOn, tz)}</span>
                  </Link>
                ),
              },
              { key: "v", header: "Weight · BMI", align: "right", cell: (a) => `${Number(a.weightKg)} kg · ${Number(a.bmi)}` },
            ]}
          />
        </Panel>
      </div>
    </PageShell>
  );
}
