"use client";

// A "More ▾" menu whose entries open a dialog (a form, or a confirmation).
// Keeps rarely used or risky actions one step away from the primary button,
// and shows why an entry is unavailable instead of hiding it.
import { useState } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { buttonClass, type ButtonSize, type ButtonVariant } from "./buttons";
import { cn } from "@/lib/utils";

export type MenuEntry = {
  key: string;
  label: string;
  /** Dialog title (defaults to the label). */
  title?: string;
  description?: React.ReactNode;
  danger?: boolean;
  /** Shown greyed out with this reason when the action is unavailable. */
  unavailable?: string;
  /** A line above this entry. */
  separated?: boolean;
  wide?: boolean;
  render: (close: () => void) => React.ReactNode;
};

export function ActionMenu({
  entries,
  label = "More",
  icon = "chevron",
  variant = "secondary",
  size = "md",
  align = "end",
}: {
  entries: MenuEntry[];
  label?: string;
  /** "dots": an icon-only ⋯ button (rows). */
  icon?: "chevron" | "dots";
  variant?: ButtonVariant;
  size?: ButtonSize;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState<string | null>(null);
  const current = entries.find((e) => e.key === open);
  if (entries.length === 0) return null;
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <button type="button" className={buttonClass(variant, size, icon === "dots" ? "px-2" : undefined)} aria-label={icon === "dots" ? label : undefined}>
            {icon === "dots" ? (
              <MoreHorizontal className="h-4 w-4" aria-hidden />
            ) : (
              <>
                {label} <ChevronDown className="h-4 w-4" aria-hidden />
              </>
            )}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align={align} className="w-auto min-w-56 rounded-xl p-1.5">
          {entries.map((e) => (
            <div key={e.key}>
              {e.separated && <DropdownMenuSeparator />}
              <DropdownMenuItem
                disabled={!!e.unavailable}
                variant={e.danger ? "destructive" : "default"}
                onSelect={() => setOpen(e.key)}
                className="flex-col items-start gap-0 rounded-lg px-3 py-2"
              >
                <span className="font-medium">{e.label}</span>
                {e.unavailable && <span className="text-xs text-zinc-500">{e.unavailable}</span>}
              </DropdownMenuItem>
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={!!current} onOpenChange={(next) => !next && setOpen(null)}>
        {current && (
          <DialogContent className={cn("max-h-[92vh] overflow-y-auto rounded-2xl", current.wide ? "sm:max-w-2xl" : "sm:max-w-lg")}>
            <DialogHeader>
              <DialogTitle className="text-xl">{current.title ?? current.label}</DialogTitle>
              {current.description && <DialogDescription>{current.description}</DialogDescription>}
            </DialogHeader>
            <div className="mt-2">{current.render(() => setOpen(null))}</div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
