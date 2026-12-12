"use client";

// The desk search box: the list filters as you type (a short pause after the
// last key), Enter still works, and "/" anywhere on the page puts the cursor
// in the box, so reception can find someone without reaching for the mouse.
// The query lives in the URL, so the page stays server-rendered and linkable.
import { useEffect, useRef, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Loader2, Search, X } from "lucide-react";
import { inputClass } from "./styles";
import { cn } from "@/lib/utils";

const PAUSE_MS = 300;

export function LiveSearch({
  defaultValue,
  placeholder,
  label,
  keep = {},
  name = "q",
  autoFocus = false,
}: {
  defaultValue: string;
  placeholder: string;
  label: string;
  /** Other query values to keep (a tab, a filter). The page number is dropped. */
  keep?: Record<string, string | undefined>;
  name?: string;
  autoFocus?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const input = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, start] = useTransition();

  function go(value: string) {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(keep)) if (v) params.set(k, v);
    if (value.trim()) params.set(name, value.trim());
    const qs = params.toString();
    start(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  }

  function onChange(value: string) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => go(value), PAUSE_MS);
  }

  // "/" focuses the box (unless the person is already typing somewhere).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
      e.preventDefault();
      input.current?.focus();
      input.current?.select();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        if (timer.current) clearTimeout(timer.current);
        go(input.current?.value ?? "");
      }}
      className="relative"
    >
      <label className="block">
        <span className="sr-only">{label}</span>
        {pending ? (
          <Loader2 className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-zinc-400" aria-hidden />
        ) : (
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" aria-hidden />
        )}
        <input
          ref={input}
          name={name}
          defaultValue={defaultValue}
          onChange={(e) => onChange(e.target.value)}
          autoFocus={autoFocus}
          inputMode="search"
          autoComplete="off"
          placeholder={placeholder}
          className={cn(inputClass, "h-11 pl-9 pr-16")}
        />
      </label>
      {defaultValue ? (
        <button
          type="button"
          onClick={() => {
            if (input.current) input.current.value = "";
            go("");
            input.current?.focus();
          }}
          className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          aria-label="Clear search"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      ) : (
        <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded border border-zinc-200 px-1.5 text-[11px] text-zinc-400 sm:block dark:border-zinc-700">/</kbd>
      )}
    </form>
  );
}
