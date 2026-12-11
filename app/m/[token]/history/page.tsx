// The member's full visit and payment history (MB-19), from the club QR page.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { memberLang } from "@/features/member/language";
import { clubFace, memberHistory } from "@/features/member/member-page";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { Card } from "../MemberViews";
import { ClubFooter, ClubHeader } from "../../_components/club-chrome";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "My history", robots: { index: false, follow: false } };

export default async function MemberHistoryPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club || !club.open) notFound();
  const page = await withMemberPage(club, async (tx, scope, who) => {
    if (who.kind !== "member") return null;
    const { lang, t } = await memberLang(who.member.language);
    return { lang, t, face: await clubFace(tx, scope), history: await memberHistory(tx, scope, who.member) };
  });
  if (!page) redirect(`/m/${token}`);
  const { lang, t, face, history } = page;
  return (
    <div lang={lang}>
      <ClubHeader face={face} subtitle={t.historyTitle} lang={lang} t={t} qrToken={token} />
      <Link href={`/m/${token}`} className="mb-4 inline-flex min-h-11 items-center gap-2 text-sm font-medium text-zinc-600 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white">
        <ArrowLeft className="h-4 w-4" aria-hidden /> {face.name}
      </Link>
      <div className="space-y-6">
        <Card>
          <h1 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-white">{t.myVisits}</h1>
          {history.visits.length === 0 ? (
            <p className="text-sm text-zinc-500">—</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {history.visits.map((v) => (
                <li key={v.id} className={`flex items-center justify-between gap-3 py-2.5 ${v.undone ? "opacity-50" : ""}`}>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-200">{v.date}</span>
                    <span className="block text-xs text-zinc-500">
                      {v.in}
                      {v.out ? ` – ${v.out}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-sm tabular-nums text-zinc-500">{v.undone ? <s>{v.duration ?? ""}</s> : (v.duration ?? "")}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 text-lg font-semibold text-zinc-900 dark:text-white">{t.payments}</h2>
          {history.bills.length === 0 ? (
            <p className="text-sm text-zinc-500">—</p>
          ) : (
            <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
              {history.bills.map((b) => (
                <li key={b.id} className={`flex items-start justify-between gap-3 py-3 ${b.void ? "opacity-50" : ""}`}>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-zinc-800 dark:text-zinc-200">{b.description}</span>
                    <span className="block break-words text-xs text-zinc-500">
                      {b.date} · {b.number}
                    </span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className="block text-sm font-semibold tabular-nums text-zinc-900 dark:text-white">{b.void ? <s>{b.total}</s> : b.total}</span>
                    {!b.void && <span className={`block text-xs ${b.due ? "text-amber-700 dark:text-amber-400" : "text-emerald-700 dark:text-emerald-400"}`}>{b.due ? `${t.due} ${b.due}` : t.paid}</span>}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <ClubFooter face={face} t={t} />
    </div>
  );
}
