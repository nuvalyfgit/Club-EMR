"use client";

// Row actions on the Attendance page. An open visit has one button people
// use all day (Check out) and a ⋯ menu for the rare ones: closing a visit
// whose time nobody knows, and undoing a check-in made by mistake. A closed
// visit can be reversed.
import { ActionButton } from "@/components/app/action-button";
import { ActionMenu } from "@/components/app/action-menu";
import { ActionForm, Field, SubmitButton, TextArea } from "@/components/app/form";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { cancelVisitAction, checkOutAction, reverseVisitAction } from "@/features/club/attendance.actions";
import { formatDuration } from "@/features/attendance/visit-rules";

export function VisitActions({
  visit,
  canManage,
  canOverride,
}: {
  visit: { id: string; memberId: string; fullName: string; status: string; billingStatus: string; closedReason: string | null; reversedAt: Date | string | null; invoiceId: string | null };
  canManage: boolean;
  canOverride: boolean;
}) {
  const first = visit.fullName.split(/\s+/)[0] || visit.fullName;
  if (visit.status === "open") {
    if (!canManage) return null;
    return (
      <span className="flex items-center justify-end gap-1">
        <ActionButton
          action={checkOutAction}
          input={{ memberId: visit.memberId }}
          successText={(r) => (r.durationMinutes !== null && r.durationMinutes !== undefined ? `${first} checked out · ${formatDuration(r.durationMinutes)} inside` : `${first} checked out`)}
        >
          Check out
        </ActionButton>
        <ActionMenu
          icon="dots"
          variant="ghost"
          size="sm"
          label={`More for ${visit.fullName}`}
          entries={[
            {
              key: "forgotten",
              label: "Close without a time",
              title: `Close ${first}'s visit without a time?`,
              description: "For a member who left without checking out and nobody knows when. The visit counts; it has no check-out time.",
              render: (close) => (
                <ActionForm action={() => checkOutAction({ memberId: visit.memberId, mode: "forgotten" })} successMessage="Visit closed without a time" onSuccess={close}>
                  <div className="flex justify-end">
                    <SubmitButton>Close the visit</SubmitButton>
                  </div>
                </ActionForm>
              ),
            },
            {
              key: "undo",
              label: "Undo check-in",
              danger: true,
              separated: true,
              title: `Undo ${first}'s check-in?`,
              description: "For a check-in made by mistake. A package visit goes back to the package.",
              render: (close) => (
                <ActionForm action={cancelVisitAction} successMessage="Check-in undone" onSuccess={close}>
                  <input type="hidden" name="visitId" value={visit.id} />
                  <Field label="Reason" name="reason" required>
                    <TextArea name="reason" placeholder="Checked in the wrong member" maxLength={300} required autoFocus />
                  </Field>
                  <div className="flex justify-end">
                    <SubmitButton variant="danger">Undo check-in</SubmitButton>
                  </div>
                </ActionForm>
              ),
            },
          ]}
        />
      </span>
    );
  }
  const reversible = canOverride && !visit.reversedAt && visit.closedReason !== "cancelled" && !visit.invoiceId && visit.billingStatus !== "billed" && visit.billingStatus !== "waived";
  if (!reversible) return null;
  return (
    <ReasonDialog
      action={reverseVisitAction}
      hidden={{ visitId: visit.id }}
      trigger="Reverse"
      variant="ghost"
      title={`Reverse ${first}'s visit?`}
      description="The visit stays on record, marked reversed. A package visit goes back to the package; a visit still to bill is waived."
      placeholder="Checked in the wrong member"
      submitLabel="Reverse visit"
      successMessage="Visit reversed"
      destructive
    />
  );
}
