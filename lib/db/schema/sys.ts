import { index, integer, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";
import { createdAt, id, sysSchema } from "./_shared";

/** Fixed-window counters shared by every app instance. */
export const rateLimits = sysSchema.table("rate_limits", {
  key: text("key").primaryKey(),
  windowStart: timestamp("window_start", { withTimezone: true }).notNull(),
  count: integer("count").notNull(),
});

/**
 * "Forgot password" links for Admin panel users. Kept outside the org schema
 * because the link is opened before anyone is signed in; only the SHA-256 of
 * the token is stored, and a link works once, for a short time.
 */
export const adminPasswordResets = sysSchema.table(
  "admin_password_resets",
  {
    id: id(),
    organizationId: uuid("organization_id").notNull(),
    adminId: uuid("admin_id").notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index("admin_password_resets_admin_idx").on(t.adminId, t.createdAt)],
);
