ALTER TABLE "platform"."clinics" DROP CONSTRAINT "clinics_status_check";--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD COLUMN "suspended_by" varchar(20);--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD COLUMN "closed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD COLUMN "closed_reason" text;--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD CONSTRAINT "clinics_suspended_by_check" CHECK ("platform"."clinics"."suspended_by" IS NULL OR "platform"."clinics"."suspended_by" IN ('platform', 'organization'));--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD CONSTRAINT "clinics_status_check" CHECK ("platform"."clinics"."status" IN ('active', 'suspended', 'closed'));--> statement-breakpoint
UPDATE "platform"."clinics" SET "suspended_by" = 'platform' WHERE "status" = 'suspended' AND "suspended_by" IS NULL;