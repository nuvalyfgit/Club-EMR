"use client";

// Console sessions end one hour after sign-in, whatever the activity. This
// warns five minutes before, so a half-filled form (onboarding) is not lost.
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

const WARN_MS = 5 * 60_000;

export function SessionExpiryNotice({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const left = endsAt - now;
  if (left > WARN_MS) return null;
  const minutes = Math.max(0, Math.ceil(left / 60_000));
  return (
    <div
      role="alert"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-xl dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200"
    >
      <Clock className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden />
      <p>
        {left <= 0 ? (
          <>Your console session has ended. Copy anything you typed, then sign in again.</>
        ) : (
          <>
            Your console session ends in {minutes} minute{minutes === 1 ? "" : "s"} (sessions last one hour from sign-in). Finish or copy what you are typing, then sign in again.
          </>
        )}
      </p>
    </div>
  );
}
