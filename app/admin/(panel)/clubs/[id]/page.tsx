import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Building2, Download, RefreshCw, SlidersHorizontal, Ticket, UserCog } from "lucide-react";
import { ConfirmAction } from "@/components/app/dialogs";
import { ButtonLink } from "@/components/app/buttons";
import { PageHeader, PageShell, Panel } from "@/components/app/page";
import { requireAdmin } from "@/lib/auth/admin-session";
import { appUrl } from "@/lib/app-url";
import { qrDataUrl } from "@/lib/qr";
import { clinics } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { inClub } from "@/features/admin/page-data";
import { regenerateQrAction } from "@/features/admin/org-admin.actions";
import { ClubDetailsForm, CopyField } from "../ClubForms";

export const metadata = { title: "Club" };

export default async function AdminClubPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireAdmin();
  if (ctx.mustChangePassword) redirect("/admin/account");
  const { id } = await params;
  const club = ctx.clubs.find((c) => c.id === id);
  if (!club) notFound();

  const data = await inClub(ctx, club, async (tx, scope) => {
    const [contact] = await tx
      .select({ contactName: clinics.contactName, contactEmail: clinics.contactEmail, contactPhone: clinics.contactPhone })
      .from(clinics)
      .where(eq(clinics.id, club.id))
      .limit(1);
    return { info: scope.club, contact };
  });
  const memberUrl = await appUrl(`/m/${data.info.qrToken}`);
  const loginUrl = await appUrl(`/login?club=${encodeURIComponent(club.code)}`);
  const qr = await qrDataUrl(memberUrl, 1024);
  const scopedLink = (path: string) => `${path}?clubs=${club.id}`;

  return (
    <PageShell>
      <PageHeader
        icon={Building2}
        eyebrow={<Link href="/admin/clubs" className="hover:underline">Clubs</Link>}
        title={data.info.displayName}
        description={<span className="font-mono">{club.code}</span>}
        actions={
          <div className="flex flex-wrap gap-2">
            <ButtonLink href={scopedLink("/admin/staff")} variant="secondary"><UserCog className="h-4 w-4" /> Staff</ButtonLink>
            <ButtonLink href={scopedLink("/admin/settings")} variant="secondary"><SlidersHorizontal className="h-4 w-4" /> Settings</ButtonLink>
            <ButtonLink href="/admin/packages" variant="secondary"><Ticket className="h-4 w-4" /> Packages</ButtonLink>
          </div>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Panel title="Details">
          <ClubDetailsForm club={{ ...data.info, id: club.id, name: club.name, contactName: data.contact?.contactName ?? null, contactEmail: data.contact?.contactEmail ?? null, contactPhone: data.contact?.contactPhone ?? null }} />
        </Panel>

        <div className="space-y-6">
          <Panel title="Member QR code" description="Print it at reception. Members scan it to register, check in and check out.">
            <div className="space-y-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt={`QR code for ${data.info.displayName}`} className="mx-auto w-full max-w-60 rounded-xl border border-zinc-200 bg-white p-2 dark:border-zinc-800" />
              <a href={qr} download={`${club.code}-qr.png`} className="flex w-full items-center justify-center gap-2 rounded-xl border border-zinc-200 px-4 py-2.5 text-sm font-medium hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800">
                <Download className="h-4 w-4" /> Download QR (PNG)
              </a>
              <CopyField label="Member page" value={memberUrl} />
              <ConfirmAction
                action={regenerateQrAction}
                input={{ clubId: club.id }}
                trigger={<><RefreshCw className="h-4 w-4" /> New QR code</>}
                title="Replace the QR code?"
                description="The printed QR code and the old member link stop working at once. Print the new code before you continue."
                confirmLabel="Replace QR code"
                successMessage="New QR code ready"
                destructive
              />
            </div>
          </Panel>
          <Panel title="Staff login">
            <CopyField label="Login link for this club" value={loginUrl} />
            <p className="mt-3 text-xs text-zinc-500">Staff sign in here with their own email and password. Each club has its own staff accounts.</p>
          </Panel>
        </div>
      </div>
    </PageShell>
  );
}
