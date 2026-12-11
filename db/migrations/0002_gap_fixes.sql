CREATE TABLE "platform"."organization_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"method" varchar(20) NOT NULL,
	"reference" varchar(120),
	"note" varchar(300),
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organization_payments_amount_check" CHECK ("platform"."organization_payments"."amount" > 0),
	CONSTRAINT "organization_payments_period_check" CHECK ("platform"."organization_payments"."period_to" >= "platform"."organization_payments"."period_from"),
	CONSTRAINT "organization_payments_method_check" CHECK ("platform"."organization_payments"."method" IN ('bank_transfer', 'upi', 'card', 'cash', 'cheque', 'other'))
);
--> statement-breakpoint
CREATE TABLE "sys"."admin_password_resets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"admin_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_password_resets_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."member_followups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"topic" varchar(20) NOT NULL,
	"channel" varchar(20) NOT NULL,
	"note" varchar(500),
	"next_on" date,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_followups_topic_check" CHECK ("app"."member_followups"."topic" IN ('renewal', 'dues', 'no_show', 'assessment', 'general')),
	CONSTRAINT "member_followups_channel_check" CHECK ("app"."member_followups"."channel" IN ('whatsapp', 'call', 'in_person', 'email', 'sms'))
);
--> statement-breakpoint
ALTER TABLE "app"."visit_credits" DROP CONSTRAINT "visit_credits_kind_check";--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "timezone" varchar(64) DEFAULT 'Asia/Kolkata' NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "trial_ends_on" date;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "paid_until" date;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "notice" text;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD COLUMN "max_admins" integer;--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD COLUMN "price" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD COLUMN "billing_cycle" varchar(10);--> statement-breakpoint
ALTER TABLE "org"."admins" ADD COLUMN "permissions" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."clinic_settings" ADD COLUMN "logo_data_url" text;--> statement-breakpoint
ALTER TABLE "app"."members" ADD COLUMN "referred_by" varchar(200);--> statement-breakpoint
ALTER TABLE "app"."members" ADD COLUMN "coach_id" uuid;--> statement-breakpoint
ALTER TABLE "app"."members" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "app"."members" ADD COLUMN "language" varchar(5);--> statement-breakpoint
ALTER TABLE "app"."members" ADD COLUMN "anonymized_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."registration_requests" ADD COLUMN "referred_by" varchar(200);--> statement-breakpoint
ALTER TABLE "app"."registration_requests" ADD COLUMN "details" jsonb;--> statement-breakpoint
ALTER TABLE "app"."visit_sessions" ADD COLUMN "reversed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."visit_sessions" ADD COLUMN "reversed_by" uuid;--> statement-breakpoint
ALTER TABLE "app"."visit_sessions" ADD COLUMN "reverse_reason" varchar(300);--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD COLUMN "written_off" numeric(12, 2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD COLUMN "write_off_reason" varchar(300);--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD COLUMN "seller_gstin" varchar(15);--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD COLUMN "sac_code" varchar(10);--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD COLUMN "paused_from" date;--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD COLUMN "paused_until" date;--> statement-breakpoint
ALTER TABLE "app"."nutrition_assessments" ADD COLUMN "voided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."nutrition_assessments" ADD COLUMN "voided_by" uuid;--> statement-breakpoint
ALTER TABLE "app"."nutrition_assessments" ADD COLUMN "void_reason" varchar(300);--> statement-breakpoint
ALTER TABLE "platform"."organization_payments" ADD CONSTRAINT "organization_payments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."member_followups" ADD CONSTRAINT "member_followups_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."member_followups" ADD CONSTRAINT "member_followups_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "organization_payments_org_idx" ON "platform"."organization_payments" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "admin_password_resets_admin_idx" ON "sys"."admin_password_resets" USING btree ("admin_id","created_at");--> statement-breakpoint
CREATE INDEX "member_followups_member_idx" ON "app"."member_followups" USING btree ("clinic_id","member_id","created_at");--> statement-breakpoint
CREATE INDEX "member_followups_next_idx" ON "app"."member_followups" USING btree ("clinic_id","next_on");--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD CONSTRAINT "plans_max_admins_check" CHECK ("platform"."plans"."max_admins" IS NULL OR "platform"."plans"."max_admins" BETWEEN 1 AND 10000);--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD CONSTRAINT "plans_price_check" CHECK ("platform"."plans"."price" IS NULL OR "platform"."plans"."price" >= 0);--> statement-breakpoint
ALTER TABLE "platform"."plans" ADD CONSTRAINT "plans_cycle_check" CHECK ("platform"."plans"."billing_cycle" IS NULL OR "platform"."plans"."billing_cycle" IN ('monthly', 'quarterly', 'yearly'));--> statement-breakpoint
ALTER TABLE "app"."visit_credits" ADD CONSTRAINT "visit_credits_kind_check" CHECK ("app"."visit_credits"."kind" IN ('allocate', 'reserve', 'consume', 'release', 'adjust', 'carry_over', 'expire', 'reverse'));--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD CONSTRAINT "invoices_written_off_check" CHECK ("app"."invoices"."written_off" >= 0 AND "app"."invoices"."amount_paid" + "app"."invoices"."written_off" <= "app"."invoices"."total");--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD CONSTRAINT "subscriptions_pause_check" CHECK (("app"."subscriptions"."paused_from" IS NULL) = ("app"."subscriptions"."paused_until" IS NULL) AND ("app"."subscriptions"."paused_until" IS NULL OR "app"."subscriptions"."paused_until" >= "app"."subscriptions"."paused_from"));--> statement-breakpoint
-- New club permissions for the built-in roles of clubs that already exist
-- (new clubs copy them from lib/access/roles.ts).
INSERT INTO "app"."role_permissions" ("clinic_id", "role_id", "permission")
SELECT r."clinic_id", r."id", p.permission
FROM "app"."roles" r
JOIN (VALUES
  ('club_manager', 'attendance:free_trial'),
  ('club_manager', 'attendance:override'),
  ('club_manager', 'members:status'),
  ('club_manager', 'members:privacy'),
  ('club_manager', 'members:body'),
  ('club_manager', 'packages:adjust'),
  ('reception', 'attendance:free_trial'),
  ('coach', 'members:body')
) AS p(role_key, permission) ON p.role_key = r."key"
WHERE r."is_system"
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- Existing non-owner admins keep everything they could do before permission sets existed.
UPDATE "org"."admins" SET "permissions" = '["finance","packages","settings","staff"]'::jsonb WHERE NOT "is_owner";
