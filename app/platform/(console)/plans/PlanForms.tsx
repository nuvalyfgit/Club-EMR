"use client";

import { Copy, Pencil, Plus } from "lucide-react";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { FormDialog } from "@/components/app/dialogs";
import { clonePlanAction, createPlanAction, updatePlanAction } from "@/features/platform/platform.actions";
import { roleName, SEAT_ROLE_KEYS } from "@/lib/access/seats";
import { BILLING_CYCLES } from "@/features/platform/subscription-rules";

type ModuleOption = { key: string; name: string; description: string; requires: string[] };

type PlanValues = {
  id: string;
  name: string;
  description: string | null;
  maxClubs: number | null;
  maxAdmins: number | null;
  price: string | null;
  billingCycle: string | null;
  isActive: boolean;
  modules: string[];
  seatLimits: Partial<Record<string, number>>;
};

/** Limits and NuvaLyf's price for the plan. */
function LimitAndPriceFields({ plan }: { plan?: PlanValues }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Maximum clubs" name="maxClubs" hint="Blank for no limit.">
        <TextInput name="maxClubs" type="number" inputMode="numeric" min={1} max={10000} defaultValue={plan?.maxClubs ?? ""} placeholder="No limit" />
      </Field>
      <Field label="Maximum admin users" name="maxAdmins" hint="Active Admin panel accounts. Blank for no limit.">
        <TextInput name="maxAdmins" type="number" inputMode="numeric" min={1} max={10000} defaultValue={plan?.maxAdmins ?? ""} placeholder="No limit" />
      </Field>
      <Field label="Price (₹)" name="price" hint="What the organisation pays NuvaLyf per billing cycle. Blank if not priced.">
        <TextInput name="price" inputMode="decimal" defaultValue={plan?.price ?? ""} placeholder="e.g. 4999" />
      </Field>
      <Field label="Billed" name="billingCycle">
        <SelectInput name="billingCycle" defaultValue={plan?.billingCycle ?? ""} placeholder="Not set" options={BILLING_CYCLES.map((c) => ({ value: c.value, label: c.label }))} />
      </Field>
    </div>
  );
}

/** Most active accounts per role; blank for no limit. */
function SeatLimitFields({ limits }: { limits: Partial<Record<string, number>> }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Staff accounts per role</p>
      <p className="text-xs text-zinc-500">
        The most active accounts each club on this plan can have for each role. Leave blank for no limit. A club can be given more from its organisation&apos;s page, when it buys them.
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {SEAT_ROLE_KEYS.map((key) => (
          <Field key={key} label={roleName(key)} name={`seat_${key}`}>
            <TextInput name={`seat_${key}`} type="number" inputMode="numeric" min={0} max={10000} defaultValue={limits[key] ?? ""} placeholder="No limit" />
          </Field>
        ))}
      </div>
    </div>
  );
}

function ModuleCheckboxes({ modules, selected }: { modules: ModuleOption[]; selected: string[] }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">Modules</p>
      <p className="text-xs text-zinc-500">Core features (members, registration, check-in, packages, billing, audit) are always included.</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {modules.map((m) => (
          <CheckboxCard
            key={m.key}
            name="modules[]"
            value={m.key}
            label={m.name}
            description={m.requires.length > 0 ? `${m.description}. Requires ${m.requires.join(", ")}.` : m.description}
            defaultChecked={selected.includes(m.key)}
          />
        ))}
      </div>
    </div>
  );
}

export function CreatePlanDialog({ modules }: { modules: ModuleOption[] }) {
  return (
    <FormDialog
      title="New plan"
      description="Plans decide which optional modules an organisation can use, how many clubs it can have, and how many staff accounts per role each club can have."
      wide
      trigger={
        <>
          <Plus className="h-4 w-4" /> New plan
        </>
      }
    >
      {(close) => (
        <ActionForm action={createPlanAction} successMessage="Plan created" onSuccess={close}>
          <Field label="Name" name="name" required>
            <TextInput name="name" placeholder="Standard" required />
          </Field>
          <Field label="Description" name="description">
            <TextArea name="description" rows={2} />
          </Field>
          <LimitAndPriceFields />
          <ModuleCheckboxes modules={modules} selected={[]} />
          <SeatLimitFields limits={{}} />
          <SubmitButton className="w-full">Create plan</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function EditPlanDialog({ plan, modules }: { plan: PlanValues; modules: ModuleOption[] }) {
  return (
    <FormDialog
      title={`Edit ${plan.name}`}
      description="Changes apply to every organisation on this plan on their next request."
      wide
      variant="secondary"
      size="sm"
      trigger={
        <>
          <Pencil className="h-3.5 w-3.5" /> Edit
        </>
      }
    >
      {(close) => (
        <ActionForm action={updatePlanAction} successMessage="Plan updated" onSuccess={close}>
          <input type="hidden" name="id" value={plan.id} />
          <Field label="Name" name="name" required>
            <TextInput name="name" defaultValue={plan.name} required />
          </Field>
          <Field label="Description" name="description">
            <TextArea name="description" rows={2} defaultValue={plan.description ?? ""} />
          </Field>
          <LimitAndPriceFields plan={plan} />
          <ModuleCheckboxes modules={modules} selected={plan.modules} />
          <SeatLimitFields limits={plan.seatLimits} />
          <CheckboxCard
            name="isActive"
            value="on"
            label="Available for new assignments"
            description="Untick to retire the plan: it stays on organisations that already have it, but cannot be given to others."
            defaultChecked={plan.isActive}
          />
          <p className="text-xs text-zinc-500">A lower club or admin limit is refused while an organisation on this plan already has more.</p>
          <SubmitButton className="w-full">Save plan</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

/** Starts a new plan from this one (same modules, limits and price). */
export function ClonePlanDialog({ id, name }: { id: string; name: string }) {
  return (
    <FormDialog
      title={`Copy ${name}`}
      description="Creates a new plan with the same modules, limits and price. Organisations stay on their current plan."
      variant="ghost"
      size="sm"
      trigger={
        <>
          <Copy className="h-3.5 w-3.5" /> Copy
        </>
      }
    >
      {(close) => (
        <ActionForm action={clonePlanAction} successMessage="Plan copied" onSuccess={close}>
          <input type="hidden" name="id" value={id} />
          <Field label="New plan name" name="name" required>
            <TextInput name="name" defaultValue={`${name} (copy)`.slice(0, 100)} required autoFocus />
          </Field>
          <SubmitButton className="w-full">Create copy</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}
