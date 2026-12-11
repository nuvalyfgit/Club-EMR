"use client";

// Big rotating code for the reception screen. Fetches the next code when the
// current one runs out; shows a countdown ring. Also used by the public
// reception display link (/display/...), which passes its own endpoint.
import { useEffect, useRef, useState } from "react";

type CodeState = { code: string; secondsLeft: number; window: number; required: boolean };

export function CodeDisplay({ initial, endpoint = "/api/club/checkin-code", staffNote = true }: { initial: CodeState; endpoint?: string; staffNote?: boolean }) {
  const [state, setState] = useState<CodeState>(initial);
  const [left, setLeft] = useState(initial.secondsLeft);
  const [offline, setOffline] = useState(false);
  const fetching = useRef(false);

  useEffect(() => {
    const tick = setInterval(() => setLeft((n) => n - 1), 1000);
    return () => clearInterval(tick);
  }, []);

  useEffect(() => {
    if (left > 0 || fetching.current) return;
    fetching.current = true;
    fetch(endpoint, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((next: CodeState) => {
        setState(next);
        setLeft(next.secondsLeft);
        setOffline(false);
      })
      .catch(() => {
        setOffline(true);
        setLeft(5);
      })
      .finally(() => {
        fetching.current = false;
      });
  }, [left, endpoint]);

  const pct = Math.max(0, Math.min(1, left / state.window));
  return (
    <div className="flex flex-col items-center gap-6">
      <div className="relative flex h-72 w-72 items-center justify-center">
        <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden>
          <circle cx="50" cy="50" r="46" fill="none" stroke="currentColor" strokeOpacity="0.08" strokeWidth="4" />
          <circle cx="50" cy="50" r="46" fill="none" stroke="var(--accent-solid)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${pct * 289} 289`} className="transition-[stroke-dasharray] duration-1000 ease-linear" />
        </svg>
        <span className="font-mono text-8xl font-bold tracking-[0.15em] text-zinc-900 tabular-nums dark:text-white" aria-live="polite" aria-label={`Check-in code ${state.code.split("").join(" ")}`}>
          {state.code}
        </span>
      </div>
      <p className="text-sm text-zinc-500">{offline ? "Reconnecting…" : `New code in ${Math.max(0, left)}s`}</p>
      {staffNote && !state.required && <p className="max-w-sm text-center text-xs text-amber-600">This club does not require the code at check-in, so members can check in without it.</p>}
    </div>
  );
}
