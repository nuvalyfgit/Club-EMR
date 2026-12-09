CREATE SCHEMA "app";
--> statement-breakpoint
CREATE SCHEMA "org";
--> statement-breakpoint
CREATE SCHEMA "platform";
--> statement-breakpoint
CREATE SCHEMA "sys";
--> statement-breakpoint
CREATE TABLE "platform"."clinic_seat_limits" (
	"clinic_id" uuid NOT NULL,
	"role_key" varchar(50) NOT NULL,
	"max_users" integer,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinic_seat_limits_clinic_id_role_key_pk" PRIMARY KEY("clinic_id","role_key"),
	CONSTRAINT "clinic_seat_limits_max_check" CHECK ("platform"."clinic_seat_limits"."max_users" IS NULL OR "platform"."clinic_seat_limits"."max_users" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "platform"."clinics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(200) NOT NULL,
	"code" varchar(40) NOT NULL,
	"qr_token" varchar(64) NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"contact_name" varchar(200),
	"contact_email" varchar(255),
	"contact_phone" varchar(50),
	"suspended_at" timestamp with time zone,
	"suspended_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinics_status_check" CHECK ("platform"."clinics"."status" IN ('active', 'suspended')),
	CONSTRAINT "clinics_code_format_check" CHECK ("platform"."clinics"."code" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$')
);
--> statement-breakpoint
CREATE TABLE "platform"."operators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" varchar(255) NOT NULL,
	"name" varchar(200) NOT NULL,
	"password_hash" text NOT NULL,
	"role" varchar(30) NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"last_login_at" timestamp with time zone,
	"mfa_secret" text,
	"mfa_pending_secret" text,
	"mfa_enabled_at" timestamp with time zone,
	"mfa_last_step" integer,
	"mfa_recovery_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_verified_at" timestamp with time zone,
	"email_code_hash" varchar(64),
	"email_code_expires_at" timestamp with time zone,
	"email_code_sent_at" timestamp with time zone,
	"email_code_attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "operators_role_check" CHECK ("platform"."operators"."role" IN ('platform_admin', 'operator')),
	CONSTRAINT "operators_status_check" CHECK ("platform"."operators"."status" IN ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "platform"."organizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(200) NOT NULL,
	"code" varchar(40) NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"plan_id" uuid,
	"contact_name" varchar(200),
	"contact_email" varchar(255),
	"contact_phone" varchar(50),
	"suspended_at" timestamp with time zone,
	"suspended_reason" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "organizations_status_check" CHECK ("platform"."organizations"."status" IN ('active', 'suspended')),
	CONSTRAINT "organizations_code_format_check" CHECK ("platform"."organizations"."code" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$')
);
--> statement-breakpoint
CREATE TABLE "platform"."plan_modules" (
	"plan_id" uuid NOT NULL,
	"module" varchar(50) NOT NULL,
	CONSTRAINT "plan_modules_plan_id_module_pk" PRIMARY KEY("plan_id","module")
);
--> statement-breakpoint
CREATE TABLE "platform"."plan_seat_limits" (
	"plan_id" uuid NOT NULL,
	"role_key" varchar(50) NOT NULL,
	"max_users" integer NOT NULL,
	CONSTRAINT "plan_seat_limits_plan_id_role_key_pk" PRIMARY KEY("plan_id","role_key"),
	CONSTRAINT "plan_seat_limits_max_check" CHECK ("platform"."plan_seat_limits"."max_users" BETWEEN 0 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "platform"."plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"max_clubs" integer,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_max_clubs_check" CHECK ("platform"."plans"."max_clubs" IS NULL OR "platform"."plans"."max_clubs" BETWEEN 1 AND 10000)
);
--> statement-breakpoint
CREATE TABLE "platform"."audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"operator_id" uuid,
	"action" varchar(100) NOT NULL,
	"target_type" varchar(50),
	"target_id" varchar(100),
	"outcome" varchar(20) DEFAULT 'success' NOT NULL,
	"details" jsonb,
	"ip_address" varchar(45),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "platform_audit_outcome_check" CHECK ("platform"."audit_events"."outcome" IN ('success', 'denied', 'error'))
);
--> statement-breakpoint
CREATE TABLE "org"."admin_clubs" (
	"organization_id" uuid NOT NULL,
	"admin_id" uuid NOT NULL,
	"clinic_id" uuid NOT NULL,
	CONSTRAINT "admin_clubs_admin_id_clinic_id_pk" PRIMARY KEY("admin_id","clinic_id")
);
--> statement-breakpoint
CREATE TABLE "org"."admins" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"name" varchar(200) NOT NULL,
	"phone" varchar(50),
	"password_hash" text NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"is_owner" boolean DEFAULT false NOT NULL,
	"all_clubs" boolean DEFAULT true NOT NULL,
	"can_view_nutrition" boolean DEFAULT false NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"last_login_at" timestamp with time zone,
	"mfa_secret" text,
	"mfa_pending_secret" text,
	"mfa_enabled_at" timestamp with time zone,
	"mfa_last_step" integer,
	"mfa_recovery_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admins_org_id_id_key" UNIQUE("organization_id","id"),
	CONSTRAINT "admins_status_check" CHECK ("org"."admins"."status" IN ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "org"."club_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" varchar(100) NOT NULL,
	"clinic_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org"."audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"admin_id" uuid,
	"action" varchar(100) NOT NULL,
	"target_type" varchar(50),
	"target_id" varchar(100),
	"clinic_id" uuid,
	"outcome" varchar(20) DEFAULT 'success' NOT NULL,
	"details" jsonb,
	"ip_address" varchar(45),
	"user_agent" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "org_audit_outcome_check" CHECK ("org"."audit_events"."outcome" IN ('success', 'denied', 'error'))
);
--> statement-breakpoint
CREATE TABLE "org"."counters" (
	"organization_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "counters_organization_id_key_pk" PRIMARY KEY("organization_id","key")
);
--> statement-breakpoint
CREATE TABLE "org"."settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."role_permissions" (
	"clinic_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"permission" varchar(60) NOT NULL,
	CONSTRAINT "role_permissions_role_id_permission_pk" PRIMARY KEY("role_id","permission")
);
--> statement-breakpoint
CREATE TABLE "app"."roles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"key" varchar(50) NOT NULL,
	"name" varchar(100) NOT NULL,
	"description" text,
	"is_system" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "roles_clinic_id_id_key" UNIQUE("clinic_id","id")
);
--> statement-breakpoint
CREATE TABLE "app"."user_roles" (
	"clinic_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_roles_user_id_role_id_pk" PRIMARY KEY("user_id","role_id")
);
--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"must_change_password" boolean DEFAULT true NOT NULL,
	"session_version" integer DEFAULT 1 NOT NULL,
	"first_name" varchar(100) NOT NULL,
	"last_name" varchar(100) NOT NULL,
	"phone" varchar(50),
	"title" varchar(20),
	"last_login_at" timestamp with time zone,
	"password_changed_at" timestamp with time zone,
	"mfa_secret" text,
	"mfa_pending_secret" text,
	"mfa_enabled_at" timestamp with time zone,
	"mfa_last_step" integer,
	"mfa_recovery_hashes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"email_verified_at" timestamp with time zone,
	"email_code_hash" varchar(64),
	"email_code_expires_at" timestamp with time zone,
	"email_code_sent_at" timestamp with time zone,
	"email_code_attempts" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_clinic_id_id_key" UNIQUE("clinic_id","id"),
	CONSTRAINT "users_status_check" CHECK ("app"."users"."status" IN ('active', 'disabled'))
);
--> statement-breakpoint
CREATE TABLE "app"."clinic_counters" (
	"clinic_id" uuid NOT NULL,
	"key" varchar(40) NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "clinic_counters_clinic_id_key_pk" PRIMARY KEY("clinic_id","key")
);
--> statement-breakpoint
CREATE TABLE "app"."clinic_settings" (
	"clinic_id" uuid PRIMARY KEY NOT NULL,
	"display_name" varchar(200) NOT NULL,
	"address_line" text,
	"city" varchar(100),
	"phone" varchar(50),
	"email" varchar(255),
	"timezone" varchar(64) DEFAULT 'Asia/Kolkata' NOT NULL,
	"opening_hours" varchar(200),
	"letterhead_text" text,
	"footer_text" text,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"checkin_secret" text NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."club_rules" (
	"clinic_id" uuid PRIMARY KEY NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."idempotency_keys" (
	"clinic_id" uuid NOT NULL,
	"scope" varchar(40) NOT NULL,
	"key" varchar(64) NOT NULL,
	"fingerprint" varchar(64) NOT NULL,
	"result" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_clinic_id_scope_key_pk" PRIMARY KEY("clinic_id","scope","key")
);
--> statement-breakpoint
CREATE TABLE "app"."audit_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"actor_type" varchar(20) DEFAULT 'staff' NOT NULL,
	"actor_user_id" uuid,
	"action" varchar(100) NOT NULL,
	"target_type" varchar(50),
	"target_id" varchar(100),
	"member_id" uuid,
	"outcome" varchar(20) DEFAULT 'success' NOT NULL,
	"severity" varchar(20) DEFAULT 'info' NOT NULL,
	"details" jsonb,
	"ip_address" varchar(45),
	"user_agent" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_outcome_check" CHECK ("app"."audit_events"."outcome" IN ('success', 'denied', 'error')),
	CONSTRAINT "audit_severity_check" CHECK ("app"."audit_events"."severity" IN ('info', 'warning', 'critical')),
	CONSTRAINT "audit_actor_type_check" CHECK ("app"."audit_events"."actor_type" IN ('staff', 'admin', 'member', 'system'))
);
--> statement-breakpoint
CREATE TABLE "sys"."rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."consent_notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"purpose" varchar(30) NOT NULL,
	"version" integer NOT NULL,
	"text" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_notices_purpose_check" CHECK ("app"."consent_notices"."purpose" IN ('data_collection', 'assessment', 'sharing'))
);
--> statement-breakpoint
CREATE TABLE "app"."member_consents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_id" uuid,
	"request_id" uuid,
	"purpose" varchar(30) NOT NULL,
	"notice_version" integer NOT NULL,
	"granted" boolean NOT NULL,
	"source" varchar(20) NOT NULL,
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_consents_purpose_check" CHECK ("app"."member_consents"."purpose" IN ('data_collection', 'assessment', 'sharing')),
	CONSTRAINT "member_consents_source_check" CHECK ("app"."member_consents"."source" IN ('member', 'reception')),
	CONSTRAINT "member_consents_subject_check" CHECK ("app"."member_consents"."member_id" IS NOT NULL OR "app"."member_consents"."request_id" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "app"."members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_code" varchar(30) NOT NULL,
	"full_name" varchar(200) NOT NULL,
	"mobile" varchar(20) NOT NULL,
	"email" varchar(255),
	"sex" varchar(10),
	"date_of_birth" date,
	"age" integer,
	"age_recorded_on" date,
	"weight_kg" numeric(5, 1),
	"height_cm" numeric(5, 1),
	"notes" text,
	"status" varchar(20) DEFAULT 'active' NOT NULL,
	"device_version" integer DEFAULT 1 NOT NULL,
	"next_assessment_on" date,
	"source" varchar(20) DEFAULT 'qr' NOT NULL,
	"approved_by" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "members_clinic_id_uq" UNIQUE("clinic_id","id"),
	CONSTRAINT "members_status_check" CHECK ("app"."members"."status" IN ('active', 'inactive', 'blocked')),
	CONSTRAINT "members_sex_check" CHECK ("app"."members"."sex" IS NULL OR "app"."members"."sex" IN ('male', 'female', 'other')),
	CONSTRAINT "members_source_check" CHECK ("app"."members"."source" IN ('qr', 'reception', 'import')),
	CONSTRAINT "members_age_check" CHECK ("app"."members"."age" IS NULL OR "app"."members"."age" BETWEEN 1 AND 120),
	CONSTRAINT "members_weight_check" CHECK ("app"."members"."weight_kg" IS NULL OR "app"."members"."weight_kg" BETWEEN 10 AND 400),
	CONSTRAINT "members_height_check" CHECK ("app"."members"."height_cm" IS NULL OR "app"."members"."height_cm" BETWEEN 50 AND 250)
);
--> statement-breakpoint
CREATE TABLE "app"."registration_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"status" varchar(30) DEFAULT 'pending' NOT NULL,
	"full_name" varchar(200) NOT NULL,
	"mobile" varchar(20) NOT NULL,
	"email" varchar(255),
	"sex" varchar(10),
	"age" integer,
	"weight_kg" numeric(5, 1),
	"height_cm" numeric(5, 1),
	"extra" jsonb,
	"consent_given" boolean NOT NULL,
	"notice_version" integer NOT NULL,
	"correction_note" varchar(500),
	"decision_reason" varchar(500),
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"member_id" uuid,
	"access_token_hash" varchar(64) NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "registration_status_check" CHECK ("app"."registration_requests"."status" IN ('pending', 'correction_requested', 'approved', 'rejected', 'withdrawn')),
	CONSTRAINT "registration_consent_check" CHECK ("app"."registration_requests"."consent_given"),
	CONSTRAINT "registration_sex_check" CHECK ("app"."registration_requests"."sex" IS NULL OR "app"."registration_requests"."sex" IN ('male', 'female', 'other'))
);
--> statement-breakpoint
CREATE TABLE "app"."visit_credits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"subscription_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"session_id" uuid,
	"kind" varchar(20) NOT NULL,
	"visits" integer NOT NULL,
	"reason" varchar(300),
	"recorded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_credits_kind_check" CHECK ("app"."visit_credits"."kind" IN ('allocate', 'reserve', 'consume', 'release', 'adjust', 'carry_over', 'expire'))
);
--> statement-breakpoint
CREATE TABLE "app"."visit_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"subscription_id" uuid,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"billing_status" varchar(20) NOT NULL,
	"check_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"check_out_at" timestamp with time zone,
	"duration_minutes" integer,
	"check_in_source" varchar(20) NOT NULL,
	"check_in_by" uuid,
	"check_out_source" varchar(20),
	"check_out_by" uuid,
	"closed_reason" varchar(20),
	"invoice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "visit_status_check" CHECK ("app"."visit_sessions"."status" IN ('open', 'closed')),
	CONSTRAINT "visit_billing_check" CHECK ("app"."visit_sessions"."billing_status" IN ('covered', 'to_bill', 'billed', 'free_trial', 'waived')),
	CONSTRAINT "visit_source_check" CHECK ("app"."visit_sessions"."check_in_source" IN ('member', 'reception')),
	CONSTRAINT "visit_closed_check" CHECK (("app"."visit_sessions"."status" = 'open') = ("app"."visit_sessions"."check_out_at" IS NULL)),
	CONSTRAINT "visit_order_check" CHECK ("app"."visit_sessions"."check_out_at" IS NULL OR "app"."visit_sessions"."check_out_at" >= "app"."visit_sessions"."check_in_at")
);
--> statement-breakpoint
CREATE TABLE "app"."invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"number" varchar(40) NOT NULL,
	"member_id" uuid NOT NULL,
	"subscription_id" uuid,
	"kind" varchar(20) NOT NULL,
	"description" varchar(300) NOT NULL,
	"status" varchar(10) DEFAULT 'issued' NOT NULL,
	"subtotal" numeric(12, 2) NOT NULL,
	"discount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"discount_reason" varchar(300),
	"tax_rate" numeric(5, 2) DEFAULT '0' NOT NULL,
	"tax_inclusive" boolean DEFAULT true NOT NULL,
	"tax_amount" numeric(12, 2) DEFAULT '0' NOT NULL,
	"total" numeric(12, 2) NOT NULL,
	"amount_paid" numeric(12, 2) DEFAULT '0' NOT NULL,
	"due_on" date,
	"issued_by" uuid,
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_by" uuid,
	"voided_at" timestamp with time zone,
	"void_reason" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_clinic_id_uq" UNIQUE("clinic_id","id"),
	CONSTRAINT "invoices_kind_check" CHECK ("app"."invoices"."kind" IN ('package', 'single_visit', 'other')),
	CONSTRAINT "invoices_status_check" CHECK ("app"."invoices"."status" IN ('issued', 'void')),
	CONSTRAINT "invoices_amounts_check" CHECK ("app"."invoices"."subtotal" >= 0 AND "app"."invoices"."discount" >= 0 AND "app"."invoices"."discount" <= "app"."invoices"."subtotal" AND "app"."invoices"."tax_amount" >= 0 AND "app"."invoices"."total" >= 0),
	CONSTRAINT "invoices_paid_check" CHECK ("app"."invoices"."amount_paid" >= 0 AND "app"."invoices"."amount_paid" <= "app"."invoices"."total"),
	CONSTRAINT "invoices_void_check" CHECK (("app"."invoices"."status" = 'void') = ("app"."invoices"."voided_at" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "app"."membership_plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"template_key" uuid,
	"name" varchar(120) NOT NULL,
	"description" text,
	"price" numeric(12, 2) NOT NULL,
	"paid_visits" integer NOT NULL,
	"free_visits" integer DEFAULT 0 NOT NULL,
	"validity_days" integer NOT NULL,
	"assessments_included" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "membership_plans_clinic_id_uq" UNIQUE("clinic_id","id"),
	CONSTRAINT "membership_plans_price_check" CHECK ("app"."membership_plans"."price" >= 0),
	CONSTRAINT "membership_plans_visits_check" CHECK ("app"."membership_plans"."paid_visits" >= 0 AND "app"."membership_plans"."free_visits" >= 0 AND "app"."membership_plans"."paid_visits" + "app"."membership_plans"."free_visits" BETWEEN 1 AND 1000),
	CONSTRAINT "membership_plans_validity_check" CHECK ("app"."membership_plans"."validity_days" BETWEEN 1 AND 3660),
	CONSTRAINT "membership_plans_assess_check" CHECK ("app"."membership_plans"."assessments_included" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE TABLE "app"."payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" varchar(10) DEFAULT 'payment' NOT NULL,
	"method" varchar(20) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"reference" varchar(120),
	"note" varchar(300),
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"received_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_kind_check" CHECK ("app"."payments"."kind" IN ('payment', 'refund')),
	CONSTRAINT "payments_method_check" CHECK ("app"."payments"."method" IN ('cash', 'upi', 'card', 'bank_transfer', 'other')),
	CONSTRAINT "payments_amount_check" CHECK ("app"."payments"."amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "app"."subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"plan_id" uuid NOT NULL,
	"invoice_id" uuid,
	"status" varchar(20) DEFAULT 'pending_payment' NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"visits_allocated" integer DEFAULT 0 NOT NULL,
	"visits_consumed" integer DEFAULT 0 NOT NULL,
	"visits_reserved" integer DEFAULT 0 NOT NULL,
	"carried_over" integer DEFAULT 0 NOT NULL,
	"assessments_allocated" integer DEFAULT 0 NOT NULL,
	"assessments_used" integer DEFAULT 0 NOT NULL,
	"plan_snapshot" jsonb NOT NULL,
	"activated_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" varchar(300),
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscriptions_clinic_id_uq" UNIQUE("clinic_id","id"),
	CONSTRAINT "subscriptions_status_check" CHECK ("app"."subscriptions"."status" IN ('pending_payment', 'active', 'expired', 'cancelled')),
	CONSTRAINT "subscriptions_counters_check" CHECK ("app"."subscriptions"."visits_consumed" >= 0 AND "app"."subscriptions"."visits_reserved" >= 0 AND "app"."subscriptions"."visits_consumed" + "app"."subscriptions"."visits_reserved" <= "app"."subscriptions"."visits_allocated"),
	CONSTRAINT "subscriptions_assess_check" CHECK ("app"."subscriptions"."assessments_used" >= 0 AND "app"."subscriptions"."assessments_used" <= "app"."subscriptions"."assessments_allocated"),
	CONSTRAINT "subscriptions_dates_check" CHECK ("app"."subscriptions"."ends_on" IS NULL OR "app"."subscriptions"."starts_on" IS NULL OR "app"."subscriptions"."ends_on" >= "app"."subscriptions"."starts_on")
);
--> statement-breakpoint
CREATE TABLE "app"."assessment_corrections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"before" jsonb NOT NULL,
	"after" jsonb NOT NULL,
	"reason" varchar(500) NOT NULL,
	"corrected_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."nutrition_assessments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"assessed_on" date NOT NULL,
	"age_years" integer NOT NULL,
	"sex" varchar(10) NOT NULL,
	"height_cm" numeric(5, 1) NOT NULL,
	"weight_kg" numeric(5, 1) NOT NULL,
	"body_fat_pct" numeric(4, 1),
	"visceral_fat" numeric(4, 1),
	"muscle_mass_kg" numeric(5, 1),
	"skeletal_muscle_pct" numeric(4, 1),
	"tsf_mm" numeric(4, 1),
	"body_water_pct" numeric(4, 1),
	"bone_mass_kg" numeric(4, 1),
	"metabolic_age" integer,
	"waist_cm" numeric(5, 1),
	"device_bmr" integer,
	"device_model" varchar(80),
	"bmi" numeric(4, 1) NOT NULL,
	"bmr_estimate" integer NOT NULL,
	"indicators" jsonb NOT NULL,
	"goals" varchar(300),
	"observations" text,
	"recommendations" text,
	"next_assessment_on" date,
	"consent_recorded" boolean NOT NULL,
	"subscription_id" uuid,
	"version" integer DEFAULT 1 NOT NULL,
	"assessed_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "assessments_sex_check" CHECK ("app"."nutrition_assessments"."sex" IN ('male', 'female')),
	CONSTRAINT "assessments_consent_check" CHECK ("app"."nutrition_assessments"."consent_recorded"),
	CONSTRAINT "assessments_height_check" CHECK ("app"."nutrition_assessments"."height_cm" BETWEEN 50 AND 250),
	CONSTRAINT "assessments_weight_check" CHECK ("app"."nutrition_assessments"."weight_kg" BETWEEN 10 AND 400),
	CONSTRAINT "assessments_fat_check" CHECK ("app"."nutrition_assessments"."body_fat_pct" IS NULL OR "app"."nutrition_assessments"."body_fat_pct" BETWEEN 1 AND 75),
	CONSTRAINT "assessments_water_check" CHECK ("app"."nutrition_assessments"."body_water_pct" IS NULL OR "app"."nutrition_assessments"."body_water_pct" BETWEEN 20 AND 80)
);
--> statement-breakpoint
CREATE TABLE "app"."nutrition_reference_ranges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"measurement" varchar(40) NOT NULL,
	"unit" varchar(20) NOT NULL,
	"sex" varchar(10) DEFAULT 'any' NOT NULL,
	"age_min" integer DEFAULT 0 NOT NULL,
	"age_max" integer DEFAULT 120 NOT NULL,
	"low" numeric(8, 2),
	"high" numeric(8, 2),
	"very_high" numeric(8, 2),
	"source" varchar(200),
	"version" integer DEFAULT 1 NOT NULL,
	"retired_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nutrition_ranges_sex_check" CHECK ("app"."nutrition_reference_ranges"."sex" IN ('any', 'male', 'female')),
	CONSTRAINT "nutrition_ranges_age_check" CHECK ("app"."nutrition_reference_ranges"."age_min" >= 0 AND "app"."nutrition_reference_ranges"."age_max" <= 150 AND "app"."nutrition_reference_ranges"."age_min" <= "app"."nutrition_reference_ranges"."age_max"),
	CONSTRAINT "nutrition_ranges_order_check" CHECK (("app"."nutrition_reference_ranges"."low" IS NULL OR "app"."nutrition_reference_ranges"."high" IS NULL OR "app"."nutrition_reference_ranges"."low" <= "app"."nutrition_reference_ranges"."high") AND ("app"."nutrition_reference_ranges"."high" IS NULL OR "app"."nutrition_reference_ranges"."very_high" IS NULL OR "app"."nutrition_reference_ranges"."high" <= "app"."nutrition_reference_ranges"."very_high"))
);
--> statement-breakpoint
CREATE TABLE "app"."report_shares" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"clinic_id" uuid NOT NULL,
	"assessment_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"token_hash" varchar(64) NOT NULL,
	"channel" varchar(20) NOT NULL,
	"recipient" varchar(255),
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"open_count" integer DEFAULT 0 NOT NULL,
	"last_opened_at" timestamp with time zone,
	"failed_checks" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_shares_channel_check" CHECK ("app"."report_shares"."channel" IN ('link', 'whatsapp', 'email'))
);
--> statement-breakpoint
ALTER TABLE "platform"."clinic_seat_limits" ADD CONSTRAINT "clinic_seat_limits_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."clinics" ADD CONSTRAINT "clinics_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."organizations" ADD CONSTRAINT "organizations_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."plan_modules" ADD CONSTRAINT "plan_modules_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "platform"."plan_seat_limits" ADD CONSTRAINT "plan_seat_limits_plan_id_plans_id_fk" FOREIGN KEY ("plan_id") REFERENCES "platform"."plans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."admin_clubs" ADD CONSTRAINT "admin_clubs_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."admin_clubs" ADD CONSTRAINT "admin_clubs_admin_fk" FOREIGN KEY ("organization_id","admin_id") REFERENCES "org"."admins"("organization_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."admins" ADD CONSTRAINT "admins_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."club_groups" ADD CONSTRAINT "club_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."audit_events" ADD CONSTRAINT "audit_events_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."counters" ADD CONSTRAINT "counters_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org"."settings" ADD CONSTRAINT "settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "platform"."organizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."role_permissions" ADD CONSTRAINT "role_permissions_role_fk" FOREIGN KEY ("clinic_id","role_id") REFERENCES "app"."roles"("clinic_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."roles" ADD CONSTRAINT "roles_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_roles" ADD CONSTRAINT "user_roles_user_fk" FOREIGN KEY ("clinic_id","user_id") REFERENCES "app"."users"("clinic_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."user_roles" ADD CONSTRAINT "user_roles_role_fk" FOREIGN KEY ("clinic_id","role_id") REFERENCES "app"."roles"("clinic_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."users" ADD CONSTRAINT "users_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."clinic_counters" ADD CONSTRAINT "clinic_counters_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."clinic_settings" ADD CONSTRAINT "clinic_settings_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."club_rules" ADD CONSTRAINT "club_rules_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."audit_events" ADD CONSTRAINT "audit_events_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."consent_notices" ADD CONSTRAINT "consent_notices_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."member_consents" ADD CONSTRAINT "member_consents_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."member_consents" ADD CONSTRAINT "member_consents_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."members" ADD CONSTRAINT "members_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."registration_requests" ADD CONSTRAINT "registration_requests_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."registration_requests" ADD CONSTRAINT "registration_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_credits" ADD CONSTRAINT "visit_credits_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_sessions" ADD CONSTRAINT "visit_sessions_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."visit_sessions" ADD CONSTRAINT "visit_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD CONSTRAINT "invoices_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invoices" ADD CONSTRAINT "invoices_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."membership_plans" ADD CONSTRAINT "membership_plans_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."payments" ADD CONSTRAINT "payments_invoice_fk" FOREIGN KEY ("clinic_id","invoice_id") REFERENCES "app"."invoices"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD CONSTRAINT "subscriptions_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD CONSTRAINT "subscriptions_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."subscriptions" ADD CONSTRAINT "subscriptions_plan_fk" FOREIGN KEY ("clinic_id","plan_id") REFERENCES "app"."membership_plans"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."assessment_corrections" ADD CONSTRAINT "assessment_corrections_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."nutrition_assessments" ADD CONSTRAINT "nutrition_assessments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."nutrition_assessments" ADD CONSTRAINT "assessments_member_fk" FOREIGN KEY ("clinic_id","member_id") REFERENCES "app"."members"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."nutrition_reference_ranges" ADD CONSTRAINT "nutrition_reference_ranges_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."report_shares" ADD CONSTRAINT "report_shares_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "platform"."clinics"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "clinics_code_idx" ON "platform"."clinics" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "clinics_qr_token_idx" ON "platform"."clinics" USING btree ("qr_token");--> statement-breakpoint
CREATE INDEX "clinics_organization_idx" ON "platform"."clinics" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "operators_email_lower_idx" ON "platform"."operators" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "organizations_code_idx" ON "platform"."organizations" USING btree ("code");--> statement-breakpoint
CREATE UNIQUE INDEX "plans_name_lower_idx" ON "platform"."plans" USING btree (lower("name"));--> statement-breakpoint
CREATE INDEX "platform_audit_created_idx" ON "platform"."audit_events" USING btree ("created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "admins_email_lower_idx" ON "org"."admins" USING btree (lower("email"));--> statement-breakpoint
CREATE UNIQUE INDEX "club_groups_org_name_idx" ON "org"."club_groups" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "org_audit_org_time_idx" ON "org"."audit_events" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_clinic_key_idx" ON "app"."roles" USING btree ("clinic_id","key");--> statement-breakpoint
CREATE INDEX "user_roles_role_idx" ON "app"."user_roles" USING btree ("role_id");--> statement-breakpoint
CREATE UNIQUE INDEX "users_clinic_email_idx" ON "app"."users" USING btree ("clinic_id",lower("email"));--> statement-breakpoint
CREATE INDEX "audit_clinic_time_idx" ON "app"."audit_events" USING btree ("clinic_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_clinic_member_idx" ON "app"."audit_events" USING btree ("clinic_id","member_id","created_at");--> statement-breakpoint
CREATE INDEX "audit_clinic_actor_idx" ON "app"."audit_events" USING btree ("clinic_id","actor_user_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "consent_notices_uq" ON "app"."consent_notices" USING btree ("clinic_id","purpose","version");--> statement-breakpoint
CREATE INDEX "member_consents_member_idx" ON "app"."member_consents" USING btree ("clinic_id","member_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "members_clinic_code_uq" ON "app"."members" USING btree ("clinic_id","member_code");--> statement-breakpoint
CREATE INDEX "members_clinic_mobile_idx" ON "app"."members" USING btree ("clinic_id","mobile");--> statement-breakpoint
CREATE INDEX "members_clinic_name_idx" ON "app"."members" USING btree ("clinic_id",lower("full_name"));--> statement-breakpoint
CREATE UNIQUE INDEX "registration_token_uq" ON "app"."registration_requests" USING btree ("access_token_hash");--> statement-breakpoint
CREATE INDEX "registration_clinic_status_idx" ON "app"."registration_requests" USING btree ("clinic_id","status","submitted_at");--> statement-breakpoint
CREATE INDEX "registration_clinic_mobile_idx" ON "app"."registration_requests" USING btree ("clinic_id","mobile");--> statement-breakpoint
CREATE INDEX "visit_credits_sub_idx" ON "app"."visit_credits" USING btree ("clinic_id","subscription_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "visit_one_open_per_member_uq" ON "app"."visit_sessions" USING btree ("clinic_id","member_id") WHERE "app"."visit_sessions"."status" = 'open';--> statement-breakpoint
CREATE INDEX "visit_clinic_time_idx" ON "app"."visit_sessions" USING btree ("clinic_id","check_in_at");--> statement-breakpoint
CREATE INDEX "visit_clinic_member_idx" ON "app"."visit_sessions" USING btree ("clinic_id","member_id","check_in_at");--> statement-breakpoint
CREATE INDEX "visit_clinic_open_idx" ON "app"."visit_sessions" USING btree ("clinic_id") WHERE "app"."visit_sessions"."status" = 'open';--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_clinic_number_uq" ON "app"."invoices" USING btree ("clinic_id","number");--> statement-breakpoint
CREATE INDEX "invoices_clinic_time_idx" ON "app"."invoices" USING btree ("clinic_id","issued_at");--> statement-breakpoint
CREATE INDEX "invoices_member_idx" ON "app"."invoices" USING btree ("clinic_id","member_id","issued_at");--> statement-breakpoint
CREATE UNIQUE INDEX "membership_plans_name_uq" ON "app"."membership_plans" USING btree ("clinic_id",lower("name"));--> statement-breakpoint
CREATE INDEX "membership_plans_template_idx" ON "app"."membership_plans" USING btree ("template_key");--> statement-breakpoint
CREATE INDEX "payments_clinic_time_idx" ON "app"."payments" USING btree ("clinic_id","received_at");--> statement-breakpoint
CREATE INDEX "payments_invoice_idx" ON "app"."payments" USING btree ("clinic_id","invoice_id");--> statement-breakpoint
CREATE INDEX "subscriptions_member_idx" ON "app"."subscriptions" USING btree ("clinic_id","member_id","created_at");--> statement-breakpoint
CREATE INDEX "subscriptions_clinic_status_idx" ON "app"."subscriptions" USING btree ("clinic_id","status","ends_on");--> statement-breakpoint
CREATE INDEX "assessment_corrections_idx" ON "app"."assessment_corrections" USING btree ("clinic_id","assessment_id","created_at");--> statement-breakpoint
CREATE INDEX "assessments_member_idx" ON "app"."nutrition_assessments" USING btree ("clinic_id","member_id","assessed_on");--> statement-breakpoint
CREATE INDEX "assessments_clinic_time_idx" ON "app"."nutrition_assessments" USING btree ("clinic_id","assessed_on");--> statement-breakpoint
CREATE INDEX "nutrition_ranges_lookup_idx" ON "app"."nutrition_reference_ranges" USING btree ("clinic_id","measurement") WHERE "app"."nutrition_reference_ranges"."retired_at" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "report_shares_token_uq" ON "app"."report_shares" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "report_shares_assessment_idx" ON "app"."report_shares" USING btree ("clinic_id","assessment_id");