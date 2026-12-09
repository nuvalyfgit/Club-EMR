// Auth.js instance for the Admin panel (the client's head office).
// Own cookie, own secret, own base path: neither a club session nor a
// console session works here. Sessions last eight hours from sign-in.
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { z } from "zod";
import { verifyAdminLogin } from "@/features/admin/admin-login.service";
import { requestMetaFrom } from "@/lib/request";
import { isValidSessionProof } from "./session-proof";
import { rememberToday, rememberedTodayCheck } from "./two-step-cookie";

const secure = (process.env.AUTH_URL ?? "").startsWith("https://");
const prefix = secure ? "__Secure-" : "";

export const ADMIN_SESSION_COOKIE = `${prefix}nuvaclub.admin`;
export const ADMIN_SESSION_SECONDS = 8 * 60 * 60;

class RateLimited extends CredentialsSignin {
  code = "rate_limited";
}
class MfaRequired extends CredentialsSignin {
  code = "mfa_required";
}
class MfaInvalid extends CredentialsSignin {
  code = "mfa_invalid";
}
class AccountDisabled extends CredentialsSignin {
  code = "account_disabled";
}
class OrgSuspended extends CredentialsSignin {
  code = "org_suspended";
}

const credentialsSchema = z.object({
  email: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(200),
  code: z.string().trim().max(20).optional(),
  remember: z.string().optional(),
});

const ADMIN_TIMEZONE = "Asia/Kolkata";

export const {
  handlers: adminHandlers,
  auth: adminAuth,
  signIn: adminSignIn,
  signOut: adminSignOut,
  unstable_update: updateAdminSession,
} = NextAuth({
  basePath: "/api/admin/auth",
  secret: process.env.ADMIN_AUTH_SECRET,
  trustHost: true,
  session: { strategy: "jwt", maxAge: ADMIN_SESSION_SECONDS },
  cookies: {
    sessionToken: {
      name: ADMIN_SESSION_COOKIE,
      options: { httpOnly: true, sameSite: "strict", path: "/", secure },
    },
    callbackUrl: {
      name: `${prefix}nuvaclub_admin_callback`,
      options: { httpOnly: true, sameSite: "strict", path: "/", secure },
    },
    csrfToken: {
      name: `${secure ? "__Host-" : ""}nuvaclub_admin_csrf`,
      options: { httpOnly: true, sameSite: "strict", path: "/", secure },
    },
  },
  providers: [
    Credentials({
      id: "admin",
      credentials: { email: {}, password: {}, code: {}, remember: {} },
      async authorize(raw, request) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;
        const { remember, ...login } = parsed.data;
        const result = await verifyAdminLogin({
          ...login,
          rememberedToday: await rememberedTodayCheck("admin"),
          meta: requestMetaFrom(request),
        });
        if (!result.ok) {
          if (result.reason === "rate_limited") throw new RateLimited();
          if (result.reason === "account_disabled") throw new AccountDisabled();
          if (result.reason === "org_suspended") throw new OrgSuspended();
          if (result.reason === "mfa_required") throw new MfaRequired();
          if (result.reason === "mfa_invalid") throw new MfaInvalid();
          return null;
        }
        if (result.twoStep === "code" && result.trustSubject && remember === "on") {
          await rememberToday("admin", result.trustSubject, ADMIN_TIMEZONE);
        }
        return {
          id: result.admin.id,
          email: result.admin.email,
          name: result.admin.name,
          organizationId: result.admin.organizationId,
          sessionVersion: result.admin.sessionVersion,
        };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user, trigger, session }) {
      if (user) {
        token.aid = user.id;
        token.org = user.organizationId;
        token.sv = user.sessionVersion;
        token.loginAt = Date.now();
      }
      if (trigger === "update" && isValidSessionProof(process.env.ADMIN_AUTH_SECRET, token.aid, session?.sv, session?.proof)) {
        token.sv = session.sv;
      }
      if (typeof token.loginAt !== "number" || Date.now() - token.loginAt > ADMIN_SESSION_SECONDS * 1000) {
        return null;
      }
      return token;
    },
    session({ session, token }) {
      return { ...session, aid: token.aid, org: token.org, sv: token.sv, loginAt: token.loginAt };
    },
  },
  pages: { signIn: "/admin/login" },
});
