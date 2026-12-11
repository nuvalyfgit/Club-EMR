import { redirect } from "next/navigation";
import { Ticket } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/format";
import { hasAdminPermission } from "@/lib/access/admin-permissions";
import { packagePriceHistory } from "@/features/admin/admin-finance.service";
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
  const selected = new Set(clubs.map((c) => c.id));
  const canEdit = hasAdminPermission(ctx, "packages");
  // AD-1: every club the admin may see is read, so a package always lists every club that sells it.
  const everywhere = await forEachClub(ctx, ctx.clubs, async (tx, scope) => ({
    packages: await clubPackages(tx),
    history: selected.has(scope.club.id) ? await packagePriceHistory(tx) : [],
  }));
  const rows = everywhere.filter((r) => selected.has(r.club.id)).map((r) => ({ ...r, data: r.data.packages }));
  const currency = rows[0]?.scope.club.currency ?? "INR";
  const currencyOf = new Map(everywhere.map((r) => [r.club.id, r.scope.club.currency]));
  const clubName = new Map(everywhere.map((r) => [r.club.id, r.scope.club.displayName]));
  // AD-2: "incl. GST" or "+ GST" next to a price, by each club's tax rules.
  const gstNote = new Map(everywhere.map((r) => [r.club.id, r.scope.rules["billing.taxEnabled"] ? (r.scope.rules["billing.taxInclusive"] ? "incl. GST" : "+ GST") : ""]));
  const offeredAt = new Map<string, string[]>();
  for (const r of everywhere) for (const p of r.data.packages) if (p.templateKey) offeredAt.set(p.templateKey, [...(offeredAt.get(p.templateKey) ?? []), r.club.id]);
  const history = new Map<string, { club: string; at: string; price: string; previousPrice: string | null; by: string | null }[]>();
  for (const r of everywhere)
    for (const h of r.data.history) {
      const list = history.get(h.templateKey!) ?? [];
      list.push({ club: r.scope.club.displayName, at: formatDate(h.at, r.scope.club.timezone), price: formatMoney(h.price, r.scope.club.currency), previousPrice: h.previousPrice ? formatMoney(h.previousPrice, r.scope.club.currency) : null, by: h.by });
      history.set(h.templateKey!, list);
    }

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
    // The selected clubs, plus every other club that already sells this package.
    clubs: everywhere
      .filter(({ club }) => selected.has(club.id) || (t?.base.templateKey && offeredAt.get(t.base.templateKey)?.includes(club.id)))
      .map(({ club, data }) => {
        const p = t?.base.templateKey ? data.packages.find((x) => x.templateKey === t.base.templateKey) : undefined;
        return { clubId: club.id, clubName: clubName.get(club.id) ?? club.name, offered: t ? Boolean(p) : true, price: p?.price ?? "", isActive: p?.isActive ?? true, currency: currencyOf.get(club.id) ?? currency, gst: gstNote.get(club.id) ?? "", selected: selected.has(club.id) };
      }),
    history: t?.base.templateKey ? (history.get(t.base.templateKey) ?? []).slice(0, 20) : [],
  });

  return (
    <PageShell>
      <PageHeader
        icon={Ticket}
        eyebrow={ctx.orgName}
        title="Packages"
        description="One package, offered at the clubs you choose, each with its own price."
        actions={rows.length > 0 && canEdit ? <PackageDialog initial={valuesFor()} currency={currency} /> : undefined}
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
                        {formatMoney(p.price, currencyOf.get(club.id) ?? currency)}
                        {gstNote.get(club.id) ? ` ${gstNote.get(club.id)}` : ""}
                        {!p.isActive && " (off)"}
                      </StatusBadge>
                    );
                  })}
                  {t.base.templateKey && (offeredAt.get(t.base.templateKey) ?? []).some((id) => !selected.has(id)) && (
                    <span className="w-full text-xs text-zinc-500">
                      Also sold at {(offeredAt.get(t.base.templateKey) ?? []).filter((id) => !selected.has(id)).map((id) => clubName.get(id)).join(", ")}
                    </span>
                  )}
                </span>
              ),
            },
            { key: "edit", header: "", align: "right", cell: (t) => (!t.base.templateKey ? <span className="text-xs text-zinc-400" title="Made at the club: edit it in the club's own settings.">Club only</span> : canEdit ? <PackageDialog initial={valuesFor(t)} currency={currency} /> : null) },
          ]}
        />
      </Panel>
    </PageShell>
  );
}
