"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Pencil, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ActionForm, CheckboxCard, Field, SubmitButton, TextInput } from "@/components/app/form";
import { ConfirmAction, OneTimeSecret } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { createStaffAction, reissueStaffPasswordAction, resetStaffMfaAction, setStaffStatusAction, updateStaffAction } from "@/features/admin/org-admin.actions";

export type RoleOption = { key: string; name: string; description: string | null };
export type StaffValues = { id?: string; firstName: string; lastName: string; email: string; phone: string; title: string; roles: string[] };
type ClubOption = { id: string; name: string; code: string };

function StaffFields({ values, roles }: { values: StaffValues; roles: RoleOption[] }) {
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First name" name="firstName" required>
          <TextInput name="firstName" defaultValue={values.firstName} required maxLength={100} />
        </Field>
        <Field label="Last name" name="lastName" required>
          <TextInput name="lastName" defaultValue={values.lastName} required maxLength={100} />
        </Field>
        <Field label="Email (sign-in)" name="email" required>
          <TextInput name="email" type="email" defaultValue={values.email} required maxLength={255} />
        </Field>
        <Field label="Phone" name="phone">
          <TextInput name="phone" type="tel" defaultValue={values.phone} maxLength={20} />
        </Field>
      </div>
      <Field label="Job title" name="title" hint="Optional, e.g. Senior coach.">
        <TextInput name="title" defaultValue={values.title} maxLength={100} />
      </Field>
      <div className="space-y-2">
        <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          Roles <span className="text-red-500">*</span>
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {roles.map((role) => (
            <CheckboxCard key={role.key} name="roleKeys[]" value={role.key} label={role.name} description={role.description ?? undefined} defaultChecked={values.roles.includes(role.key)} />
          ))}
        </div>
      </div>
    </>
  );
}

type CreatedAccounts = { email: string; accounts: { clubId: string; oneTimePassword: string }[] };

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={label}
      className={buttonClass("secondary", "sm")}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          toast.success("Copied to clipboard");
        } catch {
          toast.error("Copy failed. Select the password and copy it manually.");
        }
      }}
    >
      {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
    </button>
  );
}

/** One first password per club login, shown once. */
function CreatedList({ created, clubs, onDone }: { created: CreatedAccounts; clubs: ClubOption[]; onDone: () => void }) {
  const nameOf = (id: string) => clubs.find((c) => c.id === id)?.name ?? "Club";
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300">
        <p className="flex items-center gap-2 font-semibold">
          <KeyRound className="h-4 w-4" aria-hidden /> Shown once
        </p>
        <p className="mt-1">Each club has its own login and first password. They cannot be shown again; if one is lost, issue a new one.</p>
      </div>
      <ul className="divide-y divide-zinc-100 rounded-2xl border border-zinc-200 dark:divide-zinc-800 dark:border-zinc-800">
        {created.accounts.map((a) => (
          <li key={a.clubId} className="flex items-center gap-3 px-4 py-3">
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">{nameOf(a.clubId)}</span>
            <code className="select-all rounded-lg bg-zinc-50 px-3 py-1.5 font-mono text-sm tracking-wider text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">{a.oneTimePassword}</code>
            <CopyButton text={a.oneTimePassword} label={`Copy the password for ${nameOf(a.clubId)}`} />
          </li>
        ))}
      </ul>
      <button type="button" onClick={onDone} className={buttonClass("primary", "md", "w-full")}>
        I have saved them
      </button>
    </div>
  );
}

export function AddStaffDialog({ clubs, roles, defaultClubId }: { clubs: ClubOption[]; roles: RoleOption[]; defaultClubId?: string }) {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<CreatedAccounts | null>(null);
  const firstClub = defaultClubId ?? clubs[0]?.id ?? "";
  const single = created?.accounts.length === 1 ? created.accounts[0] : null;
  const singleClub = single ? clubs.find((c) => c.id === single.clubId)?.name ?? "the club" : "";
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setCreated(null); setOpen(next); }}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("primary", "md")}>
          <UserPlus className="h-4 w-4" /> Add staff
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="admin">
        <DialogHeader>
          <DialogTitle className="text-xl">{created ? (single ? "Account created" : `${created.accounts.length} accounts created`) : "Add a staff member"}</DialogTitle>
          <DialogDescription>
            {created
              ? single
                ? `They sign in at ${singleClub}'s login link with ${created.email} and this password.`
                : `They sign in at each club's own login link with ${created.email} and that club's password.`
              : "Each account gets a one-time password, shown once. They choose their own at first sign-in."}
          </DialogDescription>
        </DialogHeader>
        {created ? (
          single ? (
            <OneTimeSecret secret={single.oneTimePassword} label="Their first password; they must change it when they sign in." onDone={() => setOpen(false)} />
          ) : (
            <CreatedList created={created} clubs={clubs} onDone={() => setOpen(false)} />
          )
        ) : (
          <ActionForm action={createStaffAction} onSuccess={(data) => setCreated(data)}>
            {clubs.length > 1 ? (
              <div className="space-y-2">
                <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
                  Works at <span className="text-red-500">*</span>
                </p>
                <p className="text-xs text-zinc-500">Club logins are separate: one account is made for each club you tick.</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {clubs.map((c) => (
                    <CheckboxCard key={c.id} name="clubIds[]" value={c.id} label={c.name} description={c.code} defaultChecked={c.id === firstClub} />
                  ))}
                </div>
              </div>
            ) : (
              <input type="hidden" name="clubIds[]" value={firstClub} />
            )}
            <StaffFields values={{ firstName: "", lastName: "", email: "", phone: "", title: "", roles: [] }} roles={roles} />
            <SubmitButton pendingLabel="Creating...">Create account</SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditStaffDialog({ clubId, values, roles }: { clubId: string; values: StaffValues; roles: RoleOption[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Edit ${values.firstName} ${values.lastName}`}>
          <Pencil className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="admin">
        <DialogHeader>
          <DialogTitle className="text-xl">Edit {values.firstName} {values.lastName}</DialogTitle>
          <DialogDescription>Role changes apply at their next page load.</DialogDescription>
        </DialogHeader>
        <ActionForm action={updateStaffAction} successMessage="Staff member saved" onSuccess={() => setOpen(false)}>
          <input type="hidden" name="clubId" value={clubId} />
          <input type="hidden" name="userId" value={values.id} />
          <StaffFields values={values} roles={roles} />
          <SubmitButton pendingLabel="Saving...">Save</SubmitButton>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function StaffStatusButton({ clubId, userId, name, active }: { clubId: string; userId: string; name: string; active: boolean }) {
  return (
    <ConfirmAction
      action={setStaffStatusAction}
      input={{ clubId, userId, status: active ? "disabled" : "active" }}
      trigger={active ? "Disable" : "Enable"}
      title={active ? `Disable ${name}?` : `Enable ${name}?`}
      description={active ? "They are signed out at once and cannot sign in until enabled again. Their past work stays." : "They can sign in again with their current password."}
      confirmLabel={active ? "Disable" : "Enable"}
      successMessage={active ? "Account disabled" : "Account enabled"}
      destructive={active}
    />
  );
}

export function ResetTwoStepButton({ clubId, userId, name }: { clubId: string; userId: string; name: string }) {
  return (
    <ConfirmAction
      action={resetStaffMfaAction}
      input={{ clubId, userId }}
      trigger="Reset two-step"
      title={`Reset two-step sign-in for ${name}?`}
      description="Use this when they have lost their phone. Their sessions end, and they set it up again at their next sign-in."
      confirmLabel="Reset"
      successMessage="Two-step sign-in reset"
      destructive
    />
  );
}

export function ReissuePasswordDialog({ clubId, userId, email }: { clubId: string; userId: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setSecret(null); setOpen(next); }}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("secondary", "sm")} aria-label={`New password for ${email}`}>
          <KeyRound className="h-4 w-4" />
        </button>
      </DialogTrigger>
      <DialogContent className="rounded-3xl sm:max-w-lg" data-accent="admin">
        <DialogHeader>
          <DialogTitle>New password for {email}</DialogTitle>
          <DialogDescription>Their current password and every open session stop working immediately.</DialogDescription>
        </DialogHeader>
        {secret ? (
          <OneTimeSecret secret={secret} label="Hand it over in person or through a trusted channel." onDone={() => setOpen(false)} />
        ) : (
          <ActionForm action={reissueStaffPasswordAction} onSuccess={(data) => setSecret(data.oneTimePassword)}>
            <input type="hidden" name="clubId" value={clubId} />
            <input type="hidden" name="userId" value={userId} />
            <SubmitButton pendingLabel="Issuing...">Issue new password</SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}
