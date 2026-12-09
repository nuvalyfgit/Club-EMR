"use client";

import { useState } from "react";
import { LifeBuoy, PauseCircle, PlayCircle } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ActionForm, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { ConfirmAction, FormDialog, OneTimeSecret } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import {
  rescueOrgAdminAction,
  setClinicSeatLimitsAction,
  setClubStatusAction,
  setOrganizationPlanAction,
  setOrganizationStatusAction,
  updateOrganizationContactAction,
} from "@/features/platform/platform.actions";

export function OrganizationPlanForm({ organizationId, planId, plans }: { organizationId: string; planId: string | null; plans: { id: string; name: string; maxClubs: number | null }[] }) {
  return (
    <ActionForm action={setOrganizationPlanAction} successMessage="Plan updated" className="space-y-4">
      <input type="hidden" name="organizationId" value={organizationId} />
      <Field label="Plan" name="planId" hint="Module changes apply on the next request in every club.">
        <SelectInput
          name="planId"
          defaultValue={planId ?? ""}
          placeholder="No plan (optional modules off)"
          options={plans.map((p) => ({ value: p.id, label: p.maxClubs ? `${p.name} (up to ${p.maxClubs} clubs)` : p.name }))}
        />
      </Field>
      <SubmitButton variant="secondary">Save plan</SubmitButton>
    </ActionForm>
  );
}

function StatusControl({
  kind,
  id,
  name,
  status,
  size = "md",
}: {
  kind: "organisation" | "club";
  id: string;
  name: string;
  status: string;
  size?: "sm" | "md";
}) {
  const action = kind === "organisation" ? setOrganizationStatusAction : setClubStatusAction;
  const idField = kind === "organisation" ? "organizationId" : "clinicId";
  const label = kind === "organisation" ? "organisation" : "club";
  if (status === "suspended") {
    return (
      <ConfirmAction
        action={action as never}
        input={{ [idField]: id, status: "active" } as never}
        trigger={
          <>
            <PlayCircle className="h-4 w-4" /> Restore
          </>
        }
        variant="primary"
        size={size}
        title={`Restore ${name}?`}
        description={kind === "organisation" ? "Admins and every club's staff can sign in again immediately." : "Staff can sign in again and members can check in."}
        confirmLabel="Restore"
        successMessage={`${label[0].toUpperCase()}${label.slice(1)} restored`}
      />
    );
  }
  return (
    <FormDialog
      title={`Suspend ${name}?`}
      description={
        kind === "organisation"
          ? "Admin and staff sessions in every club stop on their next request, and member pages show the club as unavailable. Data is untouched."
          : "Staff sessions stop on their next request and the club's member page shows it as unavailable. Data is untouched."
      }
      variant="danger-outline"
      size={size}
      trigger={
        <>
          <PauseCircle className="h-4 w-4" /> Suspend
        </>
      }
    >
      {(close) => (
        <ActionForm action={action as never} successMessage={`${label[0].toUpperCase()}${label.slice(1)} suspended`} onSuccess={close}>
          <input type="hidden" name={idField} value={id} />
          <input type="hidden" name="status" value="suspended" />
          <Field label="Reason" name="reason" required hint="Recorded in the audit trail.">
            <TextArea name="reason" placeholder="e.g. Subscription unpaid since 1 October" required />
          </Field>
          <SubmitButton variant="danger" className="w-full" pendingLabel="Suspending...">
            Suspend {label}
          </SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function OrganizationStatusControl(props: { id: string; name: string; status: string }) {
  return <StatusControl kind="organisation" {...props} />;
}

export function ClubStatusControl(props: { id: string; name: string; status: string }) {
  return <StatusControl kind="club" size="sm" {...props} />;
}

export function OrganizationContactForm({
  organizationId,
  name,
  contactName,
  contactEmail,
  contactPhone,
}: {
  organizationId: string;
  name: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
}) {
  return (
    <ActionForm action={updateOrganizationContactAction} successMessage="Details saved">
      <input type="hidden" name="organizationId" value={organizationId} />
      <Field label="Organisation name" name="name" required>
        <TextInput name="name" defaultValue={name} required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Contact name" name="contactName">
          <TextInput name="contactName" defaultValue={contactName ?? ""} />
        </Field>
        <Field label="Contact email" name="contactEmail">
          <TextInput name="contactEmail" type="email" defaultValue={contactEmail ?? ""} />
        </Field>
        <Field label="Contact phone" name="contactPhone">
          <TextInput name="contactPhone" type="tel" defaultValue={contactPhone ?? ""} />
        </Field>
      </div>
      <SubmitButton variant="secondary">Save details</SubmitButton>
    </ActionForm>
  );
}

export function RescueAdminButton({ organizationId, adminId, email }: { organizationId: string; adminId: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setSecret(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("secondary", "sm")}>
          <LifeBuoy className="h-4 w-4" /> Rescue
        </button>
      </DialogTrigger>
      <DialogContent className="rounded-3xl sm:max-w-lg" data-accent="platform">
        <DialogHeader>
          <DialogTitle>Rescue {email}</DialogTitle>
          <DialogDescription>
            Issues a new one-time password, re-activates the account, turns two-step sign-in off and ends all of its sessions. Audited here and in the
            organisation&apos;s own trail.
          </DialogDescription>
        </DialogHeader>
        {secret ? (
          <OneTimeSecret secret={secret} label="Give this to the admin through a trusted channel." onDone={() => setOpen(false)} />
        ) : (
          <ActionForm action={rescueOrgAdminAction} refresh={false} onSuccess={(data) => setSecret(data.oneTimePassword)}>
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="adminId" value={adminId} />
            <SubmitButton className="w-full" pendingLabel="Issuing...">
              Issue new password
            </SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}

type SeatRow = { key: string; name: string; used: number; planLimit: number | null; mode: "plan" | "custom" | "unlimited"; limit: number | null };

/**
 * The "Limits" button and dialog for one club. It lives here, in a client
 * file, because FormDialog's children is a function, which a server page
 * cannot pass.
 */
export function ClinicSeatsDialog({ clinicId, name, seats }: { clinicId: string; name: string; seats: SeatRow[] }) {
  return (
    <FormDialog title={`Account limits · ${name}`} variant="secondary" size="sm" wide trigger="Limits">
      {() => <ClinicSeatsForm clinicId={clinicId} seats={seats} />}
    </FormDialog>
  );
}

/** A club's account limits per role: its plan's, or its own when it buys more. */
export function ClinicSeatsForm({ clinicId, seats }: { clinicId: string; seats: SeatRow[] }) {
  const [modes, setModes] = useState<Record<string, SeatRow["mode"]>>(Object.fromEntries(seats.map((s) => [s.key, s.mode])));
  return (
    <ActionForm key={JSON.stringify(seats)} action={setClinicSeatLimitsAction} successMessage="Account limits saved" className="space-y-5">
      <input type="hidden" name="clinicId" value={clinicId} />
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs font-semibold tracking-wide text-zinc-500 uppercase dark:border-zinc-800">
              <th className="py-2 pr-3 font-semibold">Role</th>
              <th className="py-2 pr-3 text-right font-semibold">In use</th>
              <th className="py-2 pr-3 text-right font-semibold">Plan</th>
              <th className="py-2 font-semibold">This club</th>
            </tr>
          </thead>
          <tbody>
            {seats.map((s) => {
              const over = s.limit !== null && s.used > s.limit;
              const full = s.limit !== null && s.used >= s.limit;
              return (
                <tr key={s.key} className="border-b border-zinc-100 last:border-0 dark:border-zinc-900">
                  <td className="py-2.5 pr-3 font-medium text-zinc-900 dark:text-zinc-100">{s.name}</td>
                  <td className="py-2.5 pr-3 text-right tabular-nums">
                    <span className={over ? "font-semibold text-red-600 dark:text-red-400" : full ? "font-semibold text-amber-700 dark:text-amber-400" : undefined}>
                      {s.limit === null ? s.used : `${s.used} / ${s.limit}`}
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 text-right text-zinc-500 tabular-nums">{s.planLimit ?? "No limit"}</td>
                  <td className="py-2.5">
                    <div className="flex items-center gap-2">
                      <select
                        name={`mode_${s.key}`}
                        aria-label={`${s.name} limit`}
                        value={modes[s.key]}
                        onChange={(e) => setModes((m) => ({ ...m, [s.key]: e.target.value as SeatRow["mode"] }))}
                        className="h-9 rounded-lg border border-zinc-200 bg-white px-2 text-sm dark:border-zinc-800 dark:bg-zinc-950"
                      >
                        <option value="plan">As plan</option>
                        <option value="custom">Set number</option>
                        <option value="unlimited">No limit</option>
                      </select>
                      {modes[s.key] === "custom" && (
                        <TextInput
                          name={`max_${s.key}`}
                          type="number"
                          inputMode="numeric"
                          aria-label={`${s.name} accounts`}
                          min={0}
                          max={10000}
                          required
                          defaultValue={s.mode === "custom" ? (s.limit ?? "") : (s.planLimit ?? Math.max(s.used, 1))}
                          className="h-9 w-24"
                        />
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Field label="Reason or invoice reference" name="note" hint="Recorded in the audit trail with the change, e.g. “Invoice 2026-114: 2 more reception accounts”.">
        <TextInput name="note" maxLength={300} />
      </Field>
      <p className="text-xs text-zinc-500">Lowering a limit below what is in use disables nobody: the club cannot add more of that role until it is back under the limit.</p>
      <SubmitButton variant="secondary">Save account limits</SubmitButton>
    </ActionForm>
  );
}
