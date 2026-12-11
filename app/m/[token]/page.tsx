import type { Metadata } from "next";
import { LiveRefresh } from "@/components/app/live-refresh";
import { currentNotice } from "@/features/members/registration.service";
import { memberLang } from "@/features/member/language";
import { clubFace, memberStatus, reconsentText, registerRulesOf, requestInitial } from "@/features/member/member-page";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { ChooseRememberedView, IdentifyView, StatusView, WaitingView, type JoinProps } from "./MemberViews";
import { ClubFooter, ClubHeader, MessageCard } from "../_components/club-chrome";

export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const club = await clubByQr(token);
  return {
    title: club ? club.name : "Check in",
    // Link previews (WhatsApp) show the club, not the software.
    description: club ? `Member check-in at ${club.name}` : "Member check-in",
    robots: { index: false, follow: false },
    ...(club ? { manifest: `/m/${token}/manifest.webmanifest`, openGraph: { title: club.name, description: `Member check-in at ${club.name}` } } : {}),
  };
}

export default async function MemberPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club) {
    // An unknown token is almost always an old poster after the QR code was replaced (MB-21).
    const { t } = await memberLang();
    return <MessageCard title={t.qrOldTitle} text={t.qrOldText} />;
  }
  if (!club.open) {
    const { t } = await memberLang();
    return <MessageCard title={club.name} text={t.notOpenText} />;
  }

  const page = await withMemberPage(club, async (tx, scope, who) => {
    const { lang, t } = await memberLang(who.kind === "member" ? who.member.language : null);
    const face = await clubFace(tx, scope);
    const join: JoinProps = { qrToken: token, rules: registerRulesOf(scope.rules), notice: await currentNotice(tx, scope.club.id, scope.rules), t, lang, today: scope.today };
    if (who.kind === "member") {
      const status = await memberStatus(tx, scope, who.member, {
        t,
        via: who.via,
        family: who.family,
        reconsentText: await reconsentText(tx, scope.club.id, who.member.id, scope.rules),
        whatsapp: face.whatsapp,
      });
      return { face, lang, t, join, view: { kind: "status" as const, status } };
    }
    if (who.kind === "choose") {
      return { face, lang, t, join, view: { kind: "choose" as const, options: who.options.map((m) => ({ id: m.id, name: m.fullName.split(" ")[0], code: m.memberCode })) } };
    }
    if (who.kind === "request") {
      const r = who.request;
      return {
        face,
        lang,
        t,
        join,
        view: { kind: "request" as const, name: r.fullName.split(" ")[0], status: r.status, note: r.correctionNote, reason: r.decisionReason, mobile: r.mobile, initial: requestInitial(r) },
      };
    }
    return { face, lang, t, join, view: { kind: "identify" as const } };
  });

  const { face, lang, t, join, view } = page;
  return (
    <div lang={lang}>
      <ClubHeader face={face} subtitle={view.kind === "identify" ? t.welcomeTitle : t.memberCheckIn} lang={lang} t={t} qrToken={token} />
      {view.kind !== "identify" && <LiveRefresh src={`/api/live/member/${token}`} fallbackSeconds={20} />}
      {view.kind === "status" && <StatusView status={view.status} join={join} clubName={face.name} />}
      {view.kind === "choose" && <ChooseRememberedView qrToken={token} options={view.options} join={join} />}
      {view.kind === "request" && <WaitingView join={join} name={view.name} status={view.status} note={view.note} reason={view.reason} initial={view.initial} mobile={view.mobile} />}
      {view.kind === "identify" && <IdentifyView join={join} />}
      <ClubFooter face={face} t={t} />
    </div>
  );
}
