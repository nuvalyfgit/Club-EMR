"use client";

// The member's phone screens: enter mobile, register, wait for approval,
// and the status card with check-in / check-out.
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, Clock, LogIn, LogOut } from "lucide-react";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextInput } from "@/components/app/form";
import { cn } from "@/lib/utils";
import {
  forgetThisPhoneAction,
  identifyMemberAction,
  memberCheckInAction,
  memberCheckOutAction,
  registerMemberAction,
  resubmitRegistrationAction,
  type IdentifyResult,
} from "@/features/member/member.actions";

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-3xl border border-white/60 bg-white/95 p-6 shadow-xl backdrop-blur-xl sm:p-8 dark:border-zinc-800 dark:bg-zinc-900/95", className)}>{children}</div>;
}

export function StartAgain({ qrToken, label = "Not you? Start again" }: { qrToken: string; label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await forgetThisPhoneAction({ qrToken });
          router.refresh();
        })
      }
      className="mx-auto block text-sm text-zinc-500 underline-offset-4 hover:underline"
    >
      {label}
    </button>
  );
}

export type RegisterRules = { ageRequired: boolean; weightRequired: boolean; siteCode: boolean };
export type Notice = { version: number; text: string };

const SEX = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
];

export function IdentifyView({ qrToken, rules, notice }: { qrToken: string; rules: RegisterRules; notice: Notice }) {
  const router = useRouter();
  const [step, setStep] = useState<IdentifyResult | null>(null);
  const [mobile, setMobile] = useState("");

  if (step?.next === "register") {
    return (
      <Card>
        <button type="button" onClick={() => setStep(null)} className="mb-4 inline-flex items-center gap-1 text-sm text-zinc-500 hover:underline">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Join the club</h2>
        <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">We didn&apos;t find this number. Fill in a few details and reception will confirm your membership.</p>
        <RegisterForm qrToken={qrToken} rules={rules} notice={notice} mobile={mobile} onDone={() => router.refresh()} />
      </Card>
    );
  }

  if (step?.next === "choose") {
    return (
      <Card>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Who is checking in?</h2>
        <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">More than one member uses this number.</p>
        <ul className="space-y-2">
          {step.options.map((o) => (
            <li key={o.id}>
              <ActionForm action={identifyMemberAction} refresh={false} onSuccess={() => router.refresh()}>
                <input type="hidden" name="qrToken" value={qrToken} />
                <input type="hidden" name="mobile" value={mobile} />
                <input type="hidden" name="memberId" value={o.id} />
                <SubmitButton variant="secondary" className="w-full justify-start">
                  {o.name}
                </SubmitButton>
              </ActionForm>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setStep(null)} className="mt-6 text-sm text-zinc-500 hover:underline">
          Use another number
        </button>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Welcome</h2>
      <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">Enter your mobile number to check in, or to join the club.</p>
      <ActionForm
        action={async (fd: FormData) => {
          setMobile(String(fd.get("mobile") ?? ""));
          return identifyMemberAction(fd);
        }}
        refresh={false}
        onSuccess={(r) => (r.next === "status" ? router.refresh() : setStep(r))}
      >
        <input type="hidden" name="qrToken" value={qrToken} />
        <Field label="Mobile number" name="mobile" required>
          <TextInput name="mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" className="h-12 text-lg" autoFocus />
        </Field>
        <SubmitButton size="lg" className="w-full">
          Continue
        </SubmitButton>
      </ActionForm>
    </Card>
  );
}

export function RegisterForm({
  qrToken,
  rules,
  notice,
  mobile,
  initial,
  correction = false,
  onDone,
}: {
  qrToken: string;
  rules: RegisterRules;
  notice: Notice;
  mobile: string;
  initial?: { fullName: string; age: number | null; weightKg: string | null; heightCm: string | null; sex: string | null; email: string | null };
  correction?: boolean;
  onDone: () => void;
}) {
  return (
    <ActionForm action={correction ? resubmitRegistrationAction : registerMemberAction} refresh={false} onSuccess={onDone}>
      <input type="hidden" name="qrToken" value={qrToken} />
      {!correction && <input type="hidden" name="noticeVersion" value={notice.version} />}
      <Field label="Full name" name="fullName" required>
        <TextInput name="fullName" autoComplete="name" maxLength={100} defaultValue={initial?.fullName} />
      </Field>
      <Field label="Mobile number" name="mobile" required>
        <TextInput name="mobile" type="tel" inputMode="tel" defaultValue={mobile} />
      </Field>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Age" name="age" required={rules.ageRequired}>
          <TextInput name="age" inputMode="numeric" defaultValue={initial?.age ?? ""} />
        </Field>
        <Field label="Weight (kg)" name="weightKg" required={rules.weightRequired}>
          <TextInput name="weightKg" inputMode="decimal" defaultValue={initial?.weightKg ? Number(initial.weightKg) : ""} />
        </Field>
        <Field label="Height (cm)" name="heightCm">
          <TextInput name="heightCm" inputMode="decimal" defaultValue={initial?.heightCm ? Number(initial.heightCm) : ""} />
        </Field>
        <Field label="Sex" name="sex">
          <SelectInput name="sex" options={SEX} placeholder="Prefer not to say" defaultValue={initial?.sex ?? ""} />
        </Field>
      </div>
      <Field label="Email (optional)" name="email">
        <TextInput name="email" type="email" autoComplete="email" defaultValue={initial?.email ?? ""} />
      </Field>
      {!correction && (
        <>
          {rules.siteCode && (
            <Field label="Code shown at reception" name="siteCode" required>
              <TextInput name="siteCode" inputMode="numeric" maxLength={4} className="h-12 text-center font-mono text-2xl tracking-[0.4em]" />
            </Field>
          )}
          <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-xl bg-zinc-50 px-4 py-3 text-xs leading-relaxed text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">{notice.text}</div>
          <Field label="" name="consent">
            <CheckboxCard name="consent" value="on" label="I agree" description="To the club recording these details as described above." />
          </Field>
        </>
      )}
      <SubmitButton size="lg" className="w-full">
        {correction ? "Send again" : "Send to reception"}
      </SubmitButton>
    </ActionForm>
  );
}

export type StatusData = {
  firstName: string;
  memberCode: string;
  inside: boolean;
  insideSince: string | null;
  packageName: string | null;
  visitsLeft: number | null;
  validUntil: string | null;
  /** Set when the package has not started yet. */
  startsOn: string | null;
  alerts: string[];
  requireCode: boolean;
  reconsentText: string | null;
};

export function StatusView({ qrToken, status }: { qrToken: string; status: StatusData }) {
  const router = useRouter();
  const [done, setDone] = useState<string | null>(null);
  const action = status.inside ? memberCheckOutAction : memberCheckInAction;

  return (
    <div className="space-y-5">
      <Card>
        <p className="text-sm text-zinc-500">Hello,</p>
        <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white">{status.firstName}</h2>
        <p className="font-mono text-xs text-zinc-500">{status.memberCode}</p>

        <div className={cn("mt-5 flex items-center gap-3 rounded-2xl px-4 py-3", status.inside ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-zinc-50 text-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300")}>
          {status.inside ? <CheckCircle2 className="h-5 w-5" /> : <Clock className="h-5 w-5" />}
          <span className="text-sm font-medium">{status.inside ? `Checked in since ${status.insideSince}` : "Not checked in"}</span>
        </div>

        {done && <p className="mt-4 rounded-2xl bg-(--accent-soft) px-4 py-3 text-sm font-medium text-(--accent-text)">{done}</p>}

        <ActionForm
          action={action}
          refresh={false}
          resetOnSuccess
          onSuccess={(r) => {
            setDone(r.message);
            toast.success(r.message);
            router.refresh();
          }}
          className="mt-6"
        >
          <input type="hidden" name="qrToken" value={qrToken} />
          {status.requireCode && (
            <Field label="Code shown at reception" name="code" required>
              <TextInput name="code" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="one-time-code" placeholder="0000" className="h-14 text-center font-mono text-3xl tracking-[0.5em]" />
            </Field>
          )}
          {!status.inside && status.reconsentText && (
            <div className="space-y-2">
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">Please read the club&apos;s notice</p>
              <div className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl bg-zinc-50 px-4 py-3 text-xs text-zinc-600 dark:bg-zinc-800/60 dark:text-zinc-400">{status.reconsentText}</div>
              <Field label="" name="reconsent">
                <CheckboxCard name="reconsent" value="on" label="I agree to this notice" />
              </Field>
            </div>
          )}
          <SubmitButton size="lg" className="w-full" pendingLabel={status.inside ? "Checking out…" : "Checking in…"}>
            {status.inside ? (
              <>
                <LogOut className="h-5 w-5" /> Check out
              </>
            ) : (
              <>
                <LogIn className="h-5 w-5" /> Check in
              </>
            )}
          </SubmitButton>
        </ActionForm>
      </Card>

      <Card>
        <h3 className="text-sm font-semibold uppercase tracking-wider text-zinc-500">Your package</h3>
        {status.packageName ? (
          <div className="mt-3 flex items-end justify-between gap-4">
            <div>
              <p className="text-lg font-semibold text-zinc-900 dark:text-white">{status.packageName}</p>
              {status.startsOn ? (
                <p className="text-sm text-zinc-500">
                  Starts on {status.startsOn}
                  {status.validUntil ? `, valid until ${status.validUntil}` : ""}
                </p>
              ) : (
                status.validUntil && <p className="text-sm text-zinc-500">Valid until {status.validUntil}</p>
              )}
            </div>
            <div className="text-right">
              <p className="text-4xl font-bold text-zinc-900 dark:text-white">{status.visitsLeft}</p>
              <p className="text-xs text-zinc-500">visits left</p>
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">No active package. Please see reception.</p>
        )}
        {status.alerts.length > 0 && (
          <ul className="mt-4 space-y-1">
            {status.alerts.map((a) => (
              <li key={a} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                {a}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <StartAgain qrToken={qrToken} />
    </div>
  );
}

export function WaitingView({ qrToken, name, status, note, reason, rules, notice, initial, mobile }: {
  qrToken: string;
  name: string;
  status: string;
  note: string | null;
  reason: string | null;
  rules: RegisterRules;
  notice: Notice;
  initial: { fullName: string; age: number | null; weightKg: string | null; heightCm: string | null; sex: string | null; email: string | null };
  mobile: string;
}) {
  const router = useRouter();
  if (status === "correction_requested") {
    return (
      <div className="space-y-5">
        <Card>
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Please check your details</h2>
          <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">Reception says: {note}</p>
          <div className="mt-6">
            <RegisterForm qrToken={qrToken} rules={rules} notice={notice} mobile={mobile} initial={initial} correction onDone={() => router.refresh()} />
          </div>
        </Card>
        <StartAgain qrToken={qrToken} label="Cancel and start again" />
      </div>
    );
  }
  if (status === "rejected" || status === "withdrawn") {
    return (
      <div className="space-y-5">
        <Card className="text-center">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Request not accepted</h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{reason ? `Reception says: ${reason}` : "Please speak to reception."}</p>
        </Card>
        <StartAgain qrToken={qrToken} label="Start again" />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <Card className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-(--accent-soft)">
          <Clock className="h-8 w-8 animate-pulse text-(--accent-text)" />
        </div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">Thanks, {name}!</h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">Reception has your details. This page updates by itself as soon as they confirm your membership.</p>
      </Card>
      <StartAgain qrToken={qrToken} label="Cancel and start again" />
    </div>
  );
}
