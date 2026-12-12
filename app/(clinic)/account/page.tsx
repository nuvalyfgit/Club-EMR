import { KeyRound, ShieldCheck, UserCircle } from "lucide-react";
import { ButtonLink } from "@/components/app/buttons";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";
import { withClinic } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { emailEnabled } from "@/lib/email/config";
import { eq } from "drizzle-orm";
import { ProfileEdit } from "./ProfileEdit";

export const metadata = { title: "My account" };

export default async function AccountPage() {
  const ctx = await requireClinic();
  const [me] = await withClinic({ clinicId: ctx.clinicId, userId: ctx.userId }, (tx) =>
    tx.select({ firstName: users.firstName, lastName: users.lastName, phone: users.phone, email: users.email }).from(users).where(eq(users.id, ctx.userId)).limit(1),
  );

  return (
    <PageShell width="narrow">
      <PageHeader icon={UserCircle} title="My account" description="Your details and how you sign in." />

      <Panel title="Profile" description="To edit it, confirm your password first." actions={me ? <ProfileEdit profile={me} emailCheck={emailEnabled()} /> : undefined}>
        <DetailList
          items={[
            { label: "Name", value: ctx.displayName },
            { label: "Mobile", value: me?.phone || "Not given" },
            { label: "Sign-in email", value: ctx.email },
            { label: "Club", value: ctx.clinicName },
            { label: "Club code", value: <span className="font-mono">{ctx.clinicCode}</span> },
            {
              label: "Roles",
              value: (
                <span className="flex flex-wrap gap-1">
                  {ctx.roleNames.map((r) => (
                    <StatusBadge key={r} tone="accent">
                      {r}
                    </StatusBadge>
                  ))}
                </span>
              ),
            },
          ]}
        />
      </Panel>

      <Panel title="Two-step sign-in" description={ctx.mfaEnabled ? "On: signing in needs a code from your phone." : "Off. Turn it on so a stolen password alone cannot open your account."}>
        <ButtonLink href="/two-step" variant="secondary">
          <ShieldCheck className="h-4 w-4" /> {ctx.mfaEnabled ? "Manage" : "Turn on"}
        </ButtonLink>
      </Panel>

      <Panel title="Password" description="Changing it signs you out on every other device.">
        <ButtonLink href="/change-password" variant="secondary">
          <KeyRound className="h-4 w-4" /> Change password
        </ButtonLink>
      </Panel>
    </PageShell>
  );
}
