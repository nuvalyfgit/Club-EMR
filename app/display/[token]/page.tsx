import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { BrandMark } from "@/components/app/brand";
import { appUrl } from "@/lib/app-url";
import { qrDataUrl } from "@/lib/qr";
import { displayState, resolveDisplay } from "@/features/club/checkin-display";
import { CodeDisplay } from "@/app/(clinic)/checkin-code/CodeDisplay";

// The reception display (UI-15): a screen left on at the counter. Shows only
// the club's QR code and, when the club asks for it, the rotating check-in
// code. Opened with the display link from the Check-in code page; no sign-in.
export const metadata: Metadata = { title: "Check in", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function DisplayPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const display = await resolveDisplay(token);
  if (!display) notFound();
  const memberUrl = await appUrl(`/m/${display.club.qrToken}`);
  const qr = await qrDataUrl(memberUrl);
  const name = display.club.displayName || display.club.name;

  return (
    <main data-accent="clinic" className="accent-page flex min-h-screen flex-col items-center justify-center gap-10 px-6 py-10">
      <div className="flex items-center gap-4">
        {display.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- the club's own logo, a small data: URL
          <img src={display.logo} alt="" width={64} height={64} className="h-16 w-16 rounded-2xl bg-white object-contain shadow-sm" />
        ) : (
          <BrandMark className="h-16 w-16 rounded-2xl p-2.5" />
        )}
        <h1 className="text-3xl font-semibold text-zinc-900 dark:text-white">{name}</h1>
      </div>

      <div className={`grid w-full max-w-5xl items-center gap-10 ${display.required ? "lg:grid-cols-2" : ""}`}>
        <section className="flex flex-col items-center gap-5 rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <p className="text-sm font-medium text-zinc-500">Step 1</p>
          <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white">Scan with your phone camera</h2>
          {/* eslint-disable-next-line @next/next/no-img-element -- generated QR, a data: URL */}
          <img src={qr} alt={`QR code to check in at ${name}`} width={320} height={320} className="rounded-2xl border border-zinc-200 bg-white dark:border-zinc-700" />
          <p className="max-w-sm text-zinc-600 dark:text-zinc-400">Then enter your mobile number. {display.required ? "" : "That's all: you're checked in."}</p>
        </section>
        {display.required && (
          <section className="flex flex-col items-center gap-5 rounded-2xl border border-zinc-200 bg-white p-8 text-center shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <p className="text-sm font-medium text-zinc-500">Step 2</p>
            <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white">Type this code on your phone</h2>
            <CodeDisplay initial={displayState(display)} endpoint={`/api/display/${token}`} staffNote={false} />
          </section>
        )}
      </div>
    </main>
  );
}
