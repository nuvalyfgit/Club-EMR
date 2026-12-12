"use client";

// Approve a registration request with reception's choice for today:
//   Sell a package  : the member page opens with Sell package and "Check in now"
//                     ticked (the package starts at once, part payment is fine);
//   Single visit    : checked in now, and Bill visit opens for today's visit;
//   Free trial      : checked in now as a free trial, nothing billed;
//   Approve only    : no visit today (the person is not at the desk).
// The name can be corrected first (a typo); the request keeps what was typed.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, ChoiceCards, Field, SubmitButton, TextInput } from "@/components/app/form";
import { approveRequestAction } from "@/features/club/members.actions";

export type FirstVisitChoice = "package" | "single" | "trial" | "none";

export type ApproveOptions = {
  /** Can sell packages (billing:manage) and the club has some. */
  canSell: boolean;
  /** Can check members in (attendance:manage). */
  canCheckIn: boolean;
  /** Can give free trials and the club allows at least one. */
  canTrial: boolean;
  /** The single-visit price, formatted ("₹250"). */
  singlePrice: string;
  /** Pre-selected, from the club's "first visit" rule. */
  defaultChoice: FirstVisitChoice;
};

/** Where to go after approving, by the choice. */
function nextPage(data: { memberId: string; visitId: string | null; firstVisit: string | null }): string {
  const base = `/members/${data.memberId}`;
  if (data.firstVisit === "package") return `${base}?renew=1&checkin=1`;
  if (data.firstVisit === "single" && data.visitId) return `${base}?bill=${data.visitId}`;
  return base;
}

export function ApproveControls({ requestId, fullName, options }: { requestId: string; fullName: string; options: ApproveOptions }) {
  const router = useRouter();
  const choices: { value: FirstVisitChoice; label: string; description: string }[] = [
    ...(options.canSell ? [{ value: "package" as const, label: "Sell a package", description: "Membership. Active as soon as it is sold, even if part paid. Today's visit uses it." }] : []),
    ...(options.canCheckIn ? [{ value: "single" as const, label: "Single visit (paid)", description: `Check in now and bill ${options.singlePrice} for today.` }] : []),
    ...(options.canCheckIn && options.canTrial ? [{ value: "trial" as const, label: "Free trial", description: "Check in now. Nothing is billed." }] : []),
    { value: "none", label: "Approve only", description: "No visit today." },
  ];
  const initial = choices.some((c) => c.value === options.defaultChoice) ? options.defaultChoice : choices[0].value;
  const [choice, setChoice] = useState<FirstVisitChoice>(initial);

  return (
    <FormDialog
      trigger={
        <>
          <Check className="h-4 w-4" aria-hidden /> Approve
        </>
      }
      title={`Approve ${fullName}`}
      description="Choose how today's visit works. Fix the name first if it has a typo."
      wide
      onClosed={() => setChoice(initial)}
    >
      {() => (
        <ActionForm action={approveRequestAction} successMessage={`${fullName} approved`} refresh={false} onSuccess={(data) => router.push(nextPage(data))}>
          <input type="hidden" name="requestId" value={requestId} />
          <Field label="Full name" name="fullName" required hint="The request keeps what the member typed.">
            <TextInput name="fullName" defaultValue={fullName} maxLength={100} />
          </Field>
          {choices.length > 1 ? (
            <Field label="Today's visit" name="firstVisit">
              <ChoiceCards name="firstVisit" label="Today's visit" value={choice} onChange={setChoice} options={choices} columns={2} />
            </Field>
          ) : (
            <input type="hidden" name="firstVisit" value="none" />
          )}
          <div className="flex justify-end">
            <SubmitButton>{choice === "package" ? "Approve and sell package" : choice === "single" || choice === "trial" ? "Approve and check in" : "Approve"}</SubmitButton>
          </div>
        </ActionForm>
      )}
    </FormDialog>
  );
}
