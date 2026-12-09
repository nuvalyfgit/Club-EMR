"use client";

// Re-fetches the page when the server says something changed (Server-Sent
// Events from app/api/live). After a dropped connection it refreshes once on
// reconnect, so nothing missed in between stays stale. Falls back to a slow
// poll if the browser has no EventSource.
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

export function LiveRefresh({ src, fallbackSeconds = 30, showStatus = false }: { src: string; fallbackSeconds?: number; showStatus?: boolean }) {
  const router = useRouter();
  const [connected, setConnected] = useState(true);
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const refresh = () => {
      if (pending.current) return;
      pending.current = setTimeout(() => {
        pending.current = null;
        router.refresh();
      }, 250);
    };

    if (typeof EventSource === "undefined") {
      const id = setInterval(() => router.refresh(), fallbackSeconds * 1000);
      return () => clearInterval(id);
    }

    let dropped = false;
    const source = new EventSource(src);
    source.onopen = () => {
      setConnected(true);
      if (dropped) refresh();
      dropped = false;
    };
    source.onmessage = refresh;
    source.onerror = () => {
      dropped = true;
      setConnected(false);
    };
    const poll = setInterval(() => {
      if (dropped) router.refresh();
    }, fallbackSeconds * 1000);
    return () => {
      source.close();
      clearInterval(poll);
      if (pending.current) clearTimeout(pending.current);
    };
  }, [src, fallbackSeconds, router]);

  if (!showStatus) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-zinc-500" aria-live="polite">
      <span className={`size-2 rounded-full ${connected ? "bg-emerald-500" : "bg-amber-500"}`} aria-hidden />
      {connected ? "Live" : "Reconnecting…"}
    </span>
  );
}
