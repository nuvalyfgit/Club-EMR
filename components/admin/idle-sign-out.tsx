"use client";

// AD-16: signs an admin out after a stretch with no activity in any tab of
// the panel (the session itself still ends 8 hours after sign-in). Warns two
// minutes before, so a half-filled form can be saved.
import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

export const ADMIN_IDLE_MINUTES = 30;
const WARN_MS = 2 * 60_000;
const KEY = "nuvalyf.admin.lastActivity";

export function IdleSignOut({ signOut, minutes = ADMIN_IDLE_MINUTES }: { signOut: () => Promise<void>; minutes?: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    const limit = minutes * 60_000;
    let last = Date.now();
    let leaving = false;
    const mark = () => {
      const now = Date.now();
      if (now - last < 5_000) return;
      last = now;
      try {
        localStorage.setItem(KEY, String(now));
      } catch {
        // Private mode: this tab only.
      }
    };
    mark();
    const events = ["pointerdown", "keydown", "scroll", "touchstart", "mousemove"] as const;
    for (const e of events) window.addEventListener(e, mark, { passive: true });
    const timer = window.setInterval(() => {
      let shared = last;
      try {
        shared = Math.max(last, Number(localStorage.getItem(KEY)) || 0);
      } catch {
        // ignore
      }
      const remaining = shared + limit - Date.now();
      setLeft(remaining <= WARN_MS ? remaining : null);
      if (remaining <= 0 && !leaving) {
        leaving = true;
        void signOut();
      }
    }, 10_000);
    return () => {
      for (const e of events) window.removeEventListener(e, mark);
      window.clearInterval(timer);
    };
  }, [minutes, signOut]);

  if (left === null) return null;
  return (
    <div role="alert" className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-xl items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-xl dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
      <Clock className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden />
      <p>You will be signed out in about {Math.max(1, Math.ceil(left / 60_000))} minute{left > 60_000 ? "s" : ""} because nothing has happened for a while. Move the mouse or press a key to stay signed in.</p>
    </div>
  );
}
