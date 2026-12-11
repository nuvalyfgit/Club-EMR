"use client";

import { useRouter } from "next/navigation";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { verifyReportAction } from "@/features/member/report.actions";

export function VerifyForm({ token, label, button }: { token: string; label: string; button: string }) {
  const router = useRouter();
  return (
    <ActionForm action={verifyReportAction} refresh={false} onSuccess={() => router.refresh()}>
      <input type="hidden" name="token" value={token} />
      <Field label={label} name="last4" required>
        <TextInput name="last4" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="off" className="h-14 text-center font-mono text-3xl tracking-[0.5em]" autoFocus />
      </Field>
      <SubmitButton size="lg" className="w-full">
        {button}
      </SubmitButton>
    </ActionForm>
  );
}
