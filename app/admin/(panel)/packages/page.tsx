import { redirect } from "next/navigation";
import { Ticket } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatMoney } from "@/lib/money";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { clubPackages, type PackageRow } from "@/features/admin/org-admin.service";
import { PackageDialog, type PackageValues } from "./PackageForm";

export const metadata = { title: "Packages" };

type Template = { key: string; base: PackageRow; perClub: Map<string, PackageRow> };

export default async function AdminPackagesPage({ searchParams }: { searchParams: Promise<{ clubs?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const clubs = await selectedClubs(ctx, (await searchParams).clubs);
  const rows = await forEachClub(ctx, clubs, (tx) => clubPackages(tx));
  const currency = rows[0]?.scope.club.currency ?? "INR";
  const clubName = new Map(rows.map((r) => [r.club.id, r.scope.club.displayName]));

  const templates = new Map<string, Template>();
  for (const { club, data } of rows) {
    for (const p of data) {
      const key = p.templateKey ?? p.id;
      const t = templates.get(key) ?? { key, base: p, perClub: new Map() };
      t.perClub.set(club.id, p);
      templates.set(key, t);
    }
  }
  const list = [...templates.values()].sort((a, b) => a.base.sortOrder - b.base.sortOrder || a.base.name.localeCompare(b.base.name));

  const valuesFor = (t?: Template): PackageValues => ({
    templateKey: t?.base.templateKey ?? undefined,
    name: t?.base.name ?? "",
    description: t?.base.description ?? "",
    paidVisits: t?.base.paidVisits ?? 1,
    freeVisits: t?.base.freeVisits ?? 0,
    validityDays: t?.base.validityDays ?? 30,
    assessmentsIncluded: t?.base.assessmentsIncluded ?? 0,
    sortOrder: t?.base.sortOrder ?? list.length + 1,
    clubs: rows.map(({ club }) => {
      const p = t?.perClub.get(club.id);
      return { clubId: club.id, clubName: clubName.get(club.id) ?? club.name, offered: t ? Boolean(p) : true, price: p?.price ?? "", isActive: p?.isActive ?? true };
    }),
  });

  return (
    <PageShell>
      <PageHeader
        icon={Ticket}
        eyebrow={ctx.orgName}
        title="Packages"
        description="One package, offered at the clubs you choose, each with its own price."
        actions={rows.length > 0 ? <PackageDialog initial={valuesFor()} currency={currency} /> : undefined}
      />
      <Panel flush>
        <DataTable
          rows={list}
          rowKey={(t) => t.key}
          empty={<EmptyState icon={Ticket} title="No packages" description="Add the packages reception sells." />}
          columns={[
            {
              key: "name",
              header: "Package",
              cell: (t) => (
                <span>
                  <span className="font-medium text-zinc-900 dark:text-zinc-100">{t.base.name}</span>
                  <span className="block text-xs text-zinc-500">
                    {t.base.paidVisits} paid{t.base.freeVisits ? ` + ${t.base.freeVisits} free` : ""} · {t.base.validityDays} days{t.base.assessmentsIncluded ? ` · ${t.base.assessmentsIncluded} assessment${t.base.assessmentsIncluded === 1 ? "" : "s"}` : ""}
                  </span>
                </span>
              ),
            },
            {
              key: "clubs",
              header: "Price by club",
              cell: (t) => (
                <span className="flex flex-wrap gap-1.5">
                  {rows.map(({ club }) => {
                    const p = t.perClub.get(club.id);
                    if (!p) return null;
                    return (
                      <StatusBadge key={club.id} tone={p.isActive ? "accent" : "neutral"}>
                        {clubs.length > 1 ? `${clubName.get(club.id)}: ` : ""}
                        {formatMoney(p.price, currency)}
                        {!p.isActive && " (off)"}
                      </StatusBadge>
                    );
                  })}
                </span>
              ),
            },
            { key: "edit", header: "", align: "right", cell: (t) => (t.base.templateKey ? <PackageDialog initial={valuesFor(t)} currency={currency} /> : <span className="text-xs text-zinc-400">Club only</span>) },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
