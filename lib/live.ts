import "server-only";

// Live updates: reception dashboards and a member's "waiting for reception"
// page refresh the moment something changes.
//
//   notifyLive(tx, …)  pg_notify inside the change's transaction: Postgres
//                      delivers it only if the transaction commits.
//   subscribeLive(…)   one LISTEN connection per server process fans events
//                      out to the Server-Sent Events routes (app/api/live).
//
// Events carry ids only, never names or measurements. The browser re-fetches
// the page (router.refresh), so every read still goes through the normal
// permission checks.
import { EventEmitter } from "events";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { databaseSsl } from "@/lib/db/ssl";

const CHANNEL = "nuvaclub_live";

export type LiveKind = "registration" | "visit" | "member" | "billing" | "assessment";
export type LiveEvent = { c: string; k: LiveKind; m?: string; r?: string };

export async function notifyLive(tx: Tx, event: LiveEvent) {
  await tx.execute(sql`select pg_notify(${CHANNEL}, ${JSON.stringify(event)})`);
}

type Hub = { emitter: EventEmitter; started?: Promise<void> };
const globalHub = globalThis as unknown as { nuvaclubLive?: Hub };
const hub: Hub = (globalHub.nuvaclubLive ??= { emitter: new EventEmitter() });
hub.emitter.setMaxListeners(0);

function start(): Promise<void> {
  hub.started ??= (async () => {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    const client = postgres(url, { max: 1, ssl: databaseSsl(url), onnotice: () => {}, connection: { application_name: "nuvaclub-live" } });
    await client.listen(CHANNEL, (payload) => {
      try {
        const event = JSON.parse(payload) as LiveEvent;
        if (typeof event?.c === "string") hub.emitter.emit(event.c, event);
      } catch {
        // Ignore malformed payloads.
      }
    });
  })().catch((error) => {
    hub.started = undefined;
    throw error;
  });
  return hub.started;
}

/** Calls `fn` for every event of one club. Returns the unsubscribe function. */
export async function subscribeLive(clinicId: string, fn: (event: LiveEvent) => void): Promise<() => void> {
  await start();
  hub.emitter.on(clinicId, fn);
  return () => hub.emitter.off(clinicId, fn);
}

/** A Server-Sent Events response that forwards matching events, with a heartbeat. */
export function liveResponse(clinicIds: string[], filter: (event: LiveEvent) => boolean, signal: AbortSignal): Response {
  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;
  const stream = new ReadableStream({
    async start(controller) {
      const send = (text: string) => {
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          // Stream already closed.
        }
      };
      send("retry: 3000\n\n");
      const unsubscribers: (() => void)[] = [];
      const onEvent = (event: LiveEvent) => {
        if (filter(event)) send(`data: ${JSON.stringify({ k: event.k })}\n\n`);
      };
      try {
        for (const id of clinicIds) unsubscribers.push(await subscribeLive(id, onEvent));
      } catch {
        send("event: unavailable\ndata: {}\n\n");
      }
      const heartbeat = setInterval(() => send(": ping\n\n"), 25_000);
      cleanup = () => {
        clearInterval(heartbeat);
        unsubscribers.forEach((off) => off());
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      };
      signal.addEventListener("abort", () => cleanup?.());
    },
    cancel() {
      cleanup?.();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
