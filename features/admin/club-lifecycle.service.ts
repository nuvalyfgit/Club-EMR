import "server-only";

// Suspending, restoring and deleting a club from the Admin panel (AD-14).
// Runs on the provisioner connection (the app role cannot change a club's
// status), so every query names the organisation explicitly.
//
//   suspend   staff can't sign in, the member QR page is off. Reversible by
//             the organisation, unless NuvaLyf suspended it.
//   restore   only a suspension the organisation made itself.
//   close     "Delete club": hidden from the Admin panel, nobody signs in, the
//             QR stops working. Invoices, payments, visits and the audit trail
//             are kept (tax records; they can't be deleted). NuvaLyf can bring
//             it back from the console.
import { and, eq, ne } from "drizzle-orm";
import type { Tx } from "@/lib/db";
import { clinics } from "@/lib/db/schema";
import { AppError } from "@/lib/errors";

export type ClubLifecycleChange =
  | { to: "suspend"; reason: string }
  | { to: "restore" }
  | { to: "close"; reason: string; confirmCode: string };

export async function changeClubLifecycle(tx: Tx, input: { organizationId: string; clinicId: string; adminId: string; change: ClubLifecycleChange }) {
  const [club] = await tx
    .select({ id: clinics.id, name: clinics.name, code: clinics.code, status: clinics.status, suspendedBy: clinics.suspendedBy })
    .from(clinics)
    .where(and(eq(clinics.id, input.clinicId), eq(clinics.organizationId, input.organizationId)))
    .for("update")
    .limit(1);
  if (!club || club.status === "closed") throw new AppError("Club not found.");
  const byNuvaLyf = club.status === "suspended" && club.suspendedBy !== "organization";
  const now = new Date();
  const { change } = input;

  if (change.to === "suspend") {
    if (club.status !== "active") throw new AppError(`${club.name} is already suspended.`);
    await tx
      .update(clinics)
      .set({ status: "suspended", suspendedAt: now, suspendedReason: change.reason, suspendedBy: "organization", updatedAt: now })
      .where(eq(clinics.id, club.id));
  } else if (change.to === "restore") {
    if (club.status !== "suspended") throw new AppError(`${club.name} is not suspended.`);
    if (byNuvaLyf) throw new AppError(`${club.name} was suspended by NuvaLyf, so only NuvaLyf can restore it.`);
    await tx.update(clinics).set({ status: "active", suspendedAt: null, suspendedReason: null, suspendedBy: null, updatedAt: now }).where(eq(clinics.id, club.id));
  } else {
    if (change.confirmCode.trim().toLowerCase() !== club.code) throw new AppError("Type the club's code exactly to confirm.", { confirmCode: `Type ${club.code}` });
    const [other] = await tx
      .select({ id: clinics.id })
      .from(clinics)
      .where(and(eq(clinics.organizationId, input.organizationId), ne(clinics.id, club.id), ne(clinics.status, "closed")))
      .limit(1);
    if (!other) throw new AppError("This is your only club. To close the whole account, contact NuvaLyf.");
    await tx
      .update(clinics)
      .set({ status: "closed", closedAt: now, closedBy: input.adminId, closedReason: change.reason, updatedAt: now })
      .where(eq(clinics.id, club.id));
  }
  return { id: club.id, name: club.name, code: club.code, previousStatus: club.status };
}
