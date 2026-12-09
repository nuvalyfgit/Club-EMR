"use client";

import { Pencil, Plus } from "lucide-react";
import { ActionForm, Field, SelectInput, SubmitButton, TextInput } from "@/components/app/form";
import { ConfirmAction, FormDialog } from "@/components/app/dialogs";
import { MEASUREMENTS, MEASUREMENT_KEYS } from "@/features/nutrition/nutrition-rules";
import { retireRangeBandAction, saveRangeAction } from "@/features/admin/org-admin.actions";

export type RangeValues = { measurement: string; sex: string; ageMin: number; ageMax: number; low: string | null; high: string | null; veryHigh: string | null };

const SEX = [
  { value: "any", label: "Everyone" },
  { value: "male", label: "Men" },
  { value: "female", label: "Women" },
];

export function RangeDialog({ clubIds, values, target }: { clubIds: string[]; values?: RangeValues; target: string }) {
  const editing = Boolean(values);
  return (
    <FormDialog
      trigger={editing ? <Pencil className="h-4 w-4" /> : <><Plus className="h-4 w-4" /> Add range</>}
      variant={editing ? "ghost" : "primary"}
      size={editing ? "sm" : "md"}
      title={editing ? "Change range" : "Add a range"}
      description={`Saved for ${target}. Reports already made keep the range they used; new assessments use this one.`}
    >
      {(close) => (
        <ActionForm action={saveRangeAction} successMessage="Range saved" onSuccess={close}>
          {clubIds.map((id) => <input key={id} type="hidden" name="clubIds[]" value={id} />)}
          {editing ? (
            <>
              <input type="hidden" name="measurement" value={values!.measurement} />
              <input type="hidden" name="sex" value={values!.sex} />
              <input type="hidden" name="ageMin" value={values!.ageMin} />
              <input type="hidden" name="ageMax" value={values!.ageMax} />
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                {MEASUREMENTS[values!.measurement as keyof typeof MEASUREMENTS]?.label ?? values!.measurement} · {SEX.find((s) => s.value === values!.sex)?.label} · ages {values!.ageMin}–{values!.ageMax}
              </p>
            </>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Measurement" name="measurement" required>
                <SelectInput name="measurement" options={MEASUREMENT_KEYS.filter((k) => k !== "weightKg").map((k) => ({ value: k, label: `${MEASUREMENTS[k].label} (${MEASUREMENTS[k].unit})` }))} />
              </Field>
              <Field label="For" name="sex" required>
                <SelectInput name="sex" options={SEX} defaultValue="any" />
              </Field>
              <Field label="From age" name="ageMin" required>
                <TextInput name="ageMin" type="number" min={0} max={150} defaultValue={18} required />
              </Field>
              <Field label="To age" name="ageMax" required>
                <TextInput name="ageMax" type="number" min={0} max={150} defaultValue={120} required />
              </Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Low below" name="low" hint="Under this is Low.">
              <TextInput name="low" inputMode="decimal" defaultValue={values?.low ?? ""} />
            </Field>
            <Field label="High from" name="high" hint="From this is High.">
              <TextInput name="high" inputMode="decimal" defaultValue={values?.high ?? ""} />
            </Field>
            <Field label="Very high from" name="veryHigh" hint="Optional.">
              <TextInput name="veryHigh" inputMode="decimal" defaultValue={values?.veryHigh ?? ""} />
            </Field>
          </div>
          <Field label="Source" name="source" hint="Where the numbers come from, e.g. WHO, device manual.">
            <TextInput name="source" maxLength={200} />
          </Field>
          <SubmitButton pendingLabel="Saving...">Save range</SubmitButton>
        </ActionForm>
      )}
    </FormDialog>
  );
}

export function RetireRangeButton({ clubIds, values, target }: { clubIds: string[]; values: RangeValues; target: string }) {
  return (
    <ConfirmAction
      action={retireRangeBandAction}
      input={{ clubIds, measurement: values.measurement, sex: values.sex, ageMin: values.ageMin, ageMax: values.ageMax }}
      trigger="Remove"
      title="Remove this range?"
      description={`For ${target}. New assessments will show this measurement as "Not assessed" for this group until a range is added. Past reports are unchanged.`}
      confirmLabel="Remove"
      successMessage="Range removed"
      destructive
    />
  );
}
