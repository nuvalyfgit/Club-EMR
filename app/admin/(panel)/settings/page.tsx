import { redirect } from "next/navigation";
import { SlidersHorizontal } from "lucide-react";
import { EmptyState, PageHeader, PageShell } from "@/components/app/page";
import { TabNav } from "@/components/app/tabs";
import { requireAdmin } from "@/lib/auth/admin-session";
import { RULE_DEFAULTS, RULE_KEYS, resolveRules } from "@/lib/club-rules/registry";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub, inOrg } from "@/features/admin/page-data";
import { clubRuleOverrides, orgRuleDefaults } from "@/features/admin/org-admin.service";
import { SettingsEditor, type RuleState } from "./SettingsEditor";

export const metadata = { title: "Settings" };

export default async function AdminSettingsPage({ searchParams }: { searchParams: Promise<{ scope?: string; clubs?: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const sp = await searchParams;
  const mode = sp.scope === "org" ? "org" : "clubs";
  const clubs = await selectedClubs(ctx, sp.clubs);

  const org = await inOrg(ctx, (tx) => orgRuleDefaults(tx));
  const orgEffective = resolveRules(org, {});
  let rules: RuleState[];
  let clubList: { id: string; name: string }[] = [];

  if (mode === "org") {
    rules = RULE_KEYS.map((key) => ({ key, values: [orgEffective[key]], own: [key in org], fallback: [RULE_DEFAULTS[key]] }));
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

  const qs = sp.clubs ? `&clubs=${encodeURIComponent(sp.clubs)}` : "";
  return (
    <PageShell>
      <PageHeader
        icon={SlidersHorizontal}
        eyebrow={ctx.orgName}
        title="Settings"
        description={
          mode === "org"
            ? "Defaults for every club. A club's own setting wins over the default."
            : clubList.length > 1
              ? `Editing ${clubList.length} clubs together. Values that differ show as Mixed; only what you change is changed.`
              : "Rules for this club. Change the club selection at the top to edit several clubs at once."
        }
      />
      <TabNav
        label="Settings scope"
        active={mode}
        tabs={[
          { key: "clubs", label: clubs.length === 1 ? clubs[0].name : `Selected clubs (${clubs.length})`, href: `/admin/settings?scope=clubs${qs}` },
          { key: "org", label: "Organisation defaults", href: "/admin/settings?scope=org" },
        ]}
      />
      {mode === "clubs" && clubList.length === 0 ? (
        <EmptyState icon={SlidersHorizontal} title="No clubs selected" description="Choose clubs with the picker at the top." />
      ) : (
        <SettingsEditor key={`${mode}:${clubList.map((c) => c.id).join(",")}`} mode={mode} clubs={clubList} rules={rules} canEdit={mode === "clubs" || ctx.isOwner} />
      )}
      {mode === "org" && !ctx.isOwner && <p className="text-sm text-zinc-500">Only the organisation&apos;s owner can change the defaults.</p>}
    </PageShell>
  );
}
