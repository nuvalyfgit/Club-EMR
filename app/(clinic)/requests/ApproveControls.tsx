"use client";

// Approve a registration request, then go straight to the new member with
// Sell package open (UI-13). "Fix and approve" corrects a typo in the name first.
import { useRouter } from "next/navigation";
import { Check, PencilLine } from "lucide-react";
import { ActionButton } from "@/components/app/action-button";
import { FormDialog } from "@/components/app/dialogs";
import { ActionForm, Field, SubmitButton, TextInput } from "@/components/app/form";
import { approveRequestAction } from "@/features/club/members.actions";

const memberPage = (data: { memberId: string }) => `/members/${data.memberId}?renew=1`;

export function ApproveControls({ requestId, fullName }: { requestId: string; fullName: string }) {
  const router = useRouter();
  return (
    <>
      <ActionButton action={approveRequestAction} input={{ requestId }} variant="primary" successMessage={`${fullName} approved`} navigateTo={memberPage}>
        <Check className="h-4 w-4" aria-hidden /> Approve
      </ActionButton>
      <FormDialog
        trigger={
          <>
            <PencilLine className="h-4 w-4" aria-hidden /> Fix and approve
          </>
        }
        variant="secondary"
        size="sm"
        title="Correct the name, then approve"
        description="Fix a spelling mistake before the member is added. The request keeps what the member typed."
      >
        {() => (
          <ActionForm action={approveRequestAction} successMessage="Approved" refresh={false} onSuccess={(data) => router.push(memberPage(data))}>
            <input type="hidden" name="requestId" value={requestId} />
            <Field label="Full name" name="fullName" required>
              <TextInput name="fullName" defaultValue={fullName} maxLength={100} autoFocus />
            </Field>
            <div className="mt-6 flex justify-end">
              <SubmitButton>Approve</SubmitButton>
            </div>
          </ActionForm>
        )}
      </FormDialog>
    </>
  );
}
