"use client";

// One editor for organisation defaults and for one or many clubs.
// With several clubs, a rule whose value differs between them shows "Mixed";
// only the rules you touch change, the same way in every club, after a review.
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { AlertCircle, AlertTriangle, Loader2, Lock, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { StatusBadge } from "@/components/app/status-badge";
import { cn } from "@/lib/utils";
import { formatRuleValue, RULE_SECTIONS, RULES, type RuleDef, type RuleKey, type RuleSection } from "@/lib/club-rules/registry";
import { saveClubRulesAction, saveOrgRulesAction } from "@/features/admin/org-admin.actions";
import { useUnsavedChangesWarning } from "@/components/admin/unsaved-changes";

export type RuleState = {
  key: RuleKey;
  /** Value in each club (clubs mode) or the single org value (org mode), in club order. */
  values: unknown[];
  /** Per club: the club has its own value. Org mode: the organisation sets it. */
  own: boolean[];
  /** What a reset falls back to, per club (org default, or the NuvaLyf default). */
  fallback: unknown[];
  /** Org mode: how many clubs have no value of their own, so follow this default. */
  followers?: number;
};

type Props = {
  mode: "org" | "clubs";
  clubs: { id: string; name: string }[];
  rules: RuleState[];
  canEdit: boolean;
  /** Every club in the organisation (org mode: what a default can reach). */
  clubTotal?: number;
  /** Rules this admin may see but not change (owner-only rules for other admins). */
  lockedKeys?: string[];
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function Control({ def, name, value, mixed, onChange, disabled }: { def: RuleDef; name: string; value: unknown; mixed: boolean; onChange: (v: unknown) => void; disabled: boolean }) {
  switch (def.type) {
    case "boolean":
      return (
        <div role="radiogroup" aria-label={def.label} className="inline-flex rounded-xl border border-zinc-200 p-0.5 dark:border-zinc-800">
          {[true, false].map((opt) => (
            <button
              key={String(opt)}
              type="button"
              role="radio"
              aria-checked={!mixed && value === opt}
              disabled={disabled}
              onClick={() => onChange(opt)}
              className={cn(
                "rounded-lg px-4 py-1.5 text-sm font-medium transition-colors",
                !mixed && value === opt ? "bg-(--accent-solid) text-white" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
              )}
            >
              {opt ? "On" : "Off"}
            </button>
          ))}
        </div>
      );
    case "number":
      return (
        <span className="flex items-center gap-2">
          <input
            type="number"
            aria-label={def.label}
            name={name}
            min={def.min}
            max={def.max}
            step={def.step ?? 1}
            disabled={disabled}
            value={mixed ? "" : String(value ?? "")}
            placeholder={mixed ? "Mixed" : undefined}
            onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
            className={cn(inputClass, "h-10 w-32")}
          />
          {def.unit && <span className="text-sm text-zinc-500">{def.unit}</span>}
        </span>
      );
    case "select":
      return (
        <select aria-label={def.label} name={name} disabled={disabled} value={mixed ? "" : String(value)} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, "h-10 max-w-sm pr-8")}>
          {mixed && <option value="">Mixed – choose one for all</option>}
          {def.options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    case "multiselect": {
      const list = mixed ? [] : Array.isArray(value) ? (value as string[]) : [];
      return (
        <div className="flex flex-wrap gap-2">
          {def.options.map((o) => (
            <label key={o.value} className="flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-1.5 text-sm dark:border-zinc-800">
              <input
                type="checkbox"
                disabled={disabled}
                checked={list.includes(o.value)}
                onChange={(e) => onChange(e.target.checked ? [...list, o.value] : list.filter((v) => v !== o.value))}
                className="h-4 w-4 accent-(--accent-solid)"
              />
              {o.label}
            </label>
          ))}
          {mixed && <span className="self-center text-xs text-zinc-500">Mixed – tick the options every club should have</span>}
        </div>
      );
    }
    case "text":
      return def.multiline ? (
        <textarea aria-label={def.label} name={name} rows={4} maxLength={def.maxLength} disabled={disabled} value={mixed ? "" : String(value ?? "")} placeholder={mixed ? "Mixed – type to set one text for all" : def.placeholder} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, "w-full py-2.5")} />
      ) : (
        <input aria-label={def.label} name={name} maxLength={def.maxLength} disabled={disabled} value={mixed ? "" : String(value ?? "")} placeholder={mixed ? "Mixed" : def.placeholder} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, "h-10 max-w-sm")} />
      );
  }
}

export function SettingsEditor({ mode, clubs, rules, canEdit, clubTotal = 0, lockedKeys = [] }: Props) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [section, setSection] = useState<RuleSection>("registration");
  const [advanced, setAdvanced] = useState(false);
  const [edits, setEdits] = useState<Partial<Record<RuleKey, unknown>>>({});
  const [resets, setResets] = useState<Set<RuleKey>>(new Set());
  const [reviewing, setReviewing] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [warnings, setWarnings] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);

  const byKey = useMemo(() => new Map(rules.map((r) => [r.key, r])), [rules]);
  const changeCount = Object.keys(edits).length + resets.size;
  const target = mode === "org" ? "the organisation defaults" : clubs.length === 1 ? clubs[0].name : `${clubs.length} clubs`;
  useUnsavedChangesWarning(changeCount > 0);
  const locked = useMemo(() => new Set(lockedKeys), [lockedKeys]);
  const changedKeys = [...Object.keys(edits), ...resets] as RuleKey[];
  // Org mode: the most clubs any one of these changes reaches.
  const reach = mode === "org" ? Math.max(0, ...changedKeys.map((k) => byKey.get(k)?.followers ?? 0)) : clubs.length;
  /** A change reaching several clubs needs an explicit tick (BP-15). */
  const needsConfirm = reach > 1;

  function edit(key: RuleKey, value: unknown) {
    const state = byKey.get(key)!;
    setResets((s) => { const n = new Set(s); n.delete(key); return n; });
    setEdits((e) => {
      const next = { ...e };
      // Back to what every club already has: no change.
      if (state.values.every((v) => same(v, value))) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function reset(key: RuleKey) {
    setEdits((e) => { const n = { ...e }; delete n[key]; return n; });
    setResets((s) => new Set(s).add(key));
  }

  function discard() {
    setEdits({});
    setResets(new Set());
    setError(null);
    setFieldErrors({});
  }

  async function apply() {
    setPending(true);
    setError(null);
    const payload = { set: edits as Record<string, unknown>, reset: [...resets] };
    const result = mode === "org" ? await saveOrgRulesAction(payload) : await saveClubRulesAction({ ...payload, clubIds: clubs.map((c) => c.id) });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      setFieldErrors(result.fieldErrors ?? {});
      return;
    }
    toast.success(`Saved for ${target}`);
    const data = result.data as { warnings?: string[] } | undefined;
    setWarnings(data?.warnings ?? []);
    setReviewing(false);
    discard();
    startTransition(() => router.refresh());
  }

  const visible = rules.filter((r) => (RULES[r.key] as RuleDef).section === section && (advanced || !(RULES[r.key] as RuleDef).advanced || edits[r.key] !== undefined));
  const sectionChanges = (s: RuleSection) => [...Object.keys(edits), ...resets].filter((k) => (RULES[k as RuleKey] as RuleDef).section === s).length;

  function summary(values: unknown[], key: RuleKey): string {
    const distinct: { value: unknown; n: number }[] = [];
    for (const v of values) {
      const hit = distinct.find((d) => same(d.value, v));
      if (hit) hit.n++;
      else distinct.push({ value: v, n: 1 });
    }
    if (distinct.length === 1) return formatRuleValue(key, distinct[0].value);
    return distinct.map((d) => `${formatRuleValue(key, d.value)} (${d.n})`).join(", ");
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
      <nav aria-label="Setting sections" className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible">
        {RULE_SECTIONS.map((s) => (
          <button
            key={s.key}
            type="button"
            onClick={() => setSection(s.key)}
            className={cn(
              "flex shrink-0 items-center justify-between gap-2 rounded-xl px-4 py-2.5 text-left text-sm font-medium transition-colors",
              section === s.key ? "bg-(--accent-soft) text-(--accent-text)" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800",
            )}
          >
            {s.label}
            {sectionChanges(s.key) > 0 && <span className="rounded-full bg-(--accent-solid) px-2 text-xs text-white">{sectionChanges(s.key)}</span>}
          </button>
        ))}
        <label className="mt-2 hidden items-center gap-2 px-4 text-xs text-zinc-500 lg:flex">
          <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} className="h-4 w-4 accent-(--accent-solid)" />
          Show advanced settings
        </label>
      </nav>

      <div className="space-y-4 pb-24">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm text-zinc-500">{RULE_SECTIONS.find((s) => s.key === section)?.description}</p>
          {warnings.length > 0 && (
            <div role="status" className="w-full rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
              <p className="flex items-center gap-2 font-medium">
                <AlertTriangle className="h-4 w-4" aria-hidden /> Saved. Worth a second look:
              </p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-6">
                {warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <button type="button" onClick={() => setWarnings([])} className="mt-2 text-xs font-medium underline">Dismiss</button>
            </div>
          )}
          <label className="flex items-center gap-2 text-xs text-zinc-500 lg:hidden">
            <input type="checkbox" checked={advanced} onChange={(e) => setAdvanced(e.target.checked)} className="h-4 w-4 accent-(--accent-solid)" />
            Advanced
          </label>
        </div>
        <div className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 bg-white/70 dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/50">
          {visible.map((r) => {
            const def = RULES[r.key] as RuleDef;
            const edited = edits[r.key] !== undefined;
            const isReset = resets.has(r.key);
            const mixed = !edited && !isReset && r.values.some((v) => !same(v, r.values[0]));
            const shown = edited ? edits[r.key] : isReset ? r.fallback[0] : r.values[0];
            const ownCount = r.own.filter(Boolean).length;
            const isLocked = locked.has(r.key);
            const resettable = !isLocked && !isReset && (ownCount > 0 || edited);
            return (
              <div key={r.key} className={cn("grid gap-3 px-5 py-4 sm:grid-cols-[1fr_auto] sm:items-start", (edited || isReset) && "bg-(--accent-soft)/40")}>
                <div className="min-w-0 space-y-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-900 dark:text-zinc-100">
                    {def.label}
                    {def.advanced && <StatusBadge>Advanced</StatusBadge>}
                    {isLocked && (
                      <StatusBadge>
                        <Lock className="mr-1 inline h-3 w-3" aria-hidden />
                        Owner only
                      </StatusBadge>
                    )}
                    {mixed && <StatusBadge tone="warning">Mixed</StatusBadge>}
                    {edited && <StatusBadge tone="accent">Changed</StatusBadge>}
                    {isReset && <StatusBadge tone="accent">{mode === "org" ? "Back to NuvaLyf default" : "Back to organisation default"}</StatusBadge>}
                  </p>
                  <p className="text-xs text-zinc-500">{def.help}</p>
                  {mixed && (
                    <details className="text-xs text-amber-700 dark:text-amber-400">
                      <summary className="cursor-pointer select-none">Now: {summary(r.values, r.key)} · see each club</summary>
                      <ul className="mt-1.5 space-y-0.5 text-zinc-600 dark:text-zinc-400">
                        {clubs.map((c, i) => (
                          <li key={c.id}>
                            <span className="font-medium text-zinc-800 dark:text-zinc-200">{c.name}</span>: {formatRuleValue(r.key, r.values[i])}
                            {!r.own[i] && <span className="text-zinc-400"> (organisation default)</span>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {!mixed && !edited && !isReset && (
                    <p className="text-xs text-zinc-400">
                      {mode === "org"
                        ? `${ownCount ? "Set by your organisation" : "NuvaLyf default"}${r.followers !== undefined ? ` · used by ${r.followers} of ${clubTotal} club${clubTotal === 1 ? "" : "s"}` : ""}`
                        : ownCount === 0 ? "Organisation default" : ownCount === clubs.length ? (clubs.length === 1 ? "Club's own setting" : "Each club's own setting") : `Own setting in ${ownCount} of ${clubs.length} clubs`}
                    </p>
                  )}
                  {fieldErrors[r.key] && <p className="text-xs font-medium text-red-600">{fieldErrors[r.key]}</p>}
                  <div className="pt-2">
                    <Control def={def} name={r.key} value={shown} mixed={mixed} onChange={(v) => edit(r.key, v)} disabled={!canEdit || pending || isLocked} />
                  </div>
                </div>
                {canEdit && resettable && (
                  <button type="button" onClick={() => reset(r.key)} className="inline-flex items-center gap-1.5 justify-self-start text-xs font-medium text-zinc-500 hover:text-(--accent-text) sm:justify-self-end">
                    <RotateCcw className="h-3.5 w-3.5" /> {mode === "org" ? "Use NuvaLyf default" : "Use organisation default"}
                  </button>
                )}
              </div>
            );
          })}
          {visible.length === 0 && <p className="px-5 py-8 text-center text-sm text-zinc-500">Only advanced settings here. Tick &ldquo;Show advanced settings&rdquo;.</p>}
        </div>
      </div>

      {canEdit && changeCount > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-zinc-200 bg-white/90 backdrop-blur-xl dark:border-zinc-800 dark:bg-zinc-950/90">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-6 py-3">
            <p className="text-sm text-zinc-700 dark:text-zinc-300">
              {changeCount} change{changeCount === 1 ? "" : "s"} for {target}
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={discard} className={buttonClass("ghost", "md")}>Discard</button>
              <button type="button" onClick={() => { setError(null); setConfirmed(false); setReviewing(true); }} className={buttonClass("primary", "md")}>Review changes</button>
            </div>
          </div>
        </div>
      )}

      <Dialog open={reviewing} onOpenChange={(o) => !pending && setReviewing(o)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto rounded-2xl sm:max-w-2xl" data-accent="admin">
          <DialogHeader>
            <DialogTitle className="text-xl">Review changes</DialogTitle>
            <DialogDescription>
              {mode === "org"
                ? "Organisation defaults apply to every club that has no setting of its own."
                : clubs.length > 1
                  ? `The same change is made in all ${clubs.length} clubs, or in none if any club would end up with conflicting values.`
                  : `Changes apply to ${clubs[0]?.name}.`}
            </DialogDescription>
          </DialogHeader>
          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}
          <ul className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 text-sm dark:divide-zinc-800 dark:border-zinc-800">
            {[...Object.keys(edits), ...resets].map((k) => {
              const key = k as RuleKey;
              const r = byKey.get(key)!;
              const after = resets.has(key) ? summary(r.fallback, key) : formatRuleValue(key, edits[key]);
              return (
                <li key={key} className="px-4 py-3">
                  <p className="font-medium text-zinc-900 dark:text-zinc-100">{(RULES[key] as RuleDef).label}</p>
                  <p className="mt-0.5 text-zinc-500">
                    <span className="line-through decoration-zinc-300">{summary(r.values, key)}</span>
                    <span className="mx-2">→</span>
                    <span className="font-medium text-(--accent-text)">{after}</span>
                  </p>
                </li>
              );
            })}
          </ul>
          {mode === "clubs" && clubs.length > 1 && <p className="text-xs text-zinc-500">Clubs: {clubs.map((c) => c.name).join(", ")}</p>}
          {needsConfirm && (
            <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
              <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4 accent-(--accent-solid)" />
              <span>
                {mode === "org"
                  ? `I understand this changes how up to ${reach} club${reach === 1 ? "" : "s"} work today (every club without its own value).`
                  : `I understand this changes all ${reach} clubs at once.`}
              </span>
            </label>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReviewing(false)} disabled={pending} className={buttonClass("ghost", "md")}>Back</button>
            <button type="button" onClick={apply} disabled={pending || (needsConfirm && !confirmed)} className={buttonClass("primary", "md")}>
              {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {mode === "org" ? "Save defaults" : clubs.length > 1 ? `Apply to ${clubs.length} clubs` : "Save"}
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
