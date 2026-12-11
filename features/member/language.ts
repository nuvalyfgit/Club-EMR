import "server-only";

// The language of the member pages on this phone: the phone's choice, else
// the member's saved language, else English.
import { cookies } from "next/headers";
import { LANG_COOKIE, memberText, pickLang, type Lang, type MemberText } from "@/lib/i18n/member";

export async function memberLang(memberLanguage?: string | null): Promise<{ lang: Lang; t: MemberText }> {
  const jar = await cookies();
  const lang = pickLang(jar.get(LANG_COOKIE)?.value, memberLanguage);
  return { lang, t: memberText(lang) };
}

export async function saveLangCookie(lang: Lang) {
  const jar = await cookies();
  jar.set(LANG_COOKIE, lang, { sameSite: "lax", secure: (process.env.AUTH_URL ?? "").startsWith("https://"), path: "/", maxAge: 365 * 86400 });
}
