"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Link2, Loader2, Mail, MessageCircle } from "lucide-react";
import { FormDialog } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { whatsappLink } from "@/lib/phone";
import { createShareAction } from "@/features/club/nutrition.actions";
import { CorrectionForm } from "../AssessmentForm";

export function CorrectionDialog({ assessmentId, initial }: { assessmentId: string; initial: Record<string, string | number | null> }) {
  return (
    <FormDialog trigger="Correct" title="Correct this assessment" description="The values before and after are kept with your reason. Categories are judged again against the current ranges." variant="secondary" size="md" wide>
      {(close) => <CorrectionForm assessmentId={assessmentId} initial={initial} onDone={close} />}
    </FormDialog>
  );
}

/** Creates a secure link; the address is shown once (only its hash is stored). */
export function ShareLink({ assessmentId, mobile, firstName, clubName, whatsapp, verify, email }: { assessmentId: string; mobile: string; firstName: string; clubName: string; whatsapp: boolean; verify: boolean; email: string | null }) {
  const [pending, setPending] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: string; whatsapp: string | null } | null>(null);
  const [copied, setCopied] = useState(false);
  const message = (url: string) => `Hello ${firstName}, here is your nutrition report from ${clubName}: ${url}${verify ? " It asks for the last 4 digits of your mobile number." : ""}`;

  async function create(channel: "link" | "whatsapp" | "email") {
    // Open the WhatsApp tab during the click itself (MB-25): a window opened
    // after waiting for the server is stopped by pop-up blockers, on iPhone too.
    const tab = channel === "whatsapp" ? window.open("about:blank", "_blank") : null;
    setPending(true);
    const result = await createShareAction({ assessmentId, channel }).catch(() => ({ ok: false as const, error: "Could not reach the server. Check your connection and try again." }));
    setPending(false);
    if (!result.ok) {
      tab?.close();
      toast.error(result.error);
      return;
    }
    const wa = channel === "whatsapp" ? whatsappLink(mobile, message(result.data.url)) : null;
    setLink({ url: result.data.url, expiresAt: result.data.expiresAt, whatsapp: wa });
    if (result.data.sentTo) toast.success(`Report link emailed to ${result.data.sentTo}`);
    if (tab && wa) {
      tab.opener = null;
      tab.location.href = wa;
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      toast.success("Link copied");
    } catch {
      toast.error("Copy failed. Select the link and copy it.");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {whatsapp && (
          <button type="button" onClick={() => create("whatsapp")} disabled={pending} className={buttonClass("primary", "sm")}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <MessageCircle className="h-4 w-4" />} Send on WhatsApp
          </button>
        )}
        {email && (
          <button type="button" onClick={() => create("email")} disabled={pending} className={buttonClass("secondary", "sm")} title={`Send to ${email}`}>
            <Mail className="h-4 w-4" /> Send by email
          </button>
        )}
        <button type="button" onClick={() => create("link")} disabled={pending} className={buttonClass("secondary", "sm")}>
          <Link2 className="h-4 w-4" /> Create link
        </button>
      </div>
      {link && (
        <div className="space-y-2 rounded-2xl border border-(--accent-soft-border) bg-(--accent-soft) p-4">
          <p className="text-xs text-zinc-600 dark:text-zinc-300">Shown once. Valid until {new Date(link.expiresAt).toLocaleDateString()}.</p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-lg bg-white px-3 py-2 text-xs dark:bg-zinc-950">{link.url}</code>
            <button type="button" onClick={copy} className={buttonClass("secondary", "sm")} aria-label="Copy link">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
            </button>
          </div>
          {link.whatsapp && (
            <a href={link.whatsapp} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "sm")}>
              <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp did not open? Open it here
            </a>
          )}
        </div>
      )}
    </div>
  );
}
