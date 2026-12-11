"use client";

// The reception display link (UI-15): copy it, open it on the counter screen,
// or retire it with a new one.
import { useState } from "react";
import { toast } from "sonner";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { ConfirmAction } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { newDisplayLinkAction } from "@/features/club/attendance.actions";

export function DisplayLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied");
    } catch {
      toast.error("Copy failed. Select the link and copy it.");
    }
  }

  return (
    <div className="space-y-4">
      <code className="block select-all break-all rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 font-mono text-xs text-zinc-700 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300">{url}</code>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className={buttonClass("secondary", "sm")}>
          {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} Copy link
        </button>
        <a href={url} target="_blank" rel="noreferrer" className={buttonClass("secondary", "sm")}>
          <ExternalLink className="h-4 w-4" aria-hidden /> Open display
        </a>
        <ConfirmAction
          action={newDisplayLinkAction}
          input={{}}
          trigger={
            <>
              <RefreshCw className="h-4 w-4" aria-hidden /> New display link
            </>
          }
          title="Make a new display link?"
          description="The current link stops working at once, and the check-in code changes. Open the new link on the reception screen."
          confirmLabel="Make a new link"
          successMessage="New display link ready"
          destructive
        />
      </div>
    </div>
  );
}
