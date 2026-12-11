"use server";

// Club panel: the follow-up log on renewals, dues and members not visiting.
import { z } from "zod";
import { clinicAction } from "@/lib/auth/actions";
import { isValidDateString } from "@/lib/time";
import { idField, optionalText } from "@/lib/validation";
import { addFollowup, FOLLOWUP_CHANNELS, FOLLOWUP_TOPICS } from "./renewals.service";
import { clubScope } from "./club-context";

const optionalDate = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .refine((v) => v === undefined || isValidDateString(v), "Enter a valid date");

export const addFollowupAction = clinicAction(
  {
    name: "member.followup",
    permission: "members:write",
    schema: z.object({
      memberId: idField,
      topic: z.enum(FOLLOWUP_TOPICS),
      channel: z.enum(FOLLOWUP_CHANNELS),
      note: optionalText(500),
      nextOn: optionalDate,
    }),
  },
  async ({ session, db, audit }, input) =>
    db(async (tx) => {
      const { today } = await clubScope(tx, session.clinicId);
      const row = await addFollowup(tx, { clinicId: session.clinicId, memberId: input.memberId, topic: input.topic, channel: input.channel, note: input.note ?? undefined, nextOn: input.nextOn, recordedBy: session.userId, today });
      await audit(tx, { action: "MEMBER_FOLLOWED_UP", targetType: "member", targetId: input.memberId, memberId: input.memberId, details: { topic: input.topic, channel: input.channel, nextOn: input.nextOn ?? null } });
      return { id: row.id };
    }),
);
