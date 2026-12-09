import "server-only";

// Reads and writes the "remembered today" cookie (see two-step-trust.ts).
// Called from the Auth.js authorize callbacks, which run inside the sign-in
// server action or the Auth.js route, where cookies can be set.
import { cookies } from "next/headers";
import { endOfToday, isRememberedToday, mintTrustToken, withTrustToken, type TrustPanel, type TrustSubject } from "./two-step-trust";

const secure = (process.env.AUTH_URL ?? "").startsWith("https://");

// Must not start with the session cookie's name: Auth.js reads any cookie with
// that prefix as part of the session.
const COOKIE: Record<TrustPanel, string> = {
  clinic: `${secure ? "__Secure-" : ""}nuvaclub_twostep_club`,
  admin: `${secure ? "__Secure-" : ""}nuvaclub_twostep_admin`,
  platform: `${secure ? "__Secure-" : ""}nuvaclub_twostep_platform`,
};

function secretFor(panel: TrustPanel): string {
  const name = panel === "clinic" ? "AUTH_SECRET" : panel === "admin" ? "ADMIN_AUTH_SECRET" : "PLATFORM_AUTH_SECRET";
  const secret = process.env[name];
  if (!secret) throw new Error(`${name} is not set`);
  return secret;
}

/** A check the login service can call once it knows who is signing in. */
export async function rememberedTodayCheck(panel: TrustPanel): Promise<(subject: TrustSubject) => boolean> {
  const value = (await cookies()).get(COOKIE[panel])?.value;
  const secret = secretFor(panel);
  return (subject) => isRememberedToday(value, secret, panel, subject, new Date());
}

/** After a correct code: skip the code on this browser until midnight in `timeZone`. */
export async function rememberToday(panel: TrustPanel, subject: TrustSubject, timeZone: string): Promise<void> {
  const now = new Date();
  const jar = await cookies();
  const token = mintTrustToken(secretFor(panel), panel, subject, endOfToday(now, timeZone));
  const { value, expiresAt } = withTrustToken(jar.get(COOKIE[panel])?.value, token, now);
  jar.set(COOKIE[panel], value, {
    httpOnly: true,
    secure,
    sameSite: panel === "clinic" ? "lax" : "strict",
    path: "/",
    expires: expiresAt,
  });
}
