"use server";

// Club panel: check-in and check-out at reception, undoing a mistaken check-in,
// closing forgotten visits and reversing a closed visit.
import { randomBytes } from "crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { clinicSettings, subscriptions } from "@/lib/db/schema";
import { clinicAction } from "@/lib/auth/actions";
import { can } from "@/lib/auth/clinic-session";
import { AppError } from "@/lib/errors";
import { idField, requiredText } from "@/lib/validation";
import { cancelVisit, checkIn, checkOut, closeOverdueVisits, reverseVisit } from "@/features/attendance/attendance.service";
import { visitsRemaining } from "@/features/attendance/visit-rules";
import { clubScope } from "./club-context";

export const checkInAction = clinicAction(
  {
    name: "attendance.check_in",
    permission: "attendance:manage",
    // Read-only organisations still let reception run the door: members keep the packages they paid for.
    allowReadOnly: true,
    schema: z.object({ memberId: idField, billingOverride: z.enum(["free_trial", "to_bill"]).optional() }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      if (input.billingOverride === "free_trial" && !can(session, "attendance:free_trial")) {
        throw new AppError("You are not allowed to give free trial visits. Ask a Club Manager.");
      }
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const { visit, replayed, closedStale, overdue } = await checkIn(tx, {
        memberId: input.memberId,
        source: "reception",
        actor: { type: "staff", id: session.userId },
        today,
        rules,
        timeZone: club.timezone,
        billingOverride: input.billingOverride,
      });
      if (closedStale) {
        await audit(tx, { action: "CHECK_OUT", targetType: "visit", targetId: closedStale.id, memberId: input.memberId, details: { source: "auto", reason: "left open from an earlier day" } });
      }
      if (!replayed) {
        await audit(tx, { action: "CHECK_IN", targetType: "visit", targetId: visit.id, memberId: input.memberId, details: { source: "reception", billingStatus: visit.billingStatus } });
      }
      // For the message at the desk: "Pooja checked in · 3 visits left".
      const [sub] = visit.subscriptionId
        ? await tx.select({ visitsAllocated: subscriptions.visitsAllocated, visitsConsumed: subscriptions.visitsConsumed, visitsReserved: subscriptions.visitsReserved }).from(subscriptions).where(eq(subscriptions.id, visit.subscriptionId)).limit(1)
        : [];
      return { visitId: visit.id, billingStatus: visit.billingStatus, replayed, overdue, visitsLeft: sub ? visitsRemaining(sub) : null };
    }),
);

export const checkOutAction = clinicAction(
  { name: "attendance.check_out", permission: "attendance:manage", allowReadOnly: true, schema: z.object({ memberId: idField, mode: z.enum(["now", "forgotten"]).optional() }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const { visit, replayed } = await checkOut(tx, {
        memberId: input.memberId,
        source: "reception",
        actor: { type: "staff", id: session.userId },
        club: { today, timeZone: club.timezone, closingTime: rules["checkin.closingTime"] },
        mode: input.mode,
      });
      if (!replayed) {
        await audit(tx, { action: "CHECK_OUT", targetType: "visit", targetId: visit.id, memberId: input.memberId, details: { source: "reception", durationMinutes: visit.durationMinutes, closedReason: visit.closedReason } });
      }
      return { visitId: visit.id, durationMinutes: visit.durationMinutes };
    }),
);

/** Closes every visit past the overdue time that nobody checked out. */
export const closeOverdueAction = clinicAction(
  { name: "attendance.close_overdue", permission: "attendance:manage", allowReadOnly: true, schema: z.object({}) },
  async ({ session, db, audit }) =>
    db(async (tx) => {
      const { club, rules, today } = await clubScope(tx, session.clinicId);
      const closed = await closeOverdueVisits(tx, {
        actor: { type: "staff", id: session.userId },
        overdueHours: rules["checkin.overdueHours"],
        club: { today, timeZone: club.timezone, closingTime: rules["checkin.closingTime"] },
      });
      if (closed > 0) await audit(tx, { action: "OVERDUE_VISITS_CLOSED", targetType: "visit", details: { count: closed } });
      return { closed };
    }),
);

export const cancelVisitAction = clinicAction(
  { name: "attendance.cancel", permission: "attendance:manage", schema: z.object({ visitId: idField, reason: requiredText(200, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { rules } = await clubScope(tx, session.clinicId);
      const visit = await cancelVisit(tx, {
        visitId: input.visitId,
        actor: { type: "staff", id: session.userId },
        reason: input.reason,
        undoMinutes: rules["checkin.undoMinutes"],
        canOverride: can(session, "attendance:override"),
      });
      await audit(tx, { action: "VISIT_CANCELLED", targetType: "visit", targetId: visit.id, memberId: visit.memberId, severity: "warning", details: { reason: input.reason, billingStatus: visit.billingStatus } });
    }),
);

/** Gives a closed visit back to its package (wrong member, staff mistake). */
export const reverseVisitAction = clinicAction(
  { name: "attendance.reverse", permission: "attendance:override", schema: z.object({ visitId: idField, reason: requiredText(300, "Reason") }) },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const visit = await reverseVisit(tx, { visitId: input.visitId, actor: { type: "staff", id: session.userId }, reason: input.reason });
      await audit(tx, { action: "VISIT_REVERSED", targetType: "visit", targetId: visit.id, memberId: visit.memberId, severity: "warning", details: { reason: input.reason } });
    }),
);

/** Retires the reception display link (UI-15) by giving the club a new check-in secret. The code shown changes at once. */
export const newDisplayLinkAction = clinicAction(
  { name: "attendance.display_link_reset", permission: "checkin:display", schema: z.object({}) },
  async ({ session, db, audit }) =>
    db(async (tx) => {
      await tx.update(clinicSettings).set({ checkinSecret: randomBytes(20).toString("base64url"), updatedBy: session.userId, updatedAt: new Date() }).where(eq(clinicSettings.clinicId, session.clinicId));
      await audit(tx, { action: "CHECKIN_DISPLAY_RESET", targetType: "club", targetId: session.clinicId, severity: "warning" });
      return { ok: true };
    }),
);
