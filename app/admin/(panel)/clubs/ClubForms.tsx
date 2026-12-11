"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import { toast } from "sonner";
import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { addClubAction, updateClubAction } from "@/features/admin/org-admin.actions";
import { humanize } from "@/features/attendance/visit-labels";

export const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Kathmandu", "Asia/Dhaka", "Asia/Colombo", "Europe/London", "America/New_York", "Australia/Sydney"];

function timezoneOptions(current?: string) {
  const list = current && !TIMEZONES.includes(current) ? [current, ...TIMEZONES] : TIMEZONES;
  return list.map((z) => ({ value: z, label: humanize(z) }));
}

export function AddClubDialog() {
  const router = useRouter();
  return (
    <FormDialog trigger={<><Plus className="h-4 w-4" /> Add club</>} title="Add a club" description="The club gets its own staff login, QR code, starter packages and default nutrition ranges." wide>
      {(close) => (
        <ActionForm
          action={addClubAction}
          successMessage="Club added"
          onSuccess={(data) => {
            close();
            router.push(`/admin/clubs/${data.clubId}`);
          }}
        >
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Club name" name="name" required>
              <TextInput name="name" required maxLength={200} placeholder="Green Leaf Whitefield" />
            </Field>
            <Field label="Club code" name="code" required hint="Used in the staff login link. Lowercase letters, numbers, dashes.">
              <TextInput name="code" required maxLength={40} placeholder="gl-whitefield" autoCapitalize="none" />
            </Field>
            <Field label="City" name="city">
              <TextInput name="city" maxLength={100} />
            </Field>
            <Field label="Time zone" name="timezone" required>
              <SelectInput name="timezone" options={timezoneOptions()} defaultValue="Asia/Kolkata" />
            </Field>
          </div>
          <Field label="Address" name="addressLine">
            <TextInput name="addressLine" maxLength={300} />
          </Field>
          <div className="grid gap-5 sm:grid-cols-3">
            <Field label="Contact person" name="contactName">
              <TextInput name="contactName" maxLength={200} />
            </Field>
            <Field label="Contact email" name="contactEmail">
              <TextInput name="contactEmail" type="email" maxLength={255} />
            </Field>
            <Field label="Contact phone" name="contactPhone">
              <TextInput name="contactPhone" type="tel" maxLength={20} />
            </Field>
          </div>
          <SubmitButton pendingLabel="Adding...">Add club</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export type ClubDetails = {
  id: string;
  name: string;
  displayName: string;
  addressLine: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  openingHours: string | null;
  letterheadText: string | null;
  footerText: string | null;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
};

export function ClubDetailsForm({ club, readOnly = false }: { club: ClubDetails; readOnly?: boolean }) {
  return (
    <fieldset disabled={readOnly} className="m-0 min-w-0 border-0 p-0">
    <ActionForm action={updateClubAction} successMessage="Club details saved">
      <input type="hidden" name="clubId" value={club.id} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Club name" name="name" required hint="As it appears in the Admin panel.">
          <TextInput name="name" required maxLength={200} defaultValue={club.name} />
        </Field>
        <Field label="Name on receipts and reports" name="displayName" required>
          <TextInput name="displayName" required maxLength={200} defaultValue={club.displayName} />
        </Field>
        <Field label="Address" name="addressLine">
          <TextInput name="addressLine" maxLength={300} defaultValue={club.addressLine ?? ""} />
        </Field>
        <Field label="City" name="city">
          <TextInput name="city" maxLength={100} defaultValue={club.city ?? ""} />
        </Field>
        <Field label="Club phone" name="phone">
          <TextInput name="phone" type="tel" maxLength={20} defaultValue={club.phone ?? ""} />
        </Field>
        <Field label="Club email" name="email">
          <TextInput name="email" type="email" maxLength={255} defaultValue={club.email ?? ""} />
        </Field>
        <Field label="Time zone" name="timezone" required>
          <SelectInput name="timezone" options={timezoneOptions(club.timezone)} defaultValue={club.timezone} />
        </Field>
        <Field label="Opening hours" name="openingHours" hint="Shown on the member page.">
          <TextInput name="openingHours" maxLength={200} defaultValue={club.openingHours ?? ""} placeholder="Mon–Sat 6:00–10:00, 17:00–21:00" />
        </Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="Receipt header" name="letterheadText" hint="Extra line under the club name, e.g. GSTIN or tagline.">
          <TextArea name="letterheadText" rows={2} maxLength={500} defaultValue={club.letterheadText ?? ""} />
        </Field>
        <Field label="Receipt footer" name="footerText">
          <TextArea name="footerText" rows={2} maxLength={500} defaultValue={club.footerText ?? ""} />
        </Field>
      </div>
      <div className="grid gap-5 sm:grid-cols-3">
        <Field label="Contact person" name="contactName">
          <TextInput name="contactName" maxLength={200} defaultValue={club.contactName ?? ""} />
        </Field>
        <Field label="Contact email" name="contactEmail">
          <TextInput name="contactEmail" type="email" maxLength={255} defaultValue={club.contactEmail ?? ""} />
        </Field>
        <Field label="Contact phone" name="contactPhone">
          <TextInput name="contactPhone" type="tel" maxLength={20} defaultValue={club.contactPhone ?? ""} />
        </Field>
      </div>
      {!readOnly && <SubmitButton pendingLabel="Saving...">Save details</SubmitButton>}
    </ActionForm>
    </fieldset>
  );
}

export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      toast.success("Link copied");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Copy failed. Select the link and copy it.");
    }
  }
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-medium uppercase tracking-wider text-zinc-500">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate select-all rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-2.5 font-mono text-xs text-zinc-800 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-200">{value}</code>
        <button type="button" onClick={copy} className={buttonClass("secondary", "md")} aria-label={`Copy ${label}`}>
          {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );
}
