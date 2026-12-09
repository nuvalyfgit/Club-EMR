import { KeyRound, ShieldCheck, UserCircle } from "lucide-react";
import { ButtonLink } from "@/components/app/buttons";
import { DetailList, PageHeader, PageShell, Panel } from "@/components/app/page";
import { StatusBadge } from "@/components/app/status-badge";
import { requireClinic } from "@/lib/auth/clinic-session";

export const metadata = { title: "My account" };

export default async function AccountPage() {
  const ctx = await requireClinic();

  return (
    <PageShell width="narrow">
      <PageHeader icon={UserCircle} title="My account" description="Your sign-in details. Your head office manages your profile and roles." />

      <Panel title="Profile">
        <DetailList
          items={[
            { label: "Name", value: ctx.displayName },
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
