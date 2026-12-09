"use client";

// The second sign-in step, shown once the password is accepted on an account
// with two-step sign-in on. Six digits submit the form on their own, so the
// usual case is: open the app, type the code, done.
import { Field, TextInput } from "@/components/app/form";

export function TwoStepCodeField() {
  return (
    <div className="space-y-3">
      <Field label="Code from your authenticator app" name="code" hint="6 digits, or one of your recovery codes">
        <TextInput
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={20}
          autoFocus
          required
          className="text-center font-mono text-lg tracking-[0.3em]"
          onChange={(e) => {
            const digits = e.currentTarget.value.replace(/\s/g, "");
            if (/^\d{6}$/.test(digits)) e.currentTarget.form?.requestSubmit();
          }}
        />
      </Field>
      <label className="flex items-start gap-2 text-sm text-zinc-700 dark:text-zinc-300">
        <input type="checkbox" name="remember" value="on" defaultChecked className="mt-0.5 h-4 w-4 accent-(--accent)" />
        <span>
          Don&rsquo;t ask again on this computer today
          <span className="block text-xs text-zinc-500 dark:text-zinc-400">Until midnight. Untick on a computer other people use.</span>
        </span>
      </label>
    </div>
  );
}
