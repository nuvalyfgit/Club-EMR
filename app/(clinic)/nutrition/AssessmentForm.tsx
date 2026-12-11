"use client";

// Assessment entry: core measurements first, device readings grouped and
// optional. BMI and BMR preview as you type (the server recomputes them).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { correctAssessmentAction, recordAssessmentAction } from "@/features/club/nutrition.actions";

type Values = Partial<Record<string, string | number | null>>;

const DEVICE_FIELDS: { name: string; label: string; unit: string }[] = [
  { name: "bodyFatPct", label: "Body fat", unit: "%" },
  { name: "visceralFat", label: "Visceral fat", unit: "level" },
  { name: "muscleMassKg", label: "Muscle mass", unit: "kg" },
  { name: "skeletalMusclePct", label: "Skeletal muscle", unit: "%" },
  { name: "bodyWaterPct", label: "Body water", unit: "%" },
  { name: "boneMassKg", label: "Bone mass", unit: "kg" },
  { name: "metabolicAge", label: "Metabolic age", unit: "years" },
  { name: "deviceBmr", label: "Device BMR", unit: "kcal" },
  { name: "waistCm", label: "Waist", unit: "cm" },
  { name: "tsfMm", label: "Triceps skinfold", unit: "mm" },
];

function preview(sex: string, age: number | null, h: number, w: number, bmrMinAge: number) {
  if (!(h > 0 && w > 0)) return null;
  const bmi = Math.round((w / (h / 100) ** 2) * 10) / 10;
  const bmr = age !== null && age >= bmrMinAge && (sex === "male" || sex === "female") ? Math.round(10 * w + 6.25 * h - 5 * age + (sex === "male" ? 5 : -161)) : null;
  return { bmi, bmr };
}

function DeviceFields({ initial }: { initial?: Values }) {
  return (
    <fieldset className="rounded-2xl border border-zinc-200 p-5 dark:border-zinc-800">
      <legend className="px-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Device readings (optional)</legend>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {DEVICE_FIELDS.map((f) => (
          <Field key={f.name} label={`${f.label} (${f.unit})`} name={f.name}>
            <TextInput name={f.name} inputMode="decimal" defaultValue={initial?.[f.name] ?? ""} />
          </Field>
        ))}
      </div>
    </fieldset>
  );
}

export function AssessmentForm({
  memberId,
  today,
  defaultSex,
  age,
  defaultHeight,
  needsConsent,
  consentText,
  devices,
  bmrMinAge,
}: {
  memberId: string;
  today: string;
  defaultSex: string | null;
  age: number | null;
  defaultHeight: string | null;
  needsConsent: boolean;
  consentText: string;
  devices: string[];
  bmrMinAge: number;
}) {
  const router = useRouter();
  const [sex, setSex] = useState(defaultSex === "male" || defaultSex === "female" ? defaultSex : "");
  const [height, setHeight] = useState(defaultHeight ? String(Number(defaultHeight)) : "");
  const [weight, setWeight] = useState("");
  // No age on record: asked here and saved on the member (UI-14).
  const [typedAge, setTypedAge] = useState("");
  const ageUsed = age ?? (Number(typedAge) > 0 ? Number(typedAge) : null);
  const p = preview(sex, ageUsed, Number(height), Number(weight), bmrMinAge);

  return (
    <ActionForm action={recordAssessmentAction} refresh={false} successMessage="Assessment saved" onSuccess={(d) => router.push(`/nutrition/${d.id}`)}>
      <input type="hidden" name="memberId" value={memberId} />
      {age === null && (
        <Field label="Age (years)" name="ageYears" required hint="Not on the member's profile yet. Saved there too; the reference ranges depend on it.">
          <TextInput name="ageYears" inputMode="numeric" value={typedAge} onChange={(e) => setTypedAge(e.target.value)} className="sm:w-40" />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Date" name="assessedOn" required>
          <TextInput name="assessedOn" type="date" defaultValue={today} max={today} />
        </Field>
        <Field label="Sex" name="sex" required hint="Used to pick the reference ranges.">
          <SelectInput name="sex" value={sex} onChange={(e) => setSex(e.target.value)} placeholder="Choose" options={[{ value: "female", label: "Female" }, { value: "male", label: "Male" }]} />
        </Field>
        <Field label="Height (cm)" name="heightCm" required>
          <TextInput name="heightCm" inputMode="decimal" value={height} onChange={(e) => setHeight(e.target.value)} />
        </Field>
        <Field label="Weight (kg)" name="weightKg" required>
          <TextInput name="weightKg" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} autoFocus />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl bg-(--accent-soft) px-4 py-3">
          <p className="text-xs font-medium text-(--accent-text)">BMI</p>
          <p className="text-2xl font-bold text-zinc-900 dark:text-white">{p ? p.bmi : "—"}</p>
        </div>
        <div className="rounded-2xl bg-(--accent-soft) px-4 py-3">
          <p className="text-xs font-medium text-(--accent-text)">BMR estimate (Mifflin–St Jeor)</p>
          <p className="text-2xl font-bold text-zinc-900 dark:text-white">{p?.bmr ? `${p.bmr.toLocaleString()} kcal` : "—"}</p>
        </div>
        <div className="rounded-2xl bg-zinc-50 px-4 py-3 dark:bg-zinc-800/60">
          <p className="text-xs font-medium text-zinc-500">Age used</p>
          <p className="text-2xl font-bold text-zinc-900 dark:text-white">{ageUsed ?? "—"}</p>
        </div>
      </div>

      <DeviceFields />

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Device used" name="deviceModel">
          {devices.length ? <SelectInput name="deviceModel" placeholder="Not recorded" options={devices.map((d) => ({ value: d, label: d }))} /> : <TextInput name="deviceModel" maxLength={80} />}
        </Field>
        <Field label="Goals" name="goals">
          <TextInput name="goals" maxLength={500} placeholder="e.g. Lose 5 kg in 3 months" />
        </Field>
      </div>
      <Field label="Observations" name="observations">
        <TextArea name="observations" maxLength={4000} />
      </Field>
      <Field label="Recommendations" name="recommendations">
        <TextArea name="recommendations" maxLength={4000} />
      </Field>

      {needsConsent && (
        <div className="space-y-2">
          <p className="whitespace-pre-wrap rounded-xl bg-zinc-50 px-4 py-3 text-xs text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">{consentText}</p>
          <CheckboxCard name="consentNow" value="on" label="The member agrees to this assessment" description="Recorded with your name and the time." />
        </div>
      )}

      <div className="flex justify-end">
        <SubmitButton>Save assessment</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function CorrectionForm({ assessmentId, initial, onDone }: { assessmentId: string; initial: Values; onDone: () => void }) {
  return (
    <ActionForm action={correctAssessmentAction} successMessage="Assessment corrected" onSuccess={onDone}>
      <input type="hidden" name="assessmentId" value={assessmentId} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Height (cm)" name="heightCm" required>
          <TextInput name="heightCm" inputMode="decimal" defaultValue={initial.heightCm ?? ""} />
        </Field>
        <Field label="Weight (kg)" name="weightKg" required>
          <TextInput name="weightKg" inputMode="decimal" defaultValue={initial.weightKg ?? ""} />
        </Field>
      </div>
      <DeviceFields initial={initial} />
      <Field label="Observations" name="observations">
        <TextArea name="observations" defaultValue={String(initial.observations ?? "")} maxLength={4000} />
      </Field>
      <Field label="Recommendations" name="recommendations">
        <TextArea name="recommendations" defaultValue={String(initial.recommendations ?? "")} maxLength={4000} />
      </Field>
      <Field label="Why the correction?" name="reason" required>
        <TextInput name="reason" maxLength={300} placeholder="e.g. Weight typed wrongly" />
      </Field>
      <div className="flex justify-end">
        <SubmitButton>Save correction</SubmitButton>
      </div>
    </ActionForm>
  );
}
