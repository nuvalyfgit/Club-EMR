import "server-only";

// Absolute links (member QR pages, report share links). AUTH_URL is the
// public address in production; locally the request's own host is used.
import { headers } from "next/headers";

export async function appOrigin(): Promise<string> {
  const configured = process.env.AUTH_URL;
  if (configured) {
    try {
      return new URL(configured).origin;
    } catch {
      // fall through to the request host
    }
  }
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https");
  return `${proto}://${host}`;
}

export async function appUrl(path: string): Promise<string> {
  return `${await appOrigin()}${path.startsWith("/") ? path : `/${path}`}`;
}
