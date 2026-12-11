// The club's header and footer on the member's own pages (/m and /r): logo,
// name, contact, opening hours and "Powered by NuvaLyf" (MB-18, MB-20).
import { Clock, Leaf, MapPin, MessageCircle, Phone } from "lucide-react";
import type { Lang, MemberText } from "@/lib/i18n/member";
import { whatsappLink } from "@/lib/phone";
import type { ClubFace } from "@/features/member/member-page";
import { LanguageToggle } from "../[token]/MemberViews";

export function ClubHeader({ face, subtitle, lang, t, qrToken }: { face: Pick<ClubFace, "name" | "logo">; subtitle: string; lang: Lang; t: MemberText; qrToken?: string }) {
  // Phones: the language switch sits above, so a long club name keeps the full width.
  return (
    <header className="mb-5 flex flex-col-reverse gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-center gap-3">
        {face.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the club's own logo, a small data: URL
          <img src={face.logo} alt="" width={48} height={48} className="h-12 w-12 flex-shrink-0 rounded-2xl bg-white object-contain shadow-lg" />
        ) : (
          <div className="accent-gradient flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-2xl shadow-lg">
            <Leaf className="h-6 w-6 text-white" aria-hidden />
          </div>
        )}
        <div className="min-w-0">
          <p className="line-clamp-2 break-words text-lg font-semibold leading-snug text-zinc-900 dark:text-white">{face.name}</p>
          <p className="text-xs text-zinc-500">{subtitle}</p>
        </div>
      </div>
      <div className="self-end sm:self-auto">
        <LanguageToggle qrToken={qrToken} lang={lang} label={t.language} />
      </div>
    </header>
  );
}

export function ClubFooter({ face, t }: { face: ClubFace; t: MemberText }) {
  const row = "flex min-h-11 items-center gap-2";
  return (
    <footer className="mt-8 space-y-1 px-2 text-sm text-zinc-500">
      {face.hours && (
        <p className={row}>
          <Clock className="h-4 w-4 flex-shrink-0" aria-hidden />
          <span>
            {t.hours}: {face.hours}
          </span>
        </p>
      )}
      {face.address && (
        <p className={row}>
          <MapPin className="h-4 w-4 flex-shrink-0" aria-hidden /> <span>{face.address}</span>
        </p>
      )}
      {face.phone && (
        <a href={`tel:${face.phone.replace(/[^\d+]/g, "")}`} className={`${row} hover:underline`}>
          <Phone className="h-4 w-4 flex-shrink-0" aria-hidden /> {t.call} {face.phone}
        </a>
      )}
      {face.whatsapp && (
        <a href={whatsappLink(face.whatsapp, `Hello ${face.name}`)} target="_blank" rel="noopener noreferrer" className={`${row} hover:underline`}>
          <MessageCircle className="h-4 w-4 flex-shrink-0" aria-hidden /> {t.whatsappClub}
        </a>
      )}
      <p className="pt-4 text-center text-xs text-zinc-400">{t.poweredBy}</p>
    </footer>
  );
}

/** A one-card message page (unknown link, club closed). */
export function MessageCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-3xl border border-white/60 bg-white/95 p-5 text-center shadow-xl sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/95">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">{title}</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{text}</p>
    </div>
  );
}
