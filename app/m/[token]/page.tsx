import type { Metadata } from "next";
import { Leaf } from "lucide-react";
import { LiveRefresh } from "@/components/app/live-refresh";
import { formatDate, formatTime } from "@/lib/format";
import { and, desc, eq } from "drizzle-orm";
import { memberConsents } from "@/lib/db/schema";
import { autoCloseStale, openVisitFor } from "@/features/attendance/attendance.service";
import { daysBetween, memberAlerts } from "@/features/attendance/visit-rules";
import { displaySubscription, memberSubscriptions, settleExpired, visitSummary } from "@/features/billing/subscriptions.service";
import { currentNotice } from "@/features/members/registration.service";
import { clubByQr, withMemberPage } from "@/features/member/member-session";
import { Card, IdentifyView, StatusView, WaitingView, type StatusData } from "./MemberViews";

export const metadata: Metadata = { title: "Check in", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

function Header({ name }: { name: string }) {
  return (
    <div className="mb-6 flex items-center gap-3">
      <div className="accent-gradient flex h-12 w-12 items-center justify-center rounded-2xl shadow-lg">
        <Leaf className="h-6 w-6 text-white" aria-hidden />
      </div>
      <div>
        <p className="text-lg font-semibold text-zinc-900 dark:text-white">{name}</p>
        <p className="text-xs text-zinc-500">Member check-in</p>
      </div>
    </div>
  );
}

function Message({ title, text }: { title: string; text: string }) {
  return (
    <Card className="text-center">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-white">{title}</h1>
      <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{text}</p>
    </Card>
  );
}

export default async function MemberPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const club = await clubByQr(token);
  if (!club) return <Message title="Link not recognised" text="Please scan the QR code at the club again." />;
  if (!club.open) return <Message title={club.name} text="Online check-in is not available right now. Please see reception." />;

  const view = await withMemberPage(club, async (tx, { club: info, rules, today }, who) => {
    const registerRules = { ageRequired: rules["registration.ageRequired"], weightRequired: rules["registration.weightRequired"], siteCode: rules["registration.requireSiteCode"] };
    if (who.kind === "member") {
      await autoCloseStale(tx, { rules, today, timeZone: info.timezone });
      await settleExpired(tx, who.member.id, today, rules);
      const subs = await memberSubscriptions(tx, who.member.id);
      const current = displaySubscription(subs, today);
      const open = await openVisitFor(tx, who.member.id);
      let reconsentText: string | null = null;
      if (rules["registration.reconsent"]) {
        const notice = await currentNotice(tx, info.id, rules);
        const [latest] = await tx
          .select({ version: memberConsents.noticeVersion })
          .from(memberConsents)
          .where(and(eq(memberConsents.memberId, who.member.id), eq(memberConsents.purpose, "data_collection"), eq(memberConsents.granted, true)))
          .orderBy(desc(memberConsents.createdAt))
          .limit(1);
        if (!latest || latest.version < notice.version) reconsentText = notice.text;
      }
      const running = current && current.status === "active" && (!current.endsOn || current.endsOn >= today);
      const status: StatusData = {
        firstName: who.member.fullName.split(" ")[0],
        memberCode: who.member.memberCode,
        inside: Boolean(open),
        insideSince: open ? formatTime(open.checkInAt, info.timezone) : null,
        packageName: running ? ((current.planSnapshot as { name?: string }).name ?? "Package") : null,
        visitsLeft: running ? visitSummary(subs, today).remaining : null,
        validUntil: running && current.endsOn ? formatDate(current.endsOn, info.timezone) : null,
        startsOn: running && current.startsOn && current.startsOn > today ? formatDate(current.startsOn, info.timezone) : null,
        alerts: memberAlerts({ sub: running ? current : null, today, expiryDays: rules["alerts.expiryDays"], lowVisits: rules["alerts.lowVisits"], daysUntil: (d) => daysBetween(today, d) })
          .filter((a) => a.kind !== "no_package")
          .map((a) => a.text),
        requireCode: rules["checkin.requireCode"],
        reconsentText,
      };
      return { kind: "status" as const, clubName: info.displayName, status };
    }
    const notice = await currentNotice(tx, info.id, rules);
    if (who.kind === "request") {
      const r = who.request;
      return {
        kind: "request" as const,
        clubName: info.displayName,
        name: r.fullName.split(" ")[0],
        status: r.status,
        note: r.correctionNote,
        reason: r.decisionReason,
        rules: registerRules,
        notice,
        mobile: r.mobile,
        initial: { fullName: r.fullName, age: r.age, weightKg: r.weightKg, heightCm: r.heightCm, sex: r.sex, email: r.email },
      };
    }
    return { kind: "identify" as const, clubName: info.displayName, rules: registerRules, notice };
  });

  return (
    <>
      <Header name={view.clubName} />
      {view.kind !== "identify" && <LiveRefresh src={`/api/live/member/${token}`} fallbackSeconds={20} />}
      {view.kind === "status" && <StatusView qrToken={token} status={view.status} />}
      {view.kind === "request" && (
        <WaitingView qrToken={token} name={view.name} status={view.status} note={view.note} reason={view.reason} rules={view.rules} notice={view.notice} initial={view.initial} mobile={view.mobile} />
      )}
      {view.kind === "identify" && <IdentifyView qrToken={token} rules={view.rules} notice={view.notice} />}
    </>
  );
}
