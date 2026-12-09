import { QrCode } from "lucide-react";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { requireClinic } from "@/lib/auth/clinic-session";
import { appUrl } from "@/lib/app-url";
import { checkinCode, secondsLeft } from "@/lib/checkin-code";
import { qrDataUrl } from "@/lib/qr";
import { getCheckinSecret } from "@/features/clubs/club.service";
import { withClub } from "@/features/club/page-data";
import { CodeDisplay } from "./CodeDisplay";

export const metadata = { title: "Check-in code" };

function currentTimeMs() {
  return Date.now();
}

export default async function CheckinCodePage() {
  const ctx = await requireClinic({ permission: "checkin:display" });
  const data = await withClub(ctx, async (tx, { club, rules }) => ({ club, rules, secret: await getCheckinSecret(tx, ctx.clinicId) }));
  const window = data.rules["checkin.codeSeconds"];
  const now = currentTimeMs();
  const memberUrl = await appUrl(`/m/${data.club.qrToken}`);
  const qr = await qrDataUrl(memberUrl);

  return (
    <PageShell width="default">
      <PageHeader icon={QrCode} eyebrow={data.club.displayName} title="Check-in code" description="Keep this screen open at reception. Members scan the QR code, then type the code shown here." />
      <div className="grid gap-8 lg:grid-cols-2">
        <Panel title="Today's code" bodyClassName="flex justify-center py-10">
          <CodeDisplay initial={{ code: checkinCode(data.secret, window, now), secondsLeft: secondsLeft(window, now), window, required: data.rules["checkin.requireCode"] }} />
        </Panel>
        <Panel title="Club QR code" description="Print it for the counter and the door. It opens the club's member page." bodyClassName="flex flex-col items-center gap-4 py-8">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR code for ${data.club.displayName}`} width={280} height={280} className="rounded-2xl border border-zinc-200 dark:border-zinc-700" />
          <p className="break-all text-center font-mono text-xs text-zinc-500">{memberUrl}</p>
        </Panel>
      </div>
    </PageShell>
  );
}
