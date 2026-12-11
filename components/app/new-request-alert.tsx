"use client";

// UI-13: when a new registration request arrives (the waiting count goes up
// after a live refresh), play a short chime and show the count in the browser
// tab title, so reception notices it from any page. The chime can be muted;
// the choice is kept on this device.
import { useEffect, useRef, useSyncExternalStore } from "react";
import { Bell, BellOff } from "lucide-react";

const KEY = "nuva.requestChime";
const SEEN = "nuva.requestsSeen";

function chime() {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const notes = [880, 1320];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const start = ctx.currentTime + i * 0.18;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.32);
    });
    setTimeout(() => void ctx.close(), 1000);
  } catch {
    // No sound (blocked until the page is clicked once, or no audio): the badge and title still show it.
  }
}

// The mute choice lives in localStorage; components re-read it when it changes.
const listeners = new Set<() => void>();
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const readMuted = () => localStorage.getItem(KEY) === "off";

export function NewRequestAlert({ pending }: { pending: number }) {
  const muted = useSyncExternalStore(subscribe, readMuted, () => false);
  const live = useRef<HTMLParagraphElement>(null);

  // A new request since the count this tab last saw: chime once.
  useEffect(() => {
    const seen = Number(sessionStorage.getItem(SEEN) ?? pending);
    if (pending > seen) {
      if (localStorage.getItem(KEY) !== "off") chime();
      if (live.current) live.current.textContent = `${pending - seen === 1 ? "A new registration request" : `${pending - seen} new registration requests`} waiting.`;
    }
    sessionStorage.setItem(SEEN, String(pending));
  }, [pending]);

  // "(2) Dashboard": the count in the tab title while requests wait.
  useEffect(() => {
    const strip = (t: string) => t.replace(/^\(\d+\+?\) /, "");
    const apply = () => {
      const title = strip(document.title);
      const next = pending > 0 ? `(${pending > 99 ? "99+" : pending}) ${title}` : title;
      if (document.title !== next) document.title = next;
    };
    apply();
    const observer = new MutationObserver(apply);
    const head = document.querySelector("head");
    if (head) observer.observe(head, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      document.title = strip(document.title);
    };
  }, [pending]);

  function toggle() {
    const next = !muted;
    localStorage.setItem(KEY, next ? "off" : "on");
    listeners.forEach((fn) => fn());
    if (!next) chime();
  }

  return (
    <>
      <p ref={live} role="status" className="sr-only" />
      <button
        type="button"
        onClick={toggle}
        className="fixed bottom-4 right-4 z-40 hidden h-9 w-9 items-center justify-center rounded-full border border-zinc-200 bg-white/90 text-zinc-500 shadow-sm hover:text-zinc-900 md:flex dark:border-zinc-800 dark:bg-zinc-900/90 dark:hover:text-white"
        aria-label={muted ? "Turn on the sound for new requests" : "Turn off the sound for new requests"}
        title={muted ? "Sound for new requests: off" : "Sound for new requests: on"}
      >
        {muted ? <BellOff className="h-4 w-4" aria-hidden /> : <Bell className="h-4 w-4" aria-hidden />}
      </button>
    </>
  );
}
