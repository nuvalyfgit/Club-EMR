"use server";

// Club panel: check-in and check-out at reception, undoing a mistaken check-in.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { idField, requiredText } from "@/lib/validation";
import { cancelVisit, checkIn, checkOut } from "@/features/attendance/attendance.service";
import { clubScope } from "./club-context";

export const checkInAction = clinicAction(
  {
    name: "attendance.check_in",
    permission: "attendance:manage",
    schema: z.object({ memberId: idField, billingOverride: z.enum(["free_trial", "to_bill"]).optional() }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules, today } = await clubScope(tx, session.clinicId);
      const { visit, replayed } = await checkIn(tx, {
        memberId: input.memberId,
        source: "reception",
        actor: { type: "staff", id: session.userId },
        today,
        rules,
        billingOverride: input.billingOverride,
      });
      if (!replayed) {
        await audit(tx, { action: "CHECK_IN", targetType: "visit", targetId: visit.id, memberId: input.memberId, details: { source: "reception", billingStatus: visit.billingStatus } });
      }
      return { visitId: visit.id, billingStatus: visit.billingStatus, replayed };
    }),
);

export const checkOutAction = clinicAction(
  { name: "attendance.check_out", permission: "attendance:manage", schema: z.object({ memberId: idField }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { visit, replayed } = await checkOut(tx, { memberId: input.memberId, source: "reception", actor: { type: "staff", id: session.userId } });
      if (!replayed) {
        await audit(tx, { action: "CHECK_OUT", targetType: "visit", targetId: visit.id, memberId: input.memberId, details: { source: "reception", durationMinutes: visit.durationMinutes } });
      }
      return { visitId: visit.id, durationMinutes: visit.durationMinutes };
    }),
);

export const cancelVisitAction = clinicAction(
  { name: "attendance.cancel", permission: "attendance:manage", schema: z.object({ visitId: idField, reason: requiredText(200, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const visit = await cancelVisit(tx, { visitId: input.visitId, actor: { type: "staff", id: session.userId }, reason: input.reason });
      await audit(tx, { action: "VISIT_CANCELLED", targetType: "visit", targetId: visit.id, memberId: visit.memberId, details: { reason: input.reason } });
    }),
);
