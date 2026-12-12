"use client";

// The club's one QR code: download it to print or post, or share its link
// (WhatsApp and so on) so members can invite friends. It never changes.
import { useState } from "react";
import { toast } from "sonner";
import { Check, Copy, Download, Share2 } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";

export function QrShare({ url, qr, clubName, fileName }: { url: string; qr: string; clubName: string; fileName: string }) {
  const [copied, setCopied] = useState(false);
  const text = `Join ${clubName}: scan or open this link to register.`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      toast.success("Link copied");
    } catch {
      toast.error("Copy failed. Select the link and copy it.");
    }
  }

  async function share() {
    if (typeof navigator.share !== "function") return copy();
    try {
      await navigator.share({ title: clubName, text, url });
    } catch {
      // Closed the share sheet: nothing to do.
    }
  }

  return (
    <div className="flex flex-wrap justify-center gap-2">
      <a href={qr} download={fileName} className={buttonClass("primary", "sm")}>
        <Download className="h-4 w-4" aria-hidden /> Download QR
      </a>
      <button type="button" onClick={share} className={buttonClass("secondary", "sm")}>
        <Share2 className="h-4 w-4" aria-hidden /> Share link
      </button>
      <button type="button" onClick={copy} className={buttonClass("secondary", "sm")}>
        {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />} Copy link
      </button>
    </div>
  );
}
