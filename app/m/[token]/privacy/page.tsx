// The club's full privacy notice, who to contact and how to withdraw consent
// (MB-16, BP-19). Open to anyone holding the club's QR link: it is linked from
// the joining form, before the person is a member.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Mail, Phone } from "lucide-react";
import { currentNotice } from "@/features/members/registration.service";
import { memberLang } from "@/features/member/language";
import { clubFace } from "@/features/member/member-page";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { Card } from "../MemberViews";
import { ClubFooter, ClubHeader } from "../../_components/club-chrome";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy notice", robots: { index: false, follow: false } };

export default async function MemberPrivacyPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club) notFound();
  const page = await withMemberPage(club, async (tx, scope, who) => {
    const { lang, t } = await memberLang(who.kind === "member" ? who.member.language : null);
    const notice = await currentNotice(tx, scope.club.id, scope.rules);
    return { lang, t, face: await clubFace(tx, scope), notice };
  });
  const { lang, t, face, notice } = page;
  const link = "inline-flex min-h-11 items-center gap-2 font-medium text-zinc-800 underline-offset-2 hover:underline dark:text-zinc-200";
  return (
    <div lang={lang}>
      <ClubHeader face={face} subtitle={t.privacyTitle} lang={lang} t={t} qrToken={token} />
      <Link href={`/m/${token}`} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {face.name}
      </Link>
      <Card className="space-y-6">
        <section>
          <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.privacyTitle}</h1>
          <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{notice.text}</p>
        </section>
        <section>
          <h2 className="text-base font-semibold text-zinc-900 dark:text-white">{t.privacyContact}</h2>
          <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">{face.name}</p>
          {face.address && <p className="text-sm text-zinc-600 dark:text-zinc-400">{face.address}</p>}
          <div className="mt-1 flex flex-col text-sm">
            {face.phone && (
              <a href={`tel:${face.phone.replace(/[^\d+]/g, "")}`} className={link}>
                <Phone className="h-4 w-4" aria-hidden /> {face.phone}
              </a>
            )}
            {face.email && (
              <a href={`mailto:${face.email}`} className={link}>
                <Mail className="h-4 w-4" aria-hidden /> {face.email}
              </a>
            )}
          </div>
        </section>
        <section>
          <p className="text-sm leading-relaxed text-zinc-700 dark:text-zinc-300">{t.privacyWithdraw}</p>
        </section>
      </Card>
      <ClubFooter face={face} t={t} />
    </div>
  );
}
