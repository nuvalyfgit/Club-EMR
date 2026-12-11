"use client";

// Error page for the member's own pages (/m and /r): member wording, in the
// phone's chosen language, with a way back to the club page (XC-4).
import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { LANG_COOKIE, memberText, pickLang } from "@/lib/i18n/member";

function readLangCookie(): string | null {
  const hit = document.cookie.split("; ").find((c) => c.startsWith(`${LANG_COOKIE}=`));
  return hit ? decodeURIComponent(hit.slice(LANG_COOKIE.length + 1)) : null;
}

const noSubscribe = () => () => {};

export function MemberError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const lang = useSyncExternalStore(noSubscribe, () => pickLang(readLangCookie()), () => "en" as const);
  const t = memberText(lang);
  return (
    <div className="rounded-3xl border border-white/60 bg-white/95 p-6 text-center shadow-xl sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/95">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.errTitle}</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{t.errText}</p>
      <Button className="mt-6 min-h-11" onClick={() => retry()}>
        {t.tryAgain}
      </Button>
    </div>
  );
}
