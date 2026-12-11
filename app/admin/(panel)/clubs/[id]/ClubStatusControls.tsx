"use client";

// Owner controls for a club's lifecycle (AD-14): suspend and restore, and
// delete. Deleting hides the club for good from the Admin panel; its money
// records are kept, and NuvaLyf can bring it back.
import { useRouter } from "next/navigation";
import { PauseCircle, PlayCircle, Trash2 } from "lucide-react";
import { ConfirmAction, FormDialog } from "@/components/app/dialogs";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { ActionForm, Field, SubmitButton, TextArea, TextInput } from "@/components/app/form";
import { deleteClubAction, restoreClubAction, suspendClubAction } from "@/features/admin/org-admin.actions";

export function ClubStatusControls({ clubId, name, code, status, suspendedBy }: { clubId: string; name: string; code: string; status: string; suspendedBy: string | null }) {
  const router = useRouter();
  const byOwner = status === "suspended" && suspendedBy === "organization";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {status === "active" && (
          <ReasonDialog
            action={suspendClubAction}
            hidden={{ clubId }}
            trigger={
              <>
                <PauseCircle className="h-4 w-4" aria-hidden /> Suspend club
              </>
            }
            title={`Suspend ${name}?`}
            description="Staff can't sign in and members can't check in or register until you restore it. Packages keep running down. Nothing is deleted."
            placeholder="For example: closed for renovation until 1 March"
            submitLabel="Suspend"
            successMessage="Club suspended"
            destructive
          />
        )}
        {byOwner && (
          <ConfirmAction
            action={restoreClubAction}
            input={{ clubId }}
            trigger={
              <>
                <PlayCircle className="h-4 w-4" aria-hidden /> Restore club
              </>
            }
            variant="primary"
            title={`Restore ${name}?`}
            description="Staff can sign in again and members can check in."
            confirmLabel="Restore"
            successMessage="Club restored"
          />
        )}
        <FormDialog
          variant="danger-outline"
          size="sm"
          trigger={
            <>
              <Trash2 className="h-4 w-4" aria-hidden /> Delete club
            </>
          }
          title={`Delete ${name}?`}
          description="The club disappears from the Admin panel, nobody can sign in, and its QR code stops working. Its invoices, payments and visits are kept for your tax records, so download any reports you need first. If this is a mistake, NuvaLyf can bring it back."
        >
          {() => (
            <ActionForm action={deleteClubAction} refresh={false} successMessage="Club deleted" onSuccess={() => router.push("/admin/clubs")}>
              <input type="hidden" name="clubId" value={clubId} />
              <Field label="Why is it closing?" name="reason" required>
                <TextArea name="reason" rows={2} maxLength={500} />
              </Field>
              <Field label={<>Type <span className="font-mono">{code}</span> to confirm</>} name="confirmCode" required>
                <TextInput name="confirmCode" autoComplete="off" spellCheck={false} />
              </Field>
              <SubmitButton variant="danger" className="w-full">
                Delete club
              </SubmitButton>
            </ActionForm>
          )}
        </FormDialog>
      </div>
      <p className="text-xs text-zinc-500">
        {status === "active"
          ? "Suspend to pause a club for a while. Delete when it has closed for good."
          : byOwner
            ? "Suspended by you. Restore it to open it again."
            : "Suspended by NuvaLyf: only NuvaLyf can restore it."}
      </p>
    </div>
  );
}
