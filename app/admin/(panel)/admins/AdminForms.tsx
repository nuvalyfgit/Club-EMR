"use client";

import { useState } from "react";
import { KeyRound, Pencil, UserPlus } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { ActionForm, CheckboxCard, Field, SubmitButton, TextInput } from "@/components/app/form";
import { ConfirmAction, OneTimeSecret } from "@/components/app/dialogs";
import { buttonClass } from "@/components/app/buttons";
import { createAdminAction, resetAdminMfaAction, resetAdminPasswordAction, setAdminStatusAction, updateAdminAction } from "@/features/admin/admin.actions";
import { ADMIN_PERMISSIONS, ADMIN_PERMISSION_INFO } from "@/lib/access/admin-permissions";

export type AdminValues = { id?: string; name: string; email: string; isOwner: boolean; allClubs: boolean; canViewNutrition: boolean; clubIds: string[]; permissions: string[] };
type Club = { id: string; name: string };

function AdminFields({ values, clubs }: { values: AdminValues; clubs: Club[] }) {
  const [owner, setOwner] = useState(values.isOwner);
  const [all, setAll] = useState(values.allClubs);
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required>
          <TextInput name="name" defaultValue={values.name} required maxLength={200} />
        </Field>
        <Field label="Email (sign-in)" name="email" required>
          <TextInput name="email" type="email" defaultValue={values.email} required maxLength={255} />
        </Field>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <CheckboxCard name="isOwner" value="true" label="Owner" description="Full access, including admin users, adding clubs and organisation defaults." defaultChecked={values.isOwner} onCheckedChange={setOwner} />
        <CheckboxCard name="canViewNutrition" value="true" label="Can view nutrition details" description="Body measurements and reports of members." defaultChecked={values.canViewNutrition || values.isOwner} disabled={owner} />
      </div>
      {!owner && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">What they can change</p>
          <p className="text-xs text-zinc-500">Every admin can see their clubs. Leave all unticked for a view-only admin (for example an area manager). GST, invoice numbering and large refunds stay with owners.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            {ADMIN_PERMISSIONS.map((p) => (
              <CheckboxCard key={p} name="permissions[]" value={p} label={ADMIN_PERMISSION_INFO[p].label} description={ADMIN_PERMISSION_INFO[p].description} defaultChecked={values.permissions.includes(p)} />
            ))}
          </div>
        </div>
      )}
      {!owner && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Clubs</p>
          <CheckboxCard name="allClubs" value="true" label="All clubs" description="Including clubs added later." defaultChecked={values.allClubs} onCheckedChange={setAll} />
          {!all && (
            <div className="grid gap-2 sm:grid-cols-2">
              {clubs.map((c) => (
                <CheckboxCard key={c.id} name="clubIds[]" value={c.id} label={c.name} defaultChecked={values.clubIds.includes(c.id)} />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}

export function AddAdminDialog({ clubs }: { clubs: Club[] }) {
  const [open, setOpen] = useState(false);
  const [created, setCreated] = useState<{ email: string; oneTimePassword: string } | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setCreated(null); setOpen(next); }}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("primary", "md")}><UserPlus className="h-4 w-4" /> Add admin</button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="admin">
        <DialogHeader>
          <DialogTitle className="text-xl">{created ? "Admin created" : "Add an admin"}</DialogTitle>
          <DialogDescription>{created ? `They sign in at /admin/login with ${created.email} and this password.` : "Admins work across clubs: reports, settings, staff and packages."}</DialogDescription>
        </DialogHeader>
        {created ? (
          <OneTimeSecret secret={created.oneTimePassword} label="Their first password; they must change it when they sign in." onDone={() => setOpen(false)} />
        ) : (
          <ActionForm action={createAdminAction} onSuccess={(data) => setCreated(data)}>
            <AdminFields values={{ name: "", email: "", isOwner: false, allClubs: false, canViewNutrition: false, clubIds: [], permissions: [] }} clubs={clubs} />
            <SubmitButton pendingLabel="Creating...">Create admin</SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function EditAdminDialog({ values, clubs }: { values: AdminValues; clubs: Club[] }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("ghost", "sm")} aria-label={`Edit ${values.name}`}><Pencil className="h-4 w-4" /></button>
      </DialogTrigger>
      <DialogContent className="max-h-[92vh] overflow-y-auto rounded-3xl sm:max-w-2xl" data-accent="admin">
        <DialogHeader>
          <DialogTitle className="text-xl">Edit {values.name}</DialogTitle>
          <DialogDescription>Access changes apply at their next page load.</DialogDescription>
        </DialogHeader>
        <ActionForm action={updateAdminAction} successMessage="Admin saved" onSuccess={() => setOpen(false)}>
          <input type="hidden" name="adminId" value={values.id} />
          <AdminFields values={values} clubs={clubs} />
          <SubmitButton pendingLabel="Saving...">Save</SubmitButton>
        </ActionForm>
      </DialogContent>
    </Dialog>
  );
}

export function AdminStatusButton({ adminId, name, active }: { adminId: string; name: string; active: boolean }) {
  return (
    <ConfirmAction
      action={setAdminStatusAction}
      input={{ adminId, status: active ? "disabled" : "active" }}
      trigger={active ? "Disable" : "Enable"}
      title={active ? `Disable ${name}?` : `Enable ${name}?`}
      description={active ? "They are signed out at once and cannot sign in until enabled again." : "They can sign in again with their current password."}
      confirmLabel={active ? "Disable" : "Enable"}
      successMessage={active ? "Admin disabled" : "Admin enabled"}
      destructive={active}
    />
  );
}

export function ResetAdminPasswordDialog({ adminId, email }: { adminId: string; email: string }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={(next) => { if (next) setSecret(null); setOpen(next); }}>
      <DialogTrigger asChild>
        <button type="button" className={buttonClass("secondary", "sm")} aria-label={`New password for ${email}`}><KeyRound className="h-4 w-4" /></button>
      </DialogTrigger>
      <DialogContent className="rounded-3xl sm:max-w-lg" data-accent="admin">
        <DialogHeader>
          <DialogTitle>New password for {email}</DialogTitle>
          <DialogDescription>Their current password and open sessions stop working immediately.</DialogDescription>
        </DialogHeader>
        {secret ? (
          <OneTimeSecret secret={secret} label="Hand it over in person or through a trusted channel." onDone={() => setOpen(false)} />
        ) : (
          <ActionForm action={resetAdminPasswordAction} onSuccess={(data) => setSecret(data.oneTimePassword)}>
            <input type="hidden" name="adminId" value={adminId} />
            <SubmitButton pendingLabel="Issuing...">Issue new password</SubmitButton>
          </ActionForm>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ResetAdminMfaButton({ adminId, name }: { adminId: string; name: string }) {
  return (
    <ConfirmAction
      action={resetAdminMfaAction}
      input={{ adminId }}
      trigger="Reset two-step"
      title={`Turn off two-step sign-in for ${name}?`}
      description="For a lost or replaced phone. They are signed out, sign in with their password alone, and should set two-step up again from My account."
      confirmLabel="Turn it off"
      successMessage="Two-step sign-in turned off"
      destructive
    />
  );
}
