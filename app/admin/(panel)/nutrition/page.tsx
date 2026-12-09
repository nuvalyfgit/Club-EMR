import { redirect } from "next/navigation";
import { Scale } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { activeRanges } from "@/features/nutrition/nutrition.service";
import { MEASUREMENTS, type ReferenceRange } from "@/features/nutrition/nutrition-rules";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { RangeDialog, RetireRangeButton } from "./RangeForms";

export const metadata = { title: "Nutrition ranges" };

const SEX_LABEL: Record<string, string> = { any: "Everyone", male: "Men", female: "Women" };
const band = (r: Pick<ReferenceRange, "measurement" | "sex" | "ageMin" | "ageMax">) => `${r.measurement}|${r.sex}|${r.ageMin}|${r.ageMax}`;
const bounds = (r: ReferenceRange) => `${r.low ?? ""}|${r.high ?? ""}|${r.veryHigh ?? ""}`;

export default async function AdminNutritionRangesPage({ searchParams }: { searchParams: Promise<{ clubs?: string }> }) {
  const ctx = await requireAdmin({ module: "nutrition" });
  if (ctx.mustChangePassword) redirect("/admin/account");
  const clubs = await selectedClubs(ctx, (await searchParams).clubs);
  const pages = await forEachClub(ctx, clubs, (tx) => activeRanges(tx));
  const clubIds = pages.map((p) => p.club.id);
  const target = pages.length === 1 ? pages[0].scope.club.displayName : `${pages.length} clubs`;

  // One row per band; flag bands that differ or are missing between clubs.
  const rows = new Map<string, { range: ReferenceRange; variants: Set<string>; present: number }>();
  for (const p of pages) for (const r of p.data) {
    const hit = rows.get(band(r)) ?? { range: r, variants: new Set<string>(), present: 0 };
    hit.variants.add(bounds(r));
    hit.present++;
    rows.set(band(r), hit);
  }
  const list = [...rows.values()].sort((a, b) => a.range.measurement.localeCompare(b.range.measurement) || a.range.sex.localeCompare(b.range.sex) || a.range.ageMin - b.range.ageMin);
  const label = (m: string) => MEASUREMENTS[m as keyof typeof MEASUREMENTS]?.label ?? m;

  return (
    <PageShell>
      <PageHeader
        icon={Scale}
        eyebrow={ctx.orgName}
        title="Nutrition ranges"
        description={`The boundaries that mark each measurement Low, Normal or High on reports. Editing ${target}.`}
        actions={pages.length > 0 ? <RangeDialog clubIds={clubIds} target={target} /> : undefined}
      />
      <Panel flush description="Defaults come from WHO (BMI), Gallagher et al. (body fat), IDF (waist) and common analyser manuals. Confirm them with your nutrition lead.">
        <DataTable
          rows={list}
          rowKey={(r) => band(r.range)}
          empty={<EmptyState icon={Scale} title="No ranges" description="Add ranges so reports can mark values." />}
          columns={[
            { key: "m", header: "Measurement", cell: (r) => <span className="font-medium text-zinc-900 dark:text-zinc-100">{label(r.range.measurement)}<span className="block text-xs font-normal text-zinc-500">{r.range.unit}</span></span> },
            { key: "who", header: "For", cell: (r) => `${SEX_LABEL[r.range.sex] ?? r.range.sex}, ${r.range.ageMin}–${r.range.ageMax}` },
            { key: "low", header: "Low below", align: "right", cell: (r) => r.range.low ?? "—" },
            { key: "high", header: "High from", align: "right", cell: (r) => r.range.high ?? "—" },
            { key: "vh", header: "Very high", align: "right", hideOnMobile: true, cell: (r) => r.range.veryHigh ?? "—" },
            {
              key: "flags",
              header: "",
              hideOnMobile: true,
              cell: (r) => (
                <span className="flex gap-1">
                  {r.variants.size > 1 && <StatusBadge tone="warning">Differs between clubs</StatusBadge>}
                  {r.present < pages.length && <StatusBadge tone="warning">Missing in {pages.length - r.present}</StatusBadge>}
                </span>
              ),
            },
            {
              key: "a",
              header: "",
              align: "right",
              cell: (r) => {
                const values = { measurement: r.range.measurement, sex: r.range.sex, ageMin: r.range.ageMin, ageMax: r.range.ageMax, low: r.range.low, high: r.range.high, veryHigh: r.range.veryHigh };
                return (
                  <span className="flex justify-end gap-1.5">
                    <RangeDialog clubIds={clubIds} values={values} target={target} />
                    <RetireRangeButton clubIds={clubIds} values={values} target={target} />
                  </span>
                );
              },
            },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
