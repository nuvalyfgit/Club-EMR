"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertCircle, Loader2, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import { cn } from "@/lib/utils";
import { savePackageAction } from "@/features/admin/org-admin.actions";

export type PackageClubState = { clubId: string; clubName: string; offered: boolean; price: string; isActive: boolean };
export type PackageValues = {
  templateKey?: string;
  name: string;
  description: string;
  paidVisits: number;
  freeVisits: number;
  validityDays: number;
  assessmentsIncluded: number;
  sortOrder: number;
  clubs: PackageClubState[];
};

function NumberBox({ label, value, onChange, min, max, suffix, error }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; suffix?: string; error?: string }) {
  return (
    <label className="block space-y-1.5">
      <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">{label}</span>
      <span className="flex items-center gap-2">
        <input type="number" inputMode="numeric" min={min} max={max} value={Number.isFinite(value) ? value : ""} onChange={(e) => onChange(e.target.value === "" ? NaN : Number(e.target.value))} className={cn(inputClass, "h-11", error && "border-red-400")} />
        {suffix && <span className="text-sm text-zinc-500">{suffix}</span>}
      </span>
      {error && <span className="block text-xs font-medium text-red-600">{error}</span>}
    </label>
  );
}

export function PackageDialog({ initial, currency }: { initial: PackageValues; currency: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [v, setV] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [, startTransition] = useTransition();
  const editing = Boolean(initial.templateKey);
  const set = <K extends keyof PackageValues>(key: K, value: PackageValues[K]) => setV((s) => ({ ...s, [key]: value }));
  const setClub = (clubId: string, patch: Partial<PackageClubState>) => setV((s) => ({ ...s, clubs: s.clubs.map((c) => (c.clubId === clubId ? { ...c, ...patch } : c)) }));
  const applyPriceToAll = () => {
    const first = v.clubs.find((c) => c.offered && c.price);
    if (first) setV((s) => ({ ...s, clubs: s.clubs.map((c) => (c.offered ? { ...c, price: first.price } : c)) }));
  };

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setPending(true);
    setError(null);
    setFieldErrors({});
    const result = await savePackageAction({ ...v, clubs: v.clubs.map(({ clubId, offered, price, isActive }) => ({ clubId, offered, price, isActive })) });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      setFieldErrors(result.fieldErrors ?? {});
      return;
    }
    toast.success(editing ? "Package saved" : "Package added");
    setOpen(false);
    startTransition(() => router.refresh());
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) { setV(initial); setError(null); setFieldErrors({}); } setOpen(next); }}>
      <DialogTrigger asChild>
        {editing ? (
          <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Edit ${initial.name}`}><Pencil className="h-4 w-4" /></button>
        ) : (
          <button type="button" className={buttonClass("primary", "md")}><Plus className="h-4 w-4" /> Add package</button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="admin">
        <DialogHeader>
          <DialogTitle className="text-xl">{editing ? `Edit ${initial.name}` : "Add a package"}</DialogTitle>
          <DialogDescription>Changes apply to new sales only. Packages already sold keep what the member bought.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="mt-2 space-y-5" noValidate>
          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-400">
              <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden />
              <span>{error}</span>
            </div>
          )}
          <fieldset disabled={pending} className="m-0 space-y-5 border-0 p-0">
            <label className="block space-y-1.5">
              <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">Name <span className="text-red-500">*</span></span>
              <input value={v.name} onChange={(e) => set("name", e.target.value)} maxLength={120} required className={cn(inputClass, "h-11", fieldErrors.name && "border-red-400")} placeholder="10-day" />
              {fieldErrors.name && <span className="block text-xs font-medium text-red-600">{fieldErrors.name}</span>}
            </label>
            <label className="block space-y-1.5">
              <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">Description</span>
              <input value={v.description} onChange={(e) => set("description", e.target.value)} maxLength={500} className={cn(inputClass, "h-11")} placeholder="Shown to reception when selling" />
            </label>
            <div className="grid gap-4 sm:grid-cols-3">
              <NumberBox label="Paid visits" value={v.paidVisits} onChange={(n) => set("paidVisits", n)} min={0} max={1000} error={fieldErrors.paidVisits} />
              <NumberBox label="Free visits" value={v.freeVisits} onChange={(n) => set("freeVisits", n)} min={0} max={1000} error={fieldErrors.freeVisits} />
              <NumberBox label="Valid for" value={v.validityDays} onChange={(n) => set("validityDays", n)} min={1} max={3660} suffix="days" error={fieldErrors.validityDays} />
              <NumberBox label="Assessments included" value={v.assessmentsIncluded} onChange={(n) => set("assessmentsIncluded", n)} min={0} max={100} error={fieldErrors.assessmentsIncluded} />
              <NumberBox label="Order in lists" value={v.sortOrder} onChange={(n) => set("sortOrder", n)} min={0} max={1000} error={fieldErrors.sortOrder} />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Clubs and prices ({currency})</p>
                {v.clubs.length > 1 && (
                  <button type="button" onClick={applyPriceToAll} className="text-xs font-medium text-(--accent-text) hover:underline">Use the first price for all</button>
                )}
              </div>
              <div className="divide-y divide-zinc-100 rounded-xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
                {v.clubs.map((c) => (
                  <div key={c.clubId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                    <label className="flex min-w-40 flex-1 items-center gap-2 text-sm">
                      <input type="checkbox" checked={c.offered} onChange={(e) => setClub(c.clubId, { offered: e.target.checked })} className="h-4 w-4 accent-(--accent-solid)" />
                      <span className="font-medium">{c.clubName}</span>
                    </label>
                    <input
                      aria-label={`Price at ${c.clubName}`}
                      inputMode="decimal"
                      value={c.price}
                      disabled={!c.offered}
                      onChange={(e) => setClub(c.clubId, { price: e.target.value })}
                      placeholder="Price"
                      className={cn(inputClass, "h-10 w-32", fieldErrors[`price.${c.clubId}`] && "border-red-400")}
                    />
                    <label className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
                      <input type="checkbox" checked={c.isActive} disabled={!c.offered} onChange={(e) => setClub(c.clubId, { isActive: e.target.checked })} className="h-4 w-4 accent-(--accent-solid)" />
                      On sale
                    </label>
                  </div>
                ))}
              </div>
              <p className="text-xs text-zinc-500">Unticking a club stops sales there. Members who bought it keep their visits.</p>
            </div>
          </fieldset>
          <button type="submit" disabled={pending} className={buttonClass("primary", "md")}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
            {editing ? "Save package" : "Add package"}
          </button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
