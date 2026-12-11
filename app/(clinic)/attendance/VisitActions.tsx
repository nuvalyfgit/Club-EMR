"use client";

// Row actions on the Attendance page: check out (now, or "not checked out"
// when nobody knows the time), undo an open check-in, reverse a closed visit.
import { ActionButton } from "@/components/app/action-button";
import { ReasonDialog } from "@/components/app/reason-dialog";
import { cancelVisitAction, checkOutAction, reverseVisitAction } from "@/features/club/attendance.actions";

export function VisitActions({
  visit,
  canManage,
  canOverride,
}: {
  visit: { id: string; memberId: string; fullName: string; status: string; billingStatus: string; closedReason: string | null; reversedAt: Date | string | null; invoiceId: string | null };
  canManage: boolean;
  canOverride: boolean;
}) {
  if (visit.status === "open") {
    if (!canManage) return null;
    return (
      <span className="flex flex-wrap justify-end gap-1.5">
        <ActionButton action={checkOutAction} input={{ memberId: visit.memberId }} successMessage={`${visit.fullName} checked out`}>
          Check out
        </ActionButton>
        <ActionButton action={checkOutAction} input={{ memberId: visit.memberId, mode: "forgotten" }} variant="ghost" successMessage="Closed without a time">
          Not checked out
        </ActionButton>
        <ReasonDialog
          action={cancelVisitAction}
          hidden={{ visitId: visit.id }}
          trigger="Undo"
          variant="ghost"
          title={`Undo ${visit.fullName}'s check-in?`}
          description="Use this for a check-in made by mistake. A package visit goes back to the package."
          placeholder="Checked in the wrong member"
          submitLabel="Undo check-in"
          successMessage="Check-in undone"
          destructive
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
      title={`Reverse ${visit.fullName}'s visit?`}
      description="The visit stays on record, marked reversed. A package visit goes back to the package; a visit still to bill is waived."
      placeholder="Checked in the wrong member"
      submitLabel="Reverse visit"
      successMessage="Visit reversed"
      destructive
    />
  );
}
