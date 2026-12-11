"use client";

import { Trash2 } from "lucide-react";
import { ConfirmAction } from "@/components/app/dialogs";
import { purgeRejectedRequestsAction } from "@/features/admin/org-admin.actions";

/** SC-1: deletes rejected and withdrawn registration requests older than each club's rule. */
export function PurgeRequestsButton({ clubIds }: { clubIds: string[] }) {
  return (
    <ConfirmAction
      action={purgeRejectedRequestsAction}
      input={{ clubIds }}
      trigger={
        <>
          <Trash2 className="h-4 w-4" aria-hidden /> Clear old rejected requests
        </>
      }
      title="Delete old rejected registration requests?"
      description={
        <>
          Registration requests that were rejected or withdrawn, and never became a member, are deleted for good once they are older than the club&apos;s
          &ldquo;Delete rejected requests after&rdquo; setting (Advanced, Registration). {clubIds.length > 1 ? `This runs in ${clubIds.length} clubs.` : ""} The deletion is recorded in each club&apos;s audit trail.
        </>
      }
      confirmLabel="Delete them"
      destructive
      successMessage="Old rejected requests deleted"
    />
  );
}
