"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Building2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ActionForm, Field, SelectInput, SubmitButton, TextInput } from "@/components/app/form";
import { OneTimeSecret } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { onboardOrganizationAction } from "@/features/platform/platform.actions";

type PlanOption = { id: string; name: string; maxClubs: number | null };
type Created = { organizationId: string; ownerEmail: string; oneTimePassword: string; clubs: { id: string; code: string }[] };

export default function OnboardOrganizationDialog({
  plans,
  timezones,
  defaultOpen,
  enabled,
}: {
  plans: PlanOption[];
  timezones: string[];
  defaultOpen: boolean;
  enabled: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen && enabled);
  const [created, setCreated] = useState<Created | null>(null);

  function close() {
    setOpen(false);
    if (created) router.push(`/platform/organizations/${created.organizationId}`);
  }

  if (!enabled) {
    return (
      <button type="button" disabled className={buttonClass("primary", "md")} title="Onboarding is for Platform Admins, with the provisioner connection configured">
        <Building2 className="h-4 w-4" /> Onboarding unavailable
      </button>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setCreated(null);
          setOpen(true);
        } else close();
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("primary", "md")}>
          <Building2 className="h-4 w-4" /> Onboard an organisation
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="platform">
        <DialogHeader>
          <DialogTitle className="text-xl">{created ? "Organisation created" : "Onboard an organisation"}</DialogTitle>
          <DialogDescription>
            {created
              ? "Give the owner the Admin panel address (/admin), their email and this password."
              : "Creates the organisation, its owner's Admin panel account and its first clubs, each with default roles and the three trial packages."}
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="mt-2 space-y-4">
            <div className="grid gap-3 rounded-2xl border border-zinc-200 p-4 text-sm sm:grid-cols-2 dark:border-zinc-800">
              <div>
                <p className="text-xs uppercase tracking-wider text-zinc-500">Owner</p>
                <p className="mt-1 font-medium">{created.ownerEmail}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wider text-zinc-500">Clubs</p>
                <p className="mt-1 font-mono font-semibold">{created.clubs.map((c) => c.code).join(", ")}</p>
              </div>
            </div>
            <OneTimeSecret secret={created.oneTimePassword} label="The owner's first password; they must change it when they sign in." onDone={close} />
          </div>
        ) : (
          <ActionForm action={onboardOrganizationAction} onSuccess={(data) => setCreated(data)} className="mt-2">
            <p className="text-xs font-semibold uppercase tracking-widest text-zinc-500">Organisation</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" name="name" required>
                <TextInput name="name" placeholder="Nuva Wellness Pvt Ltd" required />
              </Field>
              <Field label="Code" name="code" required hint="Lowercase letters, digits and dashes.">
                <TextInput name="code" placeholder="nuva-wellness" autoCapitalize="none" required />
              </Field>
              <Field label="Plan" name="planId">
                <SelectInput
                  name="planId"
                  placeholder="No plan"
                  options={plans.map((p) => ({ value: p.id, label: p.maxClubs ? `${p.name} (up to ${p.maxClubs} clubs)` : p.name }))}
                />
              </Field>
              <Field label="Timezone" name="timezone" required>
                <SelectInput name="timezone" defaultValue="Asia/Kolkata" options={timezones.map((tz) => ({ value: tz, label: tz }))} />
              </Field>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Contact name" name="contactName">
                <TextInput name="contactName" />
              </Field>
              <Field label="Contact email" name="contactEmail">
                <TextInput name="contactEmail" type="email" />
              </Field>
              <Field label="Contact phone" name="contactPhone">
                <TextInput name="contactPhone" type="tel" />
              </Field>
            </div>

            <p className="pt-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">Owner (Admin panel)</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Name" name="ownerName" required>
                <TextInput name="ownerName" required />
              </Field>
              <Field label="Email" name="ownerEmail" required>
                <TextInput name="ownerEmail" type="email" required />
              </Field>
            </div>

            <p className="pt-2 text-xs font-semibold uppercase tracking-widest text-zinc-500">First clubs</p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Club name" name="club1Name" required>
                <TextInput name="club1Name" placeholder="NUVA Anna Nagar" required />
              </Field>
              <Field label="Club code" name="club1Code" required hint="Staff sign in with this.">
                <TextInput name="club1Code" placeholder="nuva-anna-nagar" autoCapitalize="none" required />
              </Field>
              <Field label="City" name="club1City">
                <TextInput name="club1City" />
              </Field>
              <Field label="Second club (optional)" name="club2Name">
                <TextInput name="club2Name" placeholder="NUVA T. Nagar" />
              </Field>
              <Field label="Second club code" name="club2Code">
                <TextInput name="club2Code" placeholder="nuva-t-nagar" autoCapitalize="none" />
              </Field>
              <Field label="City" name="club2City">
                <TextInput name="club2City" />
              </Field>
            </div>
            <p className="text-xs text-zinc-500">More clubs can be added later from the Admin panel, within the plan&apos;s limit.</p>

            <SubmitButton className="w-full" pendingLabel="Creating...">
              Create organisation
            </SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}
