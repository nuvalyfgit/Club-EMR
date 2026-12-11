"use client";

import { useState } from "react";
import { AtSign, Crown, LifeBuoy, Mail, PauseCircle, PlayCircle, Plus, Receipt } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { ConfirmAction, FormDialog, OneTimeSecret } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { inputClass } from "@/components/app/styles";
import {
  addOwnerAdminAction,
  appointOwnerAction,
  changeAdminEmailAction,
  recordOrganizationPaymentAction,
  rescueOrgAdminAction,
  sendAdminInviteAction,
  setClinicSeatLimitsAction,
  setClubStatusAction,
  setOrganizationPlanAction,
  setOrganizationStatusAction,
  updateOrganizationAccountAction,
  updateOrganizationContactAction,
} from "@/features/platform/platform.actions";
import { PAYMENT_METHODS, planChangeDiff, type PlanSummary } from "@/features/platform/subscription-rules";

type PlanChoice = PlanSummary & { isActive: boolean };

/**
 * Plan change with a confirmation that names what the organisation loses:
 * modules switched off, and clubs or admin users over the new limits (the
 * server refuses those).
 */
export function OrganizationPlanForm({
  organizationId,
  planId,
  plans,
  usage,
  moduleNames,
}: {
  organizationId: string;
  planId: string | null;
  plans: PlanChoice[];
  usage: { clubs: number; admins: number };
  moduleNames: Record<string, string>;
}) {
  const [selected, setSelected] = useState(planId ?? "");
  const current = plans.find((p) => p.id === planId) ?? null;
  const next = plans.find((p) => p.id === selected) ?? null;
  const diff = next ? planChangeDiff(current, next, usage) : null;
  const name = (m: string) => moduleNames[m] ?? m;
  const changed = Boolean(next && next.id !== planId);
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">Plan</span>
        <select value={selected} onChange={(e) => setSelected(e.target.value)} className={`${inputClass} h-11 pr-8`}>
          {!planId && <option value="">No plan (choose one)</option>}
          {plans
            .filter((p) => p.isActive || p.id === planId)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.maxClubs ? ` (up to ${p.maxClubs} clubs)` : ""}
                {p.isActive ? "" : " (retired)"}
              </option>
            ))}
        </select>
        <span className="block text-xs text-zinc-500">Module changes apply on the next request in every club.</span>
      </label>
      {changed && next && diff && (
        <ConfirmAction
          action={setOrganizationPlanAction}
          input={{ organizationId, planId: next.id }}
          trigger="Change plan…"
          variant="secondary"
          size="md"
          destructive={diff.modulesLost.length > 0 || diff.problems.length > 0}
          title={`Move to ${next.name}?`}
          confirmLabel="Change plan"
          successMessage="Plan changed"
          description={
            <div className="space-y-2">
              <p>
                From <strong>{current?.name ?? "no plan"}</strong> to <strong>{next.name}</strong>.
              </p>
              {diff.modulesLost.length > 0 && <p className="text-red-700 dark:text-red-400">Switched off in every club: {diff.modulesLost.map(name).join(", ")}.</p>}
              {diff.modulesGained.length > 0 && <p>Switched on: {diff.modulesGained.map(name).join(", ")}.</p>}
              {diff.modulesLost.length === 0 && diff.modulesGained.length === 0 && <p>No module changes.</p>}
              {diff.problems.length > 0 && (
                <p className="font-medium text-red-700 dark:text-red-400">
                  This will be refused: the organisation has {diff.problems.join(" and ")}. Close clubs or disable admin users first.
                </p>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}

/** Notice to admins, read-only mode, time zone and trial end. */
export function OrganizationAccountForm({
  organizationId,
  notice,
  readOnly,
  timezone,
  trialEndsOn,
  timezones,
}: {
  organizationId: string;
  notice: string | null;
  readOnly: boolean;
  timezone: string;
  trialEndsOn: string | null;
  timezones: string[];
}) {
  return (
    <ActionForm action={updateOrganizationAccountAction} successMessage="Account settings saved">
      <input type="hidden" name="organizationId" value={organizationId} />
      <Field label="Message to the organisation's admins" name="notice" hint="Shown at the top of every Admin panel page, e.g. a payment reminder or planned maintenance. Leave blank for none.">
        <TextArea name="notice" rows={3} maxLength={1000} defaultValue={notice ?? ""} />
      </Field>
      <CheckboxCard
        name="readOnly"
        value="on"
        label="Read-only"
        description="Admins and club staff can view and export, but every change is refused. Members can still check in on their phones. Use before a suspension, e.g. when payment is overdue."
        defaultChecked={readOnly}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Organisation time zone" name="timezone" hint="Used for organisation-wide pages (Admin dashboard, finance, audit).">
          <SelectInput name="timezone" defaultValue={timezone} options={timezones.map((tz) => ({ value: tz, label: tz }))} />
        </Field>
        <Field label="Trial ends on" name="trialEndsOn" hint="Blank: no trial.">
          <TextInput name="trialEndsOn" type="date" defaultValue={trialEndsOn ?? ""} />
        </Field>
      </div>
      <SubmitButton variant="secondary">Save account settings</SubmitButton>
    </ActionForm>
  );
}

/** A payment from the organisation to NuvaLyf. */
export function RecordPaymentDialog({
  organizationId,
  defaultAmount,
  period,
  readOnly,
}: {
  organizationId: string;
  defaultAmount: string | null;
  period: { from: string; to: string };
  readOnly: boolean;
}) {
  return (
    <FormDialog
      title="Record a payment"
      description="A payment the organisation made to NuvaLyf. The paid-up date moves to the end of the period (never back). Corrections are new entries."
      variant="secondary"
      size="sm"
      trigger={
        <>
          <Receipt className="h-4 w-4" /> Record payment
        </>
      }
    >
      {(close) => (
        <ActionForm action={recordOrganizationPaymentAction} successMessage="Payment recorded" onSuccess={close}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Amount (₹)" name="amount" required>
              <TextInput name="amount" inputMode="decimal" defaultValue={defaultAmount ?? ""} required />
            </Field>
            <Field label="Paid by" name="method" required>
              <SelectInput name="method" defaultValue="bank_transfer" options={PAYMENT_METHODS.map((m) => ({ value: m.value, label: m.label }))} />
            </Field>
            <Field label="Period from" name="periodFrom" required>
              <TextInput name="periodFrom" type="date" defaultValue={period.from} required />
            </Field>
            <Field label="Period to" name="periodTo" required>
              <TextInput name="periodTo" type="date" defaultValue={period.to} required />
            </Field>
          </div>
          <Field label="Reference" name="reference" hint="UTR, cheque number or invoice number.">
            <TextInput name="reference" maxLength={120} />
          </Field>
          <Field label="Note" name="note">
            <TextInput name="note" maxLength={300} />
          </Field>
          {readOnly && <CheckboxCard name="liftReadOnly" value="on" label="Lift read-only mode" description="The organisation is read-only. Tick to let it make changes again now that it has paid." defaultChecked />}
          <SubmitButton className="w-full">Record payment</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** A new owner admin (the previous owner left). Shows the one-time password once. */
export function AddOwnerDialog({ organizationId }: { organizationId: string }) {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<{ email: string; oneTimePassword: string; invited: boolean } | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setCreated(null);
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("secondary", "sm")}>
          <Plus className="h-4 w-4" /> Add owner
        </button>
      </DialogTrigger>
      <DialogContent className="rounded-3xl sm:max-w-lg" data-accent="platform">
        <DialogHeader>
          <DialogTitle>Add an owner admin</DialogTitle>
          <DialogDescription>For an organisation whose owner left or cannot be reached. Counts towards the plan&apos;s admin limit. Audited here and in the organisation&apos;s own trail.</DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="space-y-3">
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {created.email} can sign in at the Admin panel.{" "}
              {created.invited ? "An email with the sign-in address (not the password) was sent." : "No email was sent; share the address yourself."}
            </p>
            <OneTimeSecret secret={created.oneTimePassword} label="Give this to the new owner through a trusted channel." onDone={() => setOpen(false)} />
          </div>
        ) : (
          <ActionForm action={addOwnerAdminAction} onSuccess={(data) => setCreated(data)}>
            <input type="hidden" name="organizationId" value={organizationId} />
            <Field label="Name" name="name" required>
              <TextInput name="name" required maxLength={200} />
            </Field>
            <Field label="Email" name="email" required hint="They sign in with this.">
              <TextInput name="email" type="email" required />
            </Field>
            <SubmitButton className="w-full" pendingLabel="Adding...">
              Add owner
            </SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Corrects an admin's sign-in email; their sessions end. */
export function ChangeAdminEmailDialog({ organizationId, adminId, email }: { organizationId: string; adminId: string; email: string }) {
  return (
    <FormDialog
      title={`Change sign-in email for ${email}`}
      description="The admin signs in with the new address and the same password. Their open sessions end."
      variant="ghost"
      size="sm"
      trigger={
        <>
          <AtSign className="h-4 w-4" /> Email
        </>
      }
    >
      {(close) => (
        <ActionForm action={changeAdminEmailAction} successMessage="Email changed" onSuccess={close}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="adminId" value={adminId} />
          <Field label="New email" name="email" required>
            <TextInput name="email" type="email" required autoFocus />
          </Field>
          <SubmitButton className="w-full">Change email</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** Makes an admin an owner, optionally taking owner rights from the others. */
export function AppointOwnerDialog({ organizationId, adminId, email }: { organizationId: string; adminId: string; email: string }) {
  return (
    <FormDialog
      title={`Make ${email} an owner?`}
      description="Owners see every club and manage the other admin users. Their sessions restart so the change applies at once."
      variant="ghost"
      size="sm"
      trigger={
        <>
          <Crown className="h-4 w-4" /> Make owner
        </>
      }
    >
      {(close) => (
        <ActionForm action={appointOwnerAction} successMessage="Owner appointed" onSuccess={close}>
          <input type="hidden" name="organizationId" value={organizationId} />
          <input type="hidden" name="adminId" value={adminId} />
          <CheckboxCard name="demoteOthers" value="on" label="Remove owner rights from the current owners" description="They stay admins. Leave unticked to have several owners." />
          <SubmitButton className="w-full">Make owner</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** Emails the admin the sign-in address again (never the password). */
export function SendInviteButton({ organizationId, adminId, email }: { organizationId: string; adminId: string; email: string }) {
  return (
    <ConfirmAction
      action={sendAdminInviteAction}
      input={{ organizationId, adminId }}
      trigger={
        <>
          <Mail className="h-4 w-4" /> Send address
        </>
      }
      variant="ghost"
      title={`Email the sign-in address to ${email}?`}
      description="Sends the Admin panel address and their email. The password is never emailed."
      confirmLabel="Send email"
      successMessage="Email sent"
    />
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
  // A suspended club, or one its owner deleted (closed): NuvaLyf can bring it back.
  if (status !== "active") {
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

export function RescueAdminButton({ organizationId, adminId, email, disabled = false }: { organizationId: string; adminId: string; email: string; disabled?: boolean }) {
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
        {disabled && !secret && (
          <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
            <p className="font-semibold">This account is disabled.</p>
            <p className="mt-1">
              Its organisation&apos;s owner disabled it. Rescuing it makes it active again and it counts towards the plan&apos;s admin limit. Only continue if the owner asked for it.
            </p>
          </div>
        )}
        {secret ? (
          <OneTimeSecret secret={secret} label="Give this to the admin through a trusted channel." onDone={() => setOpen(false)} />
        ) : (
          <ActionForm action={rescueOrgAdminAction} refresh={false} onSuccess={(data) => setSecret(data.oneTimePassword)}>
            <input type="hidden" name="organizationId" value={organizationId} />
            <input type="hidden" name="adminId" value={adminId} />
            <SubmitButton className="w-full" variant={disabled ? "danger" : "primary"} pendingLabel="Issuing...">
              {disabled ? "Re-activate and issue new password" : "Issue new password"}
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
