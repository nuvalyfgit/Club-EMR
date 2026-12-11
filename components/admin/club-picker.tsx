"use client";

// Header control: which clubs the Admin panel shows. Saved for the next visit.
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Building2, Check, ChevronDown } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { cn } from "@/lib/utils";
import { setClubSelectionAction } from "@/features/admin/admin.actions";

/** Pages that ignore the club selection: the picker hides there (BP-12). */
const UNSCOPED = ["/admin/clubs", "/admin/admins", "/admin/account"];

export function ClubPicker({ clubs, selected: saved }: { clubs: { id: string; name: string; status: string }[]; selected: string[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  // A ?clubs= link wins over the saved choice, as it does for the page itself.
  const fromUrl = search.get("clubs");
  const urlIds = fromUrl && fromUrl !== "all" ? fromUrl.split(",").filter((id) => clubs.some((c) => c.id === id)) : [];
  const selected = urlIds.length > 0 ? urlIds : saved;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set(selected));
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const hidden = UNSCOPED.some((p) => pathname === p || pathname.startsWith(`${p}/`)) || (pathname === "/admin/settings" && search.get("scope") !== "clubs" && search.get("scope") !== "history");
  if (hidden) return null;

  if (clubs.length <= 1) {
    return clubs[0] ? (
      <span className="inline-flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
        <Building2 className="h-4 w-4" /> {clubs[0].name}
      </span>
    ) : null;
  }

  const label = selected.length === clubs.length ? `All clubs (${clubs.length})` : selected.length === 1 ? (clubs.find((c) => c.id === selected[0])?.name ?? "1 club") : `${selected.length} clubs`;
  const toggle = (id: string) =>
    setPicked((p) => {
      const next = new Set(p);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const apply = () =>
    start(async () => {
      if (picked.size === 0) {
        toast.error("Choose at least one club.");
        return;
      }
      const result = await setClubSelectionAction({ clubIds: [...picked] });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      setOpen(false);
      // Drop a ?clubs= in the address so the new choice shows.
      if (fromUrl) {
        const next = new URLSearchParams(search.toString());
        next.delete("clubs");
        const qs = next.toString();
        router.replace(qs ? `${pathname}?${qs}` : pathname);
      } else {
        router.refresh();
      }
    });

  return (
    <div className="relative" ref={box}>
      <button type="button" onClick={() => {
          if (!open) setPicked(new Set(selected));
          setOpen((o) => !o);
        }} aria-expanded={open} aria-haspopup="dialog" className={buttonClass("secondary", "sm", "max-w-64")}>
        <Building2 className="h-4 w-4 flex-shrink-0" />
        <span className="truncate">{label}</span>
        <ChevronDown className="h-4 w-4 flex-shrink-0 opacity-60" />
      </button>
      {open && (
        <div role="dialog" aria-label="Choose clubs" className="absolute left-0 z-50 mt-2 w-72 rounded-2xl border border-zinc-200 bg-white p-2 shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between px-2 py-1.5">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Show clubs</span>
            <span className="flex gap-2 text-xs">
              <button type="button" className="text-(--accent-text) hover:underline" onClick={() => setPicked(new Set(clubs.map((c) => c.id)))}>
                All
              </button>
              <button type="button" className="text-zinc-500 hover:underline" onClick={() => setPicked(new Set())}>
                None
              </button>
            </span>
          </div>
          <ul className="max-h-72 overflow-y-auto">
            {clubs.map((c) => {
              const on = picked.has(c.id);
              return (
                <li key={c.id}>
                  <button type="button" onClick={() => toggle(c.id)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left text-sm hover:bg-zinc-50 dark:hover:bg-zinc-800" aria-pressed={on}>
                    <span className={cn("flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md border", on ? "border-(--accent-solid) bg-(--accent-solid) text-white" : "border-zinc-300 dark:border-zinc-600")}>{on && <Check className="h-3.5 w-3.5" />}</span>
                    <span className="min-w-0 flex-1 truncate text-zinc-800 dark:text-zinc-200">{c.name}</span>
                    {c.status !== "active" && <span className="text-[10px] uppercase text-zinc-400">{c.status}</span>}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 border-t border-zinc-100 p-2 dark:border-zinc-800">
            <button type="button" onClick={apply} disabled={pending} className={buttonClass("primary", "sm", "w-full")}>
              Show {picked.size === clubs.length ? "all clubs" : `${picked.size} club${picked.size === 1 ? "" : "s"}`}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
