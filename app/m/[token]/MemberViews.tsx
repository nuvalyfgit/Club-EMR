"use client";

// The member's phone screens: enter mobile, confirm it is them (or type the
// reception code), register, wait for approval, and the status card with
// check-in / check-out, package, dues and history. All text comes from the
// member's language (lib/i18n/member.ts).
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowLeft, CheckCircle2, ChevronDown, Clock, FileText, LogIn, LogOut, MessageCircle, RefreshCw, UserPlus, Users } from "lucide-react";
import { ActionForm, CheckboxCard, Field, SelectInput, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { HEARD_FROM, HEARD_FROM_LABELS } from "@/features/members/heard-from";
import { buttonClass } from "@/components/app/buttons";
import { fmt, LANGS, type Lang, type MemberText } from "@/lib/i18n/member";
import { cn } from "@/lib/utils";
import { HEALTH_FLAGS } from "@/features/member/health-flags";
import { ageFromDob } from "@/features/member/member-status";
import type { StatusData } from "@/features/member/member-page";
import {
  chooseRememberedAction,
  confirmAndCheckInAction,
  forgetThisPhoneAction,
  identifyMemberAction,
  memberCheckInAction,
  memberCheckOutAction,
  registerMemberAction,
  requestRenewalAction,
  resubmitRegistrationAction,
  setLanguageAction,
  switchMemberAction,
  type IdentifyResult,
  type VisitResult,
} from "@/features/member/member.actions";

/** Secondary links on the member pages: at least 44 px tall to tap (MB-19). */
const smallLink = "inline-flex min-h-11 items-center justify-center gap-1 px-2 text-sm text-zinc-500 underline-offset-4 hover:underline";

export function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm sm:p-8 dark:border-zinc-800 dark:bg-zinc-900", className)}>{children}</div>;
}

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      const result = await fn();
      if (!result.ok && result.error) toast.error(result.error);
      router.refresh();
    });
  return { pending, run };
}

export function LanguageToggle({ qrToken, lang, label }: { qrToken?: string; lang: Lang; label: string }) {
  const { pending, run } = useRun();
  return (
    <div role="group" aria-label={label} className="flex rounded-2xl border border-zinc-200 bg-white p-0.5 dark:border-zinc-800 dark:bg-zinc-900">
      {LANGS.map((l) => (
        <button
          key={l.value}
          type="button"
          lang={l.value}
          disabled={pending || l.value === lang}
          aria-pressed={l.value === lang}
          onClick={() => run(() => setLanguageAction({ qrToken, lang: l.value }))}
          className={cn("min-h-10 min-w-11 rounded-xl px-3 text-sm", l.value === lang ? "bg-(--accent-soft) font-semibold text-(--accent-text)" : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800")}
        >
          {l.label}
        </button>
      ))}
    </div>
  );
}

export function StartAgain({ qrToken, label }: { qrToken: string; label: string }) {
  const { pending, run } = useRun();
  return (
    <button type="button" disabled={pending} onClick={() => run(() => forgetThisPhoneAction({ qrToken }))} className={cn(smallLink, "mx-auto flex")}>
      {label}
    </button>
  );
}

export type RegisterRules = {
  ageRequired: boolean;
  weightRequired: boolean;
  siteCode: boolean;
  ageMin: number;
  askDob: boolean;
  askEmergency: boolean;
  askHealth: boolean;
  askReferredBy: boolean;
};
export type Notice = { version: number; text: string };

/** What the identify step and the registration form need. */
export type JoinProps = { qrToken: string; rules: RegisterRules; notice: Notice; t: MemberText; lang: Lang; today: string };

function BackButton({ onClick, t }: { onClick: () => void; t: MemberText }) {
  return (
    <button type="button" onClick={onClick} className={cn(smallLink, "mb-2 -ml-2 px-2")}>
      <ArrowLeft className="h-4 w-4" aria-hidden /> {t.back}
    </button>
  );
}

function VisitMessage({ result, t }: { result: VisitResult; t: MemberText }) {
  return (
    <div className="mt-4 space-y-2" role="status" aria-live="polite">
      <p className="rounded-2xl bg-(--accent-soft) px-4 py-3 text-sm font-medium text-(--accent-text)">{result.message}</p>
      {result.note && <p className="rounded-2xl border border-(--accent-soft-border) px-4 py-3 text-sm text-zinc-700 dark:text-zinc-300">{result.note}</p>}
      {result.warning && <p className="rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{result.warning}</p>}
      {result.summary && (
        <div className="rounded-2xl border border-zinc-200 px-4 py-3 text-sm dark:border-zinc-800">
          <p className="mb-2 font-semibold text-zinc-900 dark:text-white">{t.summaryTitle}</p>
          <dl className="grid grid-cols-3 gap-2 text-center">
            <div>
              <dt className="text-xs text-zinc-500">{t.summaryIn}</dt>
              <dd className="font-medium">{result.summary.checkedIn}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">{t.summaryOut}</dt>
              <dd className="font-medium">{result.summary.checkedOut}</dd>
            </div>
            <div>
              <dt className="text-xs text-zinc-500">{t.summaryTime}</dt>
              <dd className="font-medium">{result.summary.duration ?? "—"}</dd>
            </div>
          </dl>
          {result.summary.visits && <p className="mt-3 text-zinc-700 dark:text-zinc-300">{result.summary.visits}</p>}
          {result.summary.validUntil && <p className="text-zinc-500">{result.summary.validUntil}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * The consent tick, with the notice itself one tap away ("Read the notice")
 * rather than a grey block of text in the middle of the form.
 */
/**
 * An optional part of a form, folded until the person opens it, so the form
 * looks as short as what is actually required. Its fields still submit when
 * closed. Opened once, it stays open.
 */
function Optional({ title, open, children }: { title: string; open: boolean; children: React.ReactNode }) {
  return (
    <details className="group rounded-2xl border border-zinc-200 px-4 dark:border-zinc-800" open={open || undefined}>
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-zinc-900 dark:text-white [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="h-4 w-4 text-zinc-400 transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="space-y-3 pb-4">{children}</div>
    </details>
  );
}

function NoticeAgreement({ text, name, label, description, readLabel }: { text: string; name: string; label: string; description?: string; readLabel: string }) {
  return (
    <div className="space-y-1">
      <Field label="" name={name}>
        <CheckboxCard name={name} value="on" label={label} description={description} />
      </Field>
      <details className="group">
        <summary className={cn(smallLink, "-ml-2 cursor-pointer list-none text-(--accent-text) [&::-webkit-details-marker]:hidden")}>{readLabel}</summary>
        <div className="mt-1 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-xl bg-zinc-50 px-4 py-3 text-sm leading-relaxed text-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300">{text}</div>
      </details>
    </div>
  );
}

export function IdentifyView({ join, onCancel }: { join: JoinProps; onCancel?: () => void }) {
  const { qrToken, t } = join;
  const router = useRouter();
  const [step, setStep] = useState<IdentifyResult | null>(null);
  const [mobile, setMobile] = useState("");
  const [visit, setVisit] = useState<VisitResult | null>(null);
  const onResult = (r: IdentifyResult) => (r.next === "status" ? router.refresh() : setStep(r));
  const reset = () => {
    setStep(null);
    setVisit(null);
  };

  if (step?.next === "register") {
    return (
      <Card>
        <BackButton onClick={reset} t={t} />
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.joinTitle}</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.joinText}</p>
        <p className="mb-6 mt-2 text-xs text-zinc-500">{t.changedNumber}</p>
        <RegisterForm join={join} mobile={mobile} onDone={() => router.refresh()} />
      </Card>
    );
  }

  if (step?.next === "waiting") {
    return (
      <Card className="text-center">
        <Clock className="mx-auto mb-3 h-8 w-8 text-(--accent-text)" aria-hidden />
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.waitingFoundTitle}</h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{fmt(t.waitingFoundText, { name: step.name })}</p>
        <button type="button" onClick={reset} className={cn(smallLink, "mt-4")}>
          {t.useAnother}
        </button>
      </Card>
    );
  }

  if (step?.next === "elsewhere") {
    return (
      <Card className="text-center">
        <Users className="mx-auto mb-3 h-8 w-8 text-(--accent-text)" aria-hidden />
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.elsewhereTitle}</h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{fmt(t.elsewhereText, { club: step.club })}</p>
        <button type="button" onClick={() => setStep({ next: "register", mobile: step.mobile })} className={cn(smallLink, "mt-4")}>
          {t.elsewhereJoin}
        </button>
        <button type="button" onClick={reset} className={cn(smallLink, "mt-2")}>
          {t.useAnother}
        </button>
      </Card>
    );
  }

  if (step?.next === "choose") {
    return (
      <Card>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.chooseTitle}</h2>
        <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.chooseText}</p>
        <ul className="space-y-2">
          {step.options.map((o) => (
            <li key={o.id}>
              <ActionForm action={identifyMemberAction} refresh={false} onSuccess={onResult}>
                <input type="hidden" name="qrToken" value={qrToken} />
                <input type="hidden" name="mobile" value={mobile} />
                <input type="hidden" name="memberId" value={o.id} />
                <SubmitButton variant="secondary" size="lg" className="w-full justify-start">
                  {o.name}
                </SubmitButton>
              </ActionForm>
            </li>
          ))}
        </ul>
        <button type="button" onClick={reset} className={cn(smallLink, "mt-4")}>
          {t.useAnother}
        </button>
      </Card>
    );
  }

  if (step?.next === "code") {
    return (
      <Card>
        <BackButton onClick={reset} t={t} />
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.codeTitle}</h2>
        <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.codeText}</p>
        <p className="mb-6 mt-3 text-lg font-semibold text-zinc-900 dark:text-white">{step.name}</p>
        <ActionForm action={identifyMemberAction} refresh={false} onSuccess={onResult}>
          <input type="hidden" name="qrToken" value={qrToken} />
          <input type="hidden" name="mobile" value={mobile} />
          <input type="hidden" name="memberId" value={step.memberId} />
          <Field label={t.codeLabel} name="code" required>
            <TextInput name="code" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="one-time-code" placeholder="0000" className="h-14 text-center font-mono text-3xl tracking-[0.5em]" autoFocus />
          </Field>
          <SubmitButton size="lg" className="w-full">
            {t.codeButton}
          </SubmitButton>
        </ActionForm>
      </Card>
    );
  }

  if (step?.next === "confirm") {
    return (
      <Card>
        <BackButton onClick={reset} t={t} />
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.confirmTitle}</h2>
        <p className="mt-3 text-2xl font-semibold text-zinc-900 dark:text-white">{step.name}</p>
        <p className="mb-6 mt-2 text-sm text-zinc-600 dark:text-zinc-400">{t.confirmText}</p>
        {visit && <VisitMessage result={visit} t={t} />}
        <ActionForm
          action={confirmAndCheckInAction}
          refresh={false}
          onSuccess={(r) => {
            setVisit(r);
            toast.success(r.message);
            router.refresh();
          }}
          className="mt-4"
        >
          <input type="hidden" name="qrToken" value={qrToken} />
          <input type="hidden" name="mobile" value={mobile} />
          <input type="hidden" name="memberId" value={step.memberId} />
          {step.reconsent && (
            <>
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">{t.readNotice}</p>
              <NoticeAgreement text={step.reconsent.text} name="reconsent" label={t.agreeNotice} readLabel={t.showNotice} />
            </>
          )}
          <SubmitButton size="lg" className="w-full" pendingLabel={t.checkingIn}>
            <LogIn className="h-5 w-5" aria-hidden /> {t.confirmButton}
          </SubmitButton>
        </ActionForm>
      </Card>
    );
  }

  return (
    <Card>
      {onCancel && <BackButton onClick={onCancel} t={t} />}
      <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.welcomeTitle}</h2>
      <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.welcomeText}</p>
      <ActionForm
        action={async (fd: FormData) => {
          setMobile(String(fd.get("mobile") ?? ""));
          return identifyMemberAction(fd);
        }}
        refresh={false}
        onSuccess={onResult}
      >
        <input type="hidden" name="qrToken" value={qrToken} />
        <Field label={t.mobileLabel} name="mobile" required>
          <TextInput name="mobile" type="tel" inputMode="tel" autoComplete="tel" placeholder="98765 43210" className="h-12 text-lg" autoFocus />
        </Field>
        <SubmitButton size="lg" className="w-full">
          {t.continue}
        </SubmitButton>
      </ActionForm>
      {/* XC-10: a short "How it works" for first-time members. */}
      <details className="group mt-5 text-sm text-zinc-600 dark:text-zinc-400">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium text-zinc-800 dark:text-zinc-200">
          <span aria-hidden className="transition-transform group-open:rotate-90">›</span> {t.howTitle}
        </summary>
        <ul className="mt-1 list-disc space-y-1.5 pl-5">
          <li>{t.howNew}</li>
          <li>{t.howVisit}</li>
          <li>{t.howCode}</li>
        </ul>
      </details>
    </Card>
  );
}

export type RegistrationInitial = {
  fullName: string;
  age: number | null;
  weightKg: string | null;
  heightCm: string | null;
  sex: string | null;
  email: string | null;
  dateOfBirth: string | null;
  referredBy: string | null;
  heardFrom: string | null;
  emergencyName: string | null;
  emergencyMobile: string | null;
  guardianName: string | null;
  guardianMobile: string | null;
  health: string[];
  healthNote: string | null;
};

export function RegisterForm({ join, mobile, initial, correction = false, onDone }: { join: JoinProps; mobile: string; initial?: RegistrationInitial; correction?: boolean; onDone: () => void }) {
  const { qrToken, rules, notice, t, lang, today } = join;
  const wrapper = useRef<HTMLDivElement>(null);
  const [age, setAge] = useState<string>(initial?.age !== null && initial?.age !== undefined ? String(initial.age) : "");
  const [dob, setDob] = useState<string>(initial?.dateOfBirth ?? "");
  const [heardFrom, setHeardFrom] = useState<string>(initial?.heardFrom ?? (initial?.referredBy ? "friend" : ""));
  const typedAge = age.trim() !== "" && Number.isFinite(Number(age)) ? Number(age) : dob ? ageFromDob(dob, today) : null;
  const minor = rules.ageMin < 18 && typedAge !== null && typedAge < 18;
  const sexOptions = [
    { value: "female", label: t.female },
    { value: "male", label: t.male },
    { value: "other", label: t.other },
  ];

  // MB-15: on a long form, take the member to the first field with a problem.
  const showFirstError = () =>
    setTimeout(() => {
      const el = wrapper.current?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? wrapper.current?.querySelector<HTMLElement>('[role="alert"]');
      el?.scrollIntoView({ block: "center", behavior: "smooth" });
      if (el && el.getAttribute("aria-invalid")) el.focus({ preventScroll: true });
    }, 0);

  return (
    <div ref={wrapper}>
      <ActionForm action={correction ? resubmitRegistrationAction : registerMemberAction} refresh={false} onSuccess={onDone} onError={showFirstError}>
        <input type="hidden" name="qrToken" value={qrToken} />
        {!correction && <input type="hidden" name="noticeVersion" value={notice.version} />}
        <Field label={t.fullName} name="fullName" required>
          <TextInput name="fullName" autoComplete="name" maxLength={100} defaultValue={initial?.fullName} />
        </Field>
        <Field label={t.mobileLabel} name="mobile" required>
          <TextInput name="mobile" type="tel" inputMode="tel" defaultValue={mobile} />
        </Field>
        {/* Three short numbers side by side. */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <Field label={t.age} name="age" required={rules.ageRequired && !(rules.askDob && dob)}>
            <TextInput name="age" inputMode="numeric" value={age} onChange={(e) => setAge(e.target.value)} />
          </Field>
          <Field label={t.weight} name="weightKg" required={rules.weightRequired}>
            <TextInput name="weightKg" inputMode="decimal" defaultValue={initial?.weightKg ? Number(initial.weightKg) : ""} />
          </Field>
          <Field label={t.height} name="heightCm">
            <TextInput name="heightCm" inputMode="decimal" defaultValue={initial?.heightCm ? Number(initial.heightCm) : ""} />
          </Field>
        </div>
        <Field label={t.sex} name="sex">
          <SelectInput name="sex" options={sexOptions} placeholder={t.preferNot} defaultValue={initial?.sex ?? ""} />
        </Field>
        {rules.askDob && (
          <Field label={t.dob} name="dateOfBirth" hint={t.dobHint}>
            <TextInput name="dateOfBirth" type="date" max={today} value={dob} onChange={(e) => setDob(e.target.value)} />
          </Field>
        )}
        <Field label={t.email} name="email">
          <TextInput name="email" type="email" autoComplete="email" defaultValue={initial?.email ?? ""} />
        </Field>

        {minor && (
          <fieldset className="space-y-4 rounded-2xl border border-amber-200 p-4 dark:border-amber-900">
            <legend className="px-1 text-sm font-semibold text-zinc-900 dark:text-white">{t.guardianTitle}</legend>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">{t.guardianText}</p>
            <Field label={t.guardianName} name="guardianName" required>
              <TextInput name="guardianName" maxLength={100} defaultValue={initial?.guardianName ?? ""} />
            </Field>
            <Field label={t.guardianMobile} name="guardianMobile" required>
              <TextInput name="guardianMobile" type="tel" inputMode="tel" defaultValue={initial?.guardianMobile ?? ""} />
            </Field>
            <Field label="" name="guardianConsent">
              <CheckboxCard name="guardianConsent" value="on" label={t.guardianConsent} />
            </Field>
          </fieldset>
        )}

        {rules.askEmergency && (
          <Optional title={t.emergencyTitle} open={Boolean(initial?.emergencyName || initial?.emergencyMobile)}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t.emergencyName} name="emergencyName">
                <TextInput name="emergencyName" maxLength={100} defaultValue={initial?.emergencyName ?? ""} />
              </Field>
              <Field label={t.emergencyMobile} name="emergencyMobile">
                <TextInput name="emergencyMobile" type="tel" inputMode="tel" defaultValue={initial?.emergencyMobile ?? ""} />
              </Field>
            </div>
          </Optional>
        )}

        {rules.askHealth && (
          <Optional title={t.healthTitle} open={Boolean(initial?.health.length || initial?.healthNote)}>
            <p className="text-xs text-zinc-500">{t.healthHint}</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {HEALTH_FLAGS.map((f) => (
                <CheckboxCard key={f.key} name="health[]" value={f.key} label={f[lang]} defaultChecked={initial?.health.includes(f.key)} />
              ))}
            </div>
            <Field label={t.healthNote} name="healthNote">
              <TextArea name="healthNote" maxLength={300} defaultValue={initial?.healthNote ?? ""} className="min-h-16" />
            </Field>
          </Optional>
        )}

        {rules.askReferredBy && (
          <div className="space-y-4">
            <Field label={t.heardFrom} name="heardFrom" required>
              <SelectInput
                name="heardFrom"
                value={heardFrom}
                onChange={(e) => setHeardFrom(e.target.value)}
                options={HEARD_FROM.map((k) => ({ value: k, label: HEARD_FROM_LABELS[k][lang] }))}
                placeholder={t.choose}
                required
              />
            </Field>
            {heardFrom === "friend" && (
              <Field label={t.referredBy} name="referredBy" hint={t.referredHint}>
                <TextInput name="referredBy" maxLength={200} defaultValue={initial?.referredBy ?? ""} />
              </Field>
            )}
          </div>
        )}

        {!correction && (
          <>
            {rules.siteCode && (
              <Field label={t.siteCode} name="siteCode" required>
                <TextInput name="siteCode" inputMode="numeric" maxLength={4} className="h-12 text-center font-mono text-2xl tracking-[0.4em]" />
              </Field>
            )}
            <div>
              <h3 className="mb-2 text-sm font-semibold text-zinc-900 dark:text-white">{t.noticeTitle}</h3>
              <NoticeAgreement text={notice.text} name="consent" label={t.consentLabel} description={t.consentDesc} readLabel={t.showNotice} />
              <Link href={`/m/${qrToken}/privacy`} target="_blank" className={cn(smallLink, "-ml-2")}>
                {t.privacyLink}
              </Link>
            </div>
          </>
        )}
        <SubmitButton size="lg" className="w-full">
          {correction ? t.sendAgain : t.sendToReception}
        </SubmitButton>
      </ActionForm>
    </div>
  );
}

/** A family phone: pick who is using it now. */
export function ChooseRememberedView({ qrToken, options, join }: { qrToken: string; options: { id: string; name: string; code: string }[]; join: JoinProps }) {
  const { t } = join;
  const { pending, run } = useRun();
  const [adding, setAdding] = useState(false);
  if (adding) return <IdentifyView join={join} onCancel={() => setAdding(false)} />;
  return (
    <div className="space-y-5">
      <Card>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.chooseTitle}</h2>
        <p className="mb-6 mt-1 text-sm text-zinc-600 dark:text-zinc-400">{t.chooseRememberedText}</p>
        <ul className="space-y-2">
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" disabled={pending} onClick={() => run(() => chooseRememberedAction({ qrToken, memberId: o.id }))} className={buttonClass("secondary", "lg", "w-full justify-between")}>
                <span>{o.name}</span>
                <span className="font-mono text-xs text-zinc-500">{o.code}</span>
              </button>
            </li>
          ))}
        </ul>
      </Card>
      <button type="button" onClick={() => setAdding(true)} className={cn(smallLink, "mx-auto flex")}>
        <UserPlus className="h-4 w-4" aria-hidden /> {t.addMember}
      </button>
      <StartAgain qrToken={qrToken} label={t.notYou} />
    </div>
  );
}

export function StatusView({ status, join, clubName }: { status: StatusData; join: JoinProps; clubName: string }) {
  const { qrToken, t } = join;
  const router = useRouter();
  const [result, setResult] = useState<VisitResult | null>(null);
  const [adding, setAdding] = useState(false);
  const { pending, run } = useRun();
  const action = status.inside ? memberCheckOutAction : memberCheckInAction;

  if (adding) return <IdentifyView join={join} onCancel={() => setAdding(false)} />;

  return (
    <div className="space-y-5">
      {status.welcome && (
        <Card className="text-center">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{fmt(t.welcomeNew, { club: clubName })}</h2>
          <p className="mt-3 text-xs font-medium text-zinc-500">{t.yourMemberId}</p>
          <p className="mt-1 font-mono text-3xl font-bold tracking-wider text-zinc-900 dark:text-white">{status.memberCode}</p>
          <p className="mt-3 text-sm text-zinc-600 dark:text-zinc-400">{t.welcomeText2}</p>
        </Card>
      )}

      <Card>
        <p className={status.birthday ? "text-sm font-medium text-(--accent-text)" : "text-sm text-zinc-500"}>{status.birthday ? t.happyBirthday : t.hello}</p>
        <h2 className="text-2xl font-semibold text-zinc-900 dark:text-white">{status.firstName}</h2>
        <p className="font-mono text-xs text-zinc-500">{status.memberCode}</p>

        <div className={cn("mt-5 flex items-center gap-3 rounded-2xl px-4 py-3", status.inside || status.doneToday ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300" : "bg-zinc-50 text-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-300")}>
          {status.inside || status.doneToday ? <CheckCircle2 className="h-5 w-5" aria-hidden /> : <Clock className="h-5 w-5" aria-hidden />}
          <span className="text-sm font-medium">{status.insideText}</span>
        </div>
        {status.staleText && <p className="mt-3 rounded-2xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{status.staleText}</p>}

        {result && <VisitMessage result={result} t={t} />}

        {status.inside || status.canCheckIn ? (
          <ActionForm
            action={action}
            refresh={false}
            resetOnSuccess
            onSuccess={(r) => {
              setResult(r);
              toast.success(r.message);
              router.refresh();
            }}
            className="mt-6"
          >
            <input type="hidden" name="qrToken" value={qrToken} />
            {status.requireCode && (
              <Field label={t.codeLabel} name="code" required>
                <TextInput name="code" inputMode="numeric" pattern="[0-9]*" maxLength={4} autoComplete="one-time-code" placeholder="0000" className="h-14 text-center font-mono text-3xl tracking-[0.5em]" />
              </Field>
            )}
            {!status.inside && status.reconsentText && (
              <div className="space-y-1">
                <p className="text-sm text-zinc-600 dark:text-zinc-400">{t.readNotice}</p>
                <NoticeAgreement text={status.reconsentText} name="reconsent" label={t.agreeNotice} readLabel={t.showNotice} />
              </div>
            )}
            <SubmitButton size="lg" className="w-full" pendingLabel={status.inside ? t.checkingOut : t.checkingIn}>
              {status.inside ? (
                <>
                  <LogOut className="h-5 w-5" aria-hidden /> {t.checkOutBtn}
                </>
              ) : (
                <>
                  <LogIn className="h-5 w-5" aria-hidden /> {status.checkInLabel}
                </>
              )}
            </SubmitButton>
          </ActionForm>
        ) : status.doneToday ? (
          // One visit a day: nothing to press until tomorrow.
          <p className="mt-4 text-center text-sm text-zinc-600 dark:text-zinc-400" role="status">
            {status.cantReason}
          </p>
        ) : (
          <div className="mt-6 space-y-2">
            <button type="button" disabled className={buttonClass("primary", "lg", "w-full")}>
              <LogIn className="h-5 w-5" aria-hidden /> {t.checkInBtn}
            </button>
            {status.cantReason && <p className="text-center text-sm text-zinc-600 dark:text-zinc-400">{status.cantReason}</p>}
          </div>
        )}
      </Card>

      <Card>
        <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{t.yourPackage}</h3>
        {status.pkg.name && (
          <div className="mt-3 flex items-end justify-between gap-4">
            <div>
              <p className="text-lg font-semibold text-zinc-900 dark:text-white">{status.pkg.name}</p>
              {status.pkg.usedText && <p className="text-sm text-zinc-600 dark:text-zinc-400">{status.pkg.usedText}</p>}
            </div>
            {status.pkg.left !== null && (
              <div className="text-right">
                <p className="text-4xl font-bold text-zinc-900 dark:text-white">{status.pkg.left}</p>
                <p className="text-xs text-zinc-500">{t.visitsLeft}</p>
              </div>
            )}
          </div>
        )}
        <ul className="mt-2 space-y-1">
          {status.pkg.lines.map((line) => (
            <li key={line} className={cn("text-sm", status.pkg.tone === "warn" && !status.pkg.name ? "text-zinc-700 dark:text-zinc-300" : "text-zinc-500")}>
              {line}
            </li>
          ))}
          {status.next && <li className="text-sm font-medium text-(--accent-text)">{status.next}</li>}
        </ul>
        {status.alerts.length > 0 && (
          <ul className="mt-4 space-y-1">
            {status.alerts.map((a) => (
              <li key={a} className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
                {a}
              </li>
            ))}
          </ul>
        )}
        {(status.canRequestRenewal || status.whatsappClub) && (
          <div className="mt-5 flex flex-col gap-2">
            {status.canRequestRenewal && (
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  run(async () => {
                    const r = await requestRenewalAction({ qrToken });
                    if (r.ok) toast.success(r.data.message);
                    return r;
                  })
                }
                className={buttonClass("secondary", "md", "w-full")}
              >
                <RefreshCw className="h-4 w-4" aria-hidden /> {t.requestRenewal}
              </button>
            )}
            {status.whatsappClub && (
              <a href={status.whatsappClub} target="_blank" rel="noopener noreferrer" className={buttonClass("ghost", "md", "w-full")}>
                <MessageCircle className="h-4 w-4" aria-hidden /> {t.whatsappClub}
              </a>
            )}
          </div>
        )}
      </Card>

      {status.dues && (
        <Card>
          <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{t.duesTitle}</h3>
          <p className="mt-3 text-lg font-semibold text-zinc-900 dark:text-white">{status.dues.total}</p>
          {status.dues.overdue && <p className="text-sm text-red-700 dark:text-red-400">{status.dues.overdue}</p>}
          {status.dues.upi && (
            <div className="mt-4 space-y-3 text-center">
              <a href={status.dues.upi.link} className={buttonClass("primary", "lg", "w-full")}>
                {status.dues.upi.label}
              </a>
              <p className="text-xs text-zinc-500">{t.upiScan}</p>
              {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL QR code, made on the server */}
              <img src={status.dues.upi.qr} alt="" width={160} height={160} className="mx-auto rounded-xl border border-zinc-200 dark:border-zinc-700" />
              <p className="text-xs text-zinc-500">{t.upiNote}</p>
            </div>
          )}
        </Card>
      )}

      <Card>
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-zinc-800 dark:text-zinc-200">{t.myVisits}</h3>
          <Link href={`/m/${qrToken}/history`} className={smallLink}>
            {t.seeAll}
          </Link>
        </div>
        {status.visits.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{t.noVisits}</p>
        ) : (
          <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
            {status.visits.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium text-zinc-800 dark:text-zinc-200">{v.date}</span>
                  <span className="block text-xs text-zinc-500">{v.time}</span>
                </span>
                {v.open ? (
                  <span className="shrink-0 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">{v.detail}</span>
                ) : (
                  <span className="shrink-0 text-right tabular-nums text-zinc-500">{v.detail}</span>
                )}
              </li>
            ))}
          </ul>
        )}

        <h3 className="mt-6 text-sm font-semibold text-zinc-800 dark:text-zinc-200">{t.myReports}</h3>
        {status.reports.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">{t.noReports}</p>
        ) : (
          <ul className="mt-2 divide-y divide-zinc-100 dark:divide-zinc-800">
            {status.reports.map((r) => (
              <li key={r.id}>
                <Link href={`/m/${qrToken}/reports/${r.id}`} className="flex min-h-11 items-center justify-between gap-3 text-sm hover:underline">
                  <span className="flex items-center gap-2 text-zinc-700 dark:text-zinc-300">
                    <FileText className="h-4 w-4" aria-hidden /> {r.date}
                  </span>
                  <span className="text-zinc-500">
                    {r.weight} · {t.open}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        {(status.progress || status.nextAssessment) && (
          <div className="mt-4 space-y-1 rounded-2xl bg-zinc-50 px-4 py-3 text-sm dark:bg-zinc-800/60">
            <p className="font-semibold text-zinc-900 dark:text-white">{t.progress}</p>
            {status.progress && <p className="text-zinc-700 dark:text-zinc-300">{status.progress}</p>}
            {status.nextAssessment && <p className="text-zinc-500">{status.nextAssessment}</p>}
          </div>
        )}
      </Card>

      {status.linkedNotice && <p className="px-2 text-xs leading-relaxed text-zinc-500">{status.linkedNotice}</p>}

      <div className="flex flex-col items-center">
        {status.family > 1 && (
          <button type="button" disabled={pending} onClick={() => run(() => switchMemberAction({ qrToken }))} className={smallLink}>
            <Users className="h-4 w-4" aria-hidden /> {t.switchMember}
          </button>
        )}
        <button type="button" onClick={() => setAdding(true)} className={smallLink}>
          <UserPlus className="h-4 w-4" aria-hidden /> {t.addMember}
        </button>
        <StartAgain qrToken={qrToken} label={t.notYou} />
      </div>
    </div>
  );
}

export function WaitingView({ join, name, status, note, reason, initial, mobile }: { join: JoinProps; name: string; status: string; note: string | null; reason: string | null; initial: RegistrationInitial; mobile: string }) {
  const { qrToken, t } = join;
  const router = useRouter();
  if (status === "correction_requested") {
    return (
      <div className="space-y-5">
        <Card>
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.checkDetails}</h2>
          <p className="mt-2 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{fmt(t.receptionSays, { note: note ?? "" })}</p>
          <div className="mt-6">
            <RegisterForm join={join} mobile={mobile} initial={initial} correction onDone={() => router.refresh()} />
          </div>
        </Card>
        <StartAgain qrToken={qrToken} label={t.cancelStart} />
      </div>
    );
  }
  if (status === "rejected" || status === "withdrawn") {
    return (
      <div className="space-y-5">
        <Card className="text-center">
          <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{t.notAccepted}</h2>
          <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{reason ? fmt(t.receptionSays, { note: reason }) : t.speakReception}</p>
        </Card>
        <StartAgain qrToken={qrToken} label={t.startAgain} />
      </div>
    );
  }
  if (status === "approved") {
    // Approved, but the membership is not active (reception paused it): no endless "waiting".
    return (
      <div className="space-y-5">
        <Card className="text-center">
          <p className="text-sm text-zinc-600 dark:text-zinc-400">{t.approvedInactive}</p>
        </Card>
        <StartAgain qrToken={qrToken} label={t.startAgain} />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <Card className="text-center">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-(--accent-soft)">
          <Clock className="h-8 w-8 text-(--accent-text) motion-safe:animate-pulse" aria-hidden />
        </div>
        <h2 className="text-xl font-semibold text-zinc-900 dark:text-white">{fmt(t.thanksName, { name })}</h2>
        <p className="mt-2 text-sm text-zinc-600 dark:text-zinc-400">{t.waitingText}</p>
      </Card>
      <StartAgain qrToken={qrToken} label={t.cancelStart} />
    </div>
  );
}
