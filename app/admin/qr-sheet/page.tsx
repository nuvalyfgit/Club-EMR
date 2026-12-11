import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { buttonClass } from "@/components/app/buttons";
import { requireAdmin } from "@/lib/auth/admin-session";
import { appUrl } from "@/lib/app-url";
import { qrDataUrl } from "@/lib/qr";
import { selectedClubs } from "@/features/admin/club-selection";
import { forEachClub } from "@/features/admin/page-data";
import { PrintButton } from "./PrintButton";

export const metadata = { title: "QR posters" };

// One A4 poster per selected club, outside the panel shell so it prints cleanly.
export default async function QrSheetPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const params = await searchParams;
  const clubs = await selectedClubs(ctx, params.clubs);
  const rows = await forEachClub(ctx, clubs, async (_tx, scope) => ({ ...scope.club, codeRequired: scope.rules["checkin.requireCode"] }));
  const posters = await Promise.all(
    rows.map(async ({ club, data }) => {
      const url = await appUrl(`/m/${data.qrToken}`);
      return { id: club.id, name: data.displayName, city: data.city, codeRequired: data.codeRequired, url, qr: await qrDataUrl(url, 1024) };
    }),
  );

  return (
    <div data-accent="admin" className="min-h-screen bg-zinc-100 print:bg-white">
      <style>{`@page { size: A4; margin: 0; } @media print { .poster { break-after: page; } .poster:last-child { break-after: auto; } }`}</style>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-zinc-200 bg-white/90 px-6 py-3 backdrop-blur print:hidden">
        <Link href="/admin/clubs" className={buttonClass("ghost", "md")}>
          <ArrowLeft className="h-4 w-4" /> Clubs
        </Link>
        <p className="text-sm text-zinc-600">
          {posters.length} poster{posters.length === 1 ? "" : "s"} for the selected clubs, one per page.
        </p>
        <PrintButton />
      </div>
      <div className="mx-auto flex max-w-[210mm] flex-col gap-6 py-6 print:gap-0 print:py-0">
        {posters.map((p) => (
          <section key={p.id} className="poster flex h-[297mm] w-[210mm] flex-col items-center justify-center gap-8 bg-white px-[18mm] text-center shadow-sm print:shadow-none">
            <div>
              <p className="text-4xl font-bold tracking-tight text-zinc-900">{p.name}</p>
              {p.city && <p className="mt-2 text-lg text-zinc-500">{p.city}</p>}
            </div>
            {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL drawn on the server */}
            <img src={p.qr} alt={`QR code for ${p.name}`} className="w-[120mm] rounded-2xl border border-zinc-200 p-3" />
            <div className="space-y-4">
              <p className="text-3xl font-semibold text-zinc-900">Scan to check in</p>
              {/* XC-10: the steps, in the words of the member page. */}
              <ol className="mx-auto max-w-[150mm] space-y-2 text-left text-lg text-zinc-700">
                <li><span className="font-semibold">1.</span> Open your phone camera and point it at the code.</li>
                <li><span className="font-semibold">2.</span> Enter your mobile number.</li>
                {p.codeRequired && <li><span className="font-semibold">3.</span> Type the check-in code shown at reception.</li>}
                <li><span className="font-semibold">{p.codeRequired ? 4 : 3}.</span> When you leave, scan again and tap Check out.</li>
              </ol>
              <p className="text-base text-zinc-500">New here? Scan and fill in a few details: reception will confirm you.</p>
            </div>
            <p className="break-all font-mono text-xs text-zinc-400">{p.url}</p>
          </section>
        ))}
        {posters.length === 0 && <p className="py-20 text-center text-zinc-500">Choose at least one club in the club picker.</p>}
      </div>
    </div>
  );
}
