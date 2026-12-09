"use client";

// Confirming the email address, once. The code is sent as soon as the page
// opens; six digits confirm by themselves. A new code can be sent after a
// minute, and the person can sign out if the address is wrong.
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, LogOut, MailCheck, RotateCw } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/form";
import type { ActionResult } from "@/lib/action-result";
import { cn } from "@/lib/utils";

type SendResult = { status: "sent" | "wait" | "verified"; to: string; waitSeconds: number };
type Send = (input: Record<string, never>) => Promise<ActionResult<SendResult>>;
type Confirm = (input: { code: string }) => Promise<ActionResult<{ verified: true } | { verified: false; message: string }>>;

const RESEND_SECONDS = 60;

export function EmailVerify({ send, confirm, landing, signOut }: { send: Send; confirm: Confirm; landing: string; signOut: () => Promise<void> }) {
  const router = useRouter();
  const [to, setTo] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const [sending, setSending] = useState(false);
  const [checking, setChecking] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);
  const inFlight = useRef(false);

  const done = useCallback(() => {
    toast.success("Email address confirmed");
    router.replace(landing);
    router.refresh();
  }, [landing, router]);

  const requestCode = useCallback(async () => {
    setSending(true);
    setError(null);
    const result = await send({});
    setSending(false);
    if (!result.ok) return setError(result.error);
    if (result.data.status === "verified") return done();
    setTo(result.data.to);
    setWait(result.data.status === "wait" ? result.data.waitSeconds : RESEND_SECONDS);
  }, [send, done]);

  // Send straight away, once (React runs effects twice in development).
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void requestCode();
  }, [requestCode]);

  useEffect(() => {
    if (wait <= 0) return;
    const timer = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function check(value: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setChecking(true);
    setError(null);
    const result = await confirm({ code: value });
    setChecking(false);
    inFlight.current = false;
    if (!result.ok) return setError(result.fieldErrors?.code ?? result.error);
    if (result.data.verified) return done();
    setError(result.data.message);
    setCode("");
  }

  return (
    <div className="space-y-5">
      <div className="flex items-start gap-3 rounded-2xl bg-(--accent-soft) p-4 text-sm text-(--accent-text)">
        <MailCheck className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden />
        <p>
          {to ? (
            <>
              We sent a 6-digit code to <strong>{to}</strong>. It expires in 10 minutes. Check spam if it has not arrived.
            </>
          ) : sending ? (
            "Sending a code to your email..."
          ) : (
            "We send a 6-digit code to the email address on your account."
          )}
        </p>
      </div>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.replace(/\s/g, "").length === 6) void check(code);
        }}
      >
        <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300" htmlFor="email-code">
          Code from the email
        </label>
        <input
          id="email-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          autoFocus
          value={code}
          disabled={checking}
          onChange={(e) => {
            const value = e.target.value;
            setCode(value);
            if (/^\d{6}$/.test(value.replace(/\s/g, ""))) void check(value);
          }}
          className={cn(inputClass, "h-12 text-center font-mono text-xl tracking-[0.4em]")}
        />
        {error && (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {error}
          </p>
        )}
        <button type="submit" disabled={checking || code.replace(/\s/g, "").length !== 6} className={buttonClass("primary", "lg", "w-full")}>
          {checking && <Loader2 className="h-4 w-4 animate-spin" />} Confirm email
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" onClick={() => void requestCode()} disabled={sending || wait > 0} className={buttonClass("ghost", "sm")}>
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCw className="h-4 w-4" />}
          {wait > 0 ? `Send a new code in ${wait}s` : "Send a new code"}
        </button>
        <form action={signOut}>
          <button type="submit" className={buttonClass("ghost", "sm")}>
            <LogOut className="h-4 w-4" /> Wrong address? Sign out
          </button>
        </form>
      </div>
      <p className="text-xs text-zinc-500">If the address is wrong, ask your administrator to correct it, then sign in again.</p>
    </div>
  );
}
