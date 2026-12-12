import { QrCode } from "lucide-react";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { requireClinic } from "@/lib/auth/clinic-session";
import { appUrl } from "@/lib/app-url";
import { checkinCode, secondsLeft } from "@/lib/checkin-code";
import { qrDataUrl } from "@/lib/qr";
import { displayToken } from "@/lib/checkin-display";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { withClub } from "@/features/club/page-data";
import { CodeDisplay } from "./CodeDisplay";
import { DisplayLink } from "./DisplayLink";
import { QrShare } from "./QrShare";

export const metadata = { title: "Club QR code" };

function currentTimeMs() {
  return Date.now();
}

export default async function CheckinCodePage() {
  const ctx = await requireClinic({ permission: "checkin:display" });
  const data = await withClub(ctx, async (tx, { club, rules }) => ({ club, rules, secret: await getCheckinSecret(tx, ctx.clinicId) }));
  const window = data.rules["checkin.codeSeconds"];
  const now = currentTimeMs();
  const memberUrl = await appUrl(`/m/${data.club.qrToken}`);
  const qr = await qrDataUrl(memberUrl, 1024);
  const displayUrl = await appUrl(`/display/${displayToken(data.club.id, data.secret)}`);
  const required = data.rules["checkin.requireCode"];
  // The 4-digit code changes every few seconds; it is only shown when the club asks for it.
  const codeUsed = required || data.rules["registration.requireSiteCode"];

  return (
    <PageShell width="default">
      <PageHeader
        icon={QrCode}
        title="Club QR code"
        description="Print it for the door, or share it on WhatsApp. It never changes."
      />
      <div className={codeUsed ? "grid gap-8 lg:grid-cols-2" : "grid gap-8"}>
        <Panel title="Club QR code" description="Print it for the counter and the door, or share it on WhatsApp and social media. The registration form asks how they heard about the club and who referred them." bodyClassName="flex flex-col items-center gap-4 py-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR code for ${data.club.displayName}`} width={280} height={280} className="rounded-2xl border border-zinc-200 dark:border-zinc-700" />
          <p className="break-all text-center font-mono text-xs text-zinc-500">{memberUrl}</p>
          <QrShare url={memberUrl} qr={qr} clubName={data.club.displayName} fileName={`${data.club.code}-qr.png`} />
        </Panel>
        {codeUsed && (
          <Panel
            title="Check-in code"
            description={`Changes every ${window} seconds. ${required ? "Members type it after scanning the QR code, so check-in only works inside the club." : "New people type it when they register."} Turn it off in Settings.`}
            bodyClassName="flex justify-center py-10"
          >
            <CodeDisplay initial={{ code: checkinCode(data.secret, window, now), secondsLeft: secondsLeft(window, now), window, required }} />
          </Panel>
        )}
      </div>
      <Panel
        title="Reception display"
        description={codeUsed ? "Open this link on the screen or tablet at the counter: it shows only the QR code and the code, with no sign-in. Anyone with the link can see the code, so keep it to that screen." : "Open this link on the screen or tablet at the counter: it shows the club QR code, with no sign-in."}
        className="mt-8"
      >
        <DisplayLink url={displayUrl} />
      </Panel>
    </PageShell>
  );
}
