"use client";

// Re-fetches the page when the server says something changed (Server-Sent
// Events from app/api/live). After a dropped connection it refreshes once on
// reconnect, so nothing missed in between stays stale. Falls back to a slow
// poll if the browser has no EventSource.
//
// A hidden tab (another tab in front, phone screen off) closes its connection
// and stops polling, so idle tabs hold no server connection (XC-11). When the
// tab is shown again it reconnects and refreshes once to catch up.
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

    let source: EventSource | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    let dropped = false;

    const start = () => {
      if (source || poll) return;
      if (typeof EventSource === "undefined") {
        poll = setInterval(() => router.refresh(), fallbackSeconds * 1000);
        return;
      }
      dropped = false;
      const es = new EventSource(src);
      es.onopen = () => {
        setConnected(true);
        if (dropped) refresh();
        dropped = false;
      };
      es.onmessage = refresh;
      es.onerror = () => {
        dropped = true;
        setConnected(false);
      };
      source = es;
      poll = setInterval(() => {
        if (dropped) router.refresh();
      }, fallbackSeconds * 1000);
    };

    const stop = () => {
      source?.close();
      source = null;
      if (poll) clearInterval(poll);
      poll = null;
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        stop();
      } else if (!source && !poll) {
        start();
        refresh();
      }
    };

    if (document.visibilityState !== "hidden") start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
      if (pending.current) clearTimeout(pending.current);
      pending.current = null;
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
