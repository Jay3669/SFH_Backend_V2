BEGIN;

CREATE TABLE IF NOT EXISTS "public"."expense_categories" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "name" varchar(80) NOT NULL,
    "is_default" boolean NOT NULL DEFAULT false,
    "is_active" boolean NOT NULL DEFAULT true,
    "created_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "expense_categories_global_name_unique"
    ON "public"."expense_categories" (lower("name")) WHERE "branch_id" IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "expense_categories_branch_name_unique"
    ON "public"."expense_categories" ("branch_id", lower("name")) WHERE "branch_id" IS NOT NULL;

INSERT INTO "public"."expense_categories"
    ("id", "branch_id", "name", "is_default", "is_active", "createdAt", "updatedAt")
VALUES
    ('03400000-0000-4000-8000-000000000001', NULL, 'Vegetables & Fruits', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000002', NULL, 'Meat & Poultry', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000003', NULL, 'Groceries', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000004', NULL, 'Dairy Products', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000005', NULL, 'Beverages', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000006', NULL, 'Staff Expenses', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000007', NULL, 'Electricity', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000008', NULL, 'Water', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000009', NULL, 'Gas & Fuel', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000010', NULL, 'Rent', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000011', NULL, 'Maintenance', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000012', NULL, 'Cleaning', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000013', NULL, 'Packaging', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000014', NULL, 'Transportation', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000015', NULL, 'Marketing', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000016', NULL, 'Internet & Phone', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000017', NULL, 'Equipment', true, true, now(), now()),
    ('03400000-0000-4000-8000-000000000018', NULL, 'Miscellaneous', true, true, now(), now())
ON CONFLICT DO NOTHING;

INSERT INTO "public"."expense_categories"
    ("id", "branch_id", "name", "is_default", "is_active", "createdAt", "updatedAt")
SELECT
    md5('legacy-category:' || lower(trim("category")))::uuid,
    NULL,
    trim("category"),
    false,
    true,
    now(),
    now()
FROM "public"."operating_expenses"
WHERE trim("category") <> ''
GROUP BY lower(trim("category")), trim("category")
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS "public"."expense_vendors" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "name" varchar(160) NOT NULL,
    "contact" varchar(80),
    "is_active" boolean NOT NULL DEFAULT true,
    "created_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "expense_vendors_branch_name_unique"
    ON "public"."expense_vendors" ("branch_id", lower("name"));

ALTER TABLE "public"."operating_expenses"
    ADD COLUMN IF NOT EXISTS "expense_number" varchar(40),
    ADD COLUMN IF NOT EXISTS "expense_name" varchar(160),
    ADD COLUMN IF NOT EXISTS "expense_time" time,
    ADD COLUMN IF NOT EXISTS "category_id" uuid REFERENCES "public"."expense_categories" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "quantity" numeric(14, 3),
    ADD COLUMN IF NOT EXISTS "unit" varchar(24),
    ADD COLUMN IF NOT EXISTS "unit_price" numeric(14, 2),
    ADD COLUMN IF NOT EXISTS "payment_method" varchar(24),
    ADD COLUMN IF NOT EXISTS "paid_to" varchar(160),
    ADD COLUMN IF NOT EXISTS "vendor_id" uuid REFERENCES "public"."expense_vendors" ("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "invoice_number" varchar(80),
    ADD COLUMN IF NOT EXISTS "approval_status" varchar(24) NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS "payment_status" varchar(24) NOT NULL DEFAULT 'paid',
    ADD COLUMN IF NOT EXISTS "updated_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "submitted_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "approved_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS "approved_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "rejection_reason" varchar(1000),
    ADD COLUMN IF NOT EXISTS "request_key" uuid,
    ADD COLUMN IF NOT EXISTS "correction_of_expense_id" uuid REFERENCES "public"."operating_expenses" ("id") ON DELETE RESTRICT;

UPDATE "public"."operating_expenses" AS expense
SET
    "expense_name" = COALESCE(NULLIF(trim(expense."description"), ''), expense."category"),
    "expense_number" = 'LEGACY-' || upper(substr(md5(expense."id"::text), 1, 10)),
    "payment_method" = 'cash',
    "category_id" = category."id",
    "submitted_at" = expense."createdAt",
    "approved_at" = expense."createdAt",
    "approved_by" = expense."createdBy",
    "updated_by" = expense."createdBy"
FROM "public"."expense_categories" AS category
WHERE expense."category_id" IS NULL
  AND lower(category."name") = lower(trim(expense."category"))
  AND category."branch_id" IS NULL;

UPDATE "public"."operating_expenses"
SET
    "expense_name" = COALESCE(NULLIF(trim("description"), ''), "category"),
    "expense_number" = 'LEGACY-' || upper(substr(md5("id"::text), 1, 10)),
    "payment_method" = COALESCE("payment_method", 'cash'),
    "submitted_at" = COALESCE("submitted_at", "createdAt"),
    "approved_at" = COALESCE("approved_at", "createdAt"),
    "approved_by" = COALESCE("approved_by", "createdBy"),
    "updated_by" = COALESCE("updated_by", "createdBy")
WHERE "expense_name" IS NULL OR "expense_number" IS NULL OR "payment_method" IS NULL;

ALTER TABLE "public"."operating_expenses"
    ALTER COLUMN "expense_name" SET NOT NULL,
    ALTER COLUMN "expense_number" SET NOT NULL,
    ALTER COLUMN "payment_method" SET NOT NULL,
    ALTER COLUMN "description" TYPE varchar(1000),
    ADD CONSTRAINT "operating_expenses_approval_status_check"
        CHECK ("approval_status" IN ('draft', 'pending_approval', 'approved', 'rejected', 'cancelled')),
    ADD CONSTRAINT "operating_expenses_payment_status_check"
        CHECK ("payment_status" IN ('unpaid', 'partially_paid', 'paid', 'reversed')),
    ADD CONSTRAINT "operating_expenses_payment_method_check"
        CHECK ("payment_method" IN ('cash', 'upi', 'card', 'bank_transfer', 'credit')),
    ADD CONSTRAINT "operating_expenses_quantity_positive_check"
        CHECK ("quantity" IS NULL OR "quantity" > 0),
    ADD CONSTRAINT "operating_expenses_unit_price_positive_check"
        CHECK ("unit_price" IS NULL OR "unit_price" >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS "operating_expenses_branch_number_unique"
    ON "public"."operating_expenses" ("branch_id", "expense_number");
CREATE UNIQUE INDEX IF NOT EXISTS "operating_expenses_submission_unique"
    ON "public"."operating_expenses" ("branch_id", "createdBy", "request_key")
    WHERE "request_key" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "operating_expenses_branch_status_date_idx"
    ON "public"."operating_expenses" ("branch_id", "approval_status", "expenseDate");
CREATE INDEX IF NOT EXISTS "operating_expenses_vendor_idx"
    ON "public"."operating_expenses" ("branch_id", "vendor_id");

CREATE TABLE IF NOT EXISTS "public"."expense_payments" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "expense_id" uuid NOT NULL REFERENCES "public"."operating_expenses" ("id") ON DELETE RESTRICT,
    "amount" numeric(14, 2) NOT NULL CHECK ("amount" > 0),
    "payment_method" varchar(24) NOT NULL
        CHECK ("payment_method" IN ('cash', 'upi', 'card', 'bank_transfer')),
    "reference_number" varchar(100),
    "paid_at" timestamptz NOT NULL,
    "recorded_by" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "status" varchar(16) NOT NULL DEFAULT 'completed'
        CHECK ("status" IN ('completed', 'reversed')),
    "reversed_at" timestamptz,
    "reversed_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "reversal_reason" varchar(1000),
    "request_key" uuid,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "expense_payments_branch_paid_at_idx"
    ON "public"."expense_payments" ("branch_id", "paid_at");
CREATE INDEX IF NOT EXISTS "expense_payments_expense_status_idx"
    ON "public"."expense_payments" ("expense_id", "status");
CREATE UNIQUE INDEX IF NOT EXISTS "expense_payments_request_unique"
    ON "public"."expense_payments" ("branch_id", "expense_id", "request_key")
    WHERE "request_key" IS NOT NULL;

INSERT INTO "public"."expense_payments"
    ("id", "branch_id", "expense_id", "amount", "payment_method", "paid_at", "recorded_by", "status", "createdAt", "updatedAt")
SELECT
    md5('legacy-payment:' || expense."id"::text)::uuid,
    expense."branch_id",
    expense."id",
    expense."amount",
    'cash',
    (expense."expenseDate"::timestamp AT TIME ZONE 'Asia/Kolkata'),
    expense."createdBy",
    'completed',
    expense."createdAt",
    expense."updatedAt"
FROM "public"."operating_expenses" AS expense
WHERE expense."approval_status" = 'approved'
  AND expense."payment_status" = 'paid'
  AND expense."branch_id" IS NOT NULL
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "public"."expense_approvals" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "expense_id" uuid NOT NULL REFERENCES "public"."operating_expenses" ("id") ON DELETE RESTRICT,
    "action" varchar(32) NOT NULL
        CHECK ("action" IN ('submitted', 'approved', 'rejected', 'admin_override_approved', 'admin_override_rejected', 'cancelled')),
    "actor_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "reason" varchar(1000),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "expense_approvals_expense_date_idx"
    ON "public"."expense_approvals" ("expense_id", "createdAt");

CREATE TABLE IF NOT EXISTS "public"."expense_attachments" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "expense_id" uuid NOT NULL REFERENCES "public"."operating_expenses" ("id") ON DELETE RESTRICT,
    "file_name" varchar(255) NOT NULL,
    "mime_type" varchar(100) NOT NULL,
    "file_size" integer NOT NULL CHECK ("file_size" > 0),
    "file_data" bytea NOT NULL,
    "uploaded_by" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "expense_attachments_expense_idx"
    ON "public"."expense_attachments" ("expense_id");

CREATE TABLE IF NOT EXISTS "public"."expense_audit_logs" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "expense_id" uuid NOT NULL REFERENCES "public"."operating_expenses" ("id") ON DELETE RESTRICT,
    "actor_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "action" varchar(48) NOT NULL,
    "changes" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "expense_audit_logs_expense_date_idx"
    ON "public"."expense_audit_logs" ("expense_id", "createdAt");

CREATE TABLE IF NOT EXISTS "public"."branch_expense_settings" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL UNIQUE REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "per_expense_limit" numeric(14, 2) NOT NULL DEFAULT 0 CHECK ("per_expense_limit" >= 0),
    "daily_limit" numeric(14, 2) NOT NULL DEFAULT 0 CHECK ("daily_limit" >= 0),
    "receipt_required_above" numeric(14, 2) CHECK ("receipt_required_above" IS NULL OR "receipt_required_above" >= 0),
    "updated_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "public"."branch_expense_settings" ("id", "branch_id", "createdAt", "updatedAt")
SELECT md5('branch-expense-settings:' || branch."id"::text)::uuid, branch."id", now(), now()
FROM "public"."branches" AS branch
ON CONFLICT ("branch_id") DO NOTHING;

COMMIT;
