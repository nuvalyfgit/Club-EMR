import { redirect } from "next/navigation";
import { History, SlidersHorizontal } from "lucide-react";
import { DataTable } from "@/components/app/data-table";
import { EmptyState, PageHeader, PageShell, Panel } from "@/components/app/page";
import { TabNav } from "@/components/app/tabs";
import { requireAdmin } from "@/lib/auth/admin-session";
import { formatDateTime } from "@/lib/format";
import { RULE_DEFAULTS, RULE_KEYS, isRuleKey, resolveRules, type RuleKey } from "@/lib/club-rules/registry";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub, inOrg } from "@/features/admin/page-data";
import { clubRuleOverrides, orgRuleDefaults } from "@/features/admin/org-admin.service";
import { clubSettingsHistory, orgSettingsHistory } from "@/features/admin/admin-audit.service";
import { changesFromDetails, describeStored } from "@/features/admin/rule-history";
import { OWNER_ONLY_RULES, hasAdminPermission } from "@/lib/access/admin-permissions";
import { SettingsEditor, type RuleState } from "./SettingsEditor";
import { PurgeRequestsButton } from "./PurgeRequestsButton";

export const metadata = { title: "Settings" };

type Scope = "org" | "clubs" | "history";

export default async function AdminSettingsPage({ searchParams }: { searchParams: Promise<{ scope?: string; clubs?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const sp = await searchParams;
  const qs = sp.clubs ? `&clubs=${encodeURIComponent(sp.clubs)}` : "";
  // BP-15: owners land on the organisation defaults, everyone else on their clubs.
  if (sp.scope !== "org" && sp.scope !== "clubs" && sp.scope !== "history") redirect(`/admin/settings?scope=${ctx.isOwner ? "org" : "clubs"}${qs}`);
  const mode = sp.scope as Scope;
  const clubs = await selectedClubs(ctx, sp.clubs);
  const canEditClubs = hasAdminPermission(ctx, "settings");

  const tabs = (
    <TabNav
      label="Settings scope"
      active={mode}
      tabs={[
        { key: "org", label: "Organisation defaults", href: "/admin/settings?scope=org" },
        { key: "clubs", label: clubs.length === 1 ? clubs[0].name : `Selected clubs (${clubs.length})`, href: `/admin/settings?scope=clubs${qs}` },
        { key: "history", label: "History", href: `/admin/settings?scope=history${qs}` },
      ]}
    />
  );

  if (mode === "history") {
    const [org, perClub] = await Promise.all([
      inOrg(ctx, (tx) => orgSettingsHistory(tx, 50)),
      forEachClub(ctx, clubs, (tx, scope) => clubSettingsHistory(tx, scope.club.displayName, 50)),
    ]);
    const rows = [...org, ...perClub.flatMap((p) => p.data)].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 100);
    return (
      <PageShell>
        <PageHeader icon={History} eyebrow={ctx.orgName} title="Settings" description="Every change to the organisation defaults and to the selected clubs' settings: who, when, and the value before and after." />
        {tabs}
        <Panel flush>
          <DataTable
            rows={rows}
            rowKey={(r) => r.id}
            empty={<EmptyState icon={History} title="No changes yet" description="Saved settings changes show here." />}
            columns={[
              { key: "when", header: "When", cell: (r) => <span className="whitespace-nowrap text-sm">{formatDateTime(r.at, ctx.orgTimezone)}</span> },
              { key: "where", header: "Applies to", cell: (r) => r.club ?? <span className="font-medium">Organisation defaults</span> },
              { key: "who", header: "Who", hideOnMobile: true, cell: (r) => r.who ?? <span className="text-zinc-400">—</span> },
              {
                key: "what",
                header: "Change",
                cell: (r) => {
                  const changes = changesFromDetails(r.details);
                  if (!changes) {
                    const d = (r.details ?? {}) as { changed?: string[]; reset?: string[] };
                    const names = [...(d.changed ?? []), ...(d.reset ?? []).map((l) => `${l} (reset)`)];
                    return <span className="text-sm text-zinc-600 dark:text-zinc-400">{names.join(", ") || "—"}</span>;
                  }
                  return (
                    <ul className="space-y-1 text-sm">
                      {changes.map((c) => {
                        const key = isRuleKey(c.key) ? (c.key as RuleKey) : null;
                        const fmt = (v: unknown) => (key ? describeStored(key, v, r.club ? "the organisation default" : "the NuvaLyf default") : String(v ?? "—"));
                        return (
                          <li key={c.key}>
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">{c.label}</span>
                            <span className="text-zinc-500">: {fmt(c.from)} → </span>
                            <span className="text-(--accent-text)">{fmt(c.to)}</span>
                          </li>
                        );
                      })}
                    </ul>
                  );
                },
              },
            ]}
          />
        </Panel>
      </PageShell>
    );
  }

  const org = await inOrg(ctx, (tx) => orgRuleDefaults(tx));
  const orgEffective = resolveRules(org, {});
  let rules: RuleState[];
  let clubList: { id: string; name: string }[] = [];

  if (mode === "org") {
    // How many clubs follow each default (no value of their own): what a change reaches.
    const all = await forEachClub(ctx, ctx.clubs, (tx) => clubRuleOverrides(tx));
    rules = RULE_KEYS.map((key) => ({
      key,
      values: [orgEffective[key]],
      own: [key in org],
      fallback: [RULE_DEFAULTS[key]],
      followers: all.filter((r) => !(key in r.data)).length,
    }));
  } else {
    const rows = await forEachClub(ctx, clubs, (tx) => clubRuleOverrides(tx));
    clubList = rows.map((r) => ({ id: r.club.id, name: r.scope.club.displayName }));
    const effective = rows.map((r) => resolveRules(org, r.data));
    rules = RULE_KEYS.map((key) => ({
      key,
      values: effective.map((e) => e[key]),
      own: rows.map((r) => key in r.data),
      fallback: rows.map(() => orgEffective[key]),
    }));
  }

  const canEdit = mode === "clubs" ? canEditClubs : ctx.isOwner;
  return (
    <PageShell>
      <PageHeader
        icon={SlidersHorizontal}
        eyebrow={ctx.orgName}
        title="Settings"
        description={
          mode === "org"
            ? `Defaults for every club (${ctx.clubs.length}). A club's own setting wins over the default.`
            : clubList.length > 1
              ? `Editing ${clubList.length} clubs together. Values that differ show as Mixed; only what you change is changed.`
              : "Rules for this club. Change the club selection at the top to edit several clubs at once."
        }
        actions={mode === "clubs" && canEditClubs && clubList.length > 0 ? <PurgeRequestsButton clubIds={clubList.map((c) => c.id)} /> : undefined}
      />
      {tabs}
      {mode === "clubs" && clubList.length === 0 ? (
        <EmptyState icon={SlidersHorizontal} title="No clubs selected" description="Choose clubs with the picker at the top." />
      ) : (
        <SettingsEditor
          key={`${mode}:${clubList.map((c) => c.id).join(",")}`}
          mode={mode}
          clubs={clubList}
          clubTotal={ctx.clubs.length}
          rules={rules}
          canEdit={canEdit}
          lockedKeys={ctx.isOwner ? [] : [...OWNER_ONLY_RULES]}
        />
      )}
      {mode === "org" && !ctx.isOwner && <p className="text-sm text-zinc-500">Only the organisation&apos;s owner can change the defaults.</p>}
      {mode === "clubs" && !canEditClubs && <p className="text-sm text-zinc-500">You can see the settings but not change them. Ask your organisation&apos;s owner for the Settings permission.</p>}
    </PageShell>
  );
}
