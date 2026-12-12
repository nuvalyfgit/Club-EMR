"use client";

// A small (i) beside a title that opens a short explanation on tap or click.
// Definitions ("what counts as ending soon") live here instead of in a
// paragraph on the page, so the page reads as labels and numbers, and the
// explanation is one tap away for whoever wants it. Works on phones (no
// hover needed); rendered in a portal so a card's rounded edge never clips it.
import { Popover } from "radix-ui";
import { Info } from "lucide-react";

export function InfoHint({ children, label = "What does this mean?" }: { children: React.ReactNode; label?: string }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={label}
          className="inline-flex h-6 w-6 items-center justify-center rounded-full align-middle text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent-solid) dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
        >
          <Info className="h-4 w-4" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 w-72 max-w-[85vw] rounded-xl border border-zinc-200 bg-white p-3 text-sm leading-relaxed text-zinc-600 shadow-lg outline-none dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
