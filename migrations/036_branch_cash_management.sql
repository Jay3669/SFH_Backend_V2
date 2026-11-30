BEGIN;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "public"."cash_drawers"
        GROUP BY "branch_id", "business_date"
        HAVING COUNT(*) > 1
    ) THEN
        RAISE EXCEPTION 'Duplicate cash drawers exist for a branch and business date; reconcile these sessions before applying migration 036.';
    END IF;
END
$$;

ALTER TABLE "public"."cash_drawers"
    ALTER COLUMN "status" TYPE varchar(24),
    ADD COLUMN IF NOT EXISTS "issued_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "received_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "opening_confirmed_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "closing_submitted_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "verified_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "verified_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "closing_notes" varchar(1000);

ALTER TABLE "public"."production_sales"
    ADD COLUMN IF NOT EXISTS "cash_received" numeric(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "change_given" numeric(14,2) NOT NULL DEFAULT 0;

UPDATE "public"."cash_drawers"
SET "issued_by_user_id" = COALESCE("issued_by_user_id", "cashier_id"),
    "received_by_user_id" = COALESCE("received_by_user_id", "cashier_id"),
    "opening_confirmed_at" = COALESCE("opening_confirmed_at", "opened_at");

CREATE UNIQUE INDEX IF NOT EXISTS "cash_drawers_branch_business_date_unique"
    ON "public"."cash_drawers" ("branch_id", "business_date");

CREATE TABLE IF NOT EXISTS "public"."cash_drawer_transactions" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "cash_drawer_id" uuid NOT NULL REFERENCES "public"."cash_drawers" ("id") ON DELETE RESTRICT,
    "transaction_type" varchar(32) NOT NULL
        CHECK ("transaction_type" IN (
            'opening_float', 'customer_cash_received', 'change_given', 'additional_float',
            'approved_withdrawal', 'adjustment_in', 'adjustment_out', 'float_return', 'sales_handover'
        )),
    "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
    "reference" varchar(120),
    "related_sale_id" uuid REFERENCES "public"."production_sales" ("id") ON DELETE RESTRICT,
    "description" varchar(500),
    "created_by_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cash_drawer_transactions_session_created_idx"
    ON "public"."cash_drawer_transactions" ("cash_drawer_id", "createdAt");
CREATE INDEX IF NOT EXISTS "cash_drawer_transactions_branch_type_created_idx"
    ON "public"."cash_drawer_transactions" ("branch_id", "transaction_type", "createdAt");

CREATE TABLE IF NOT EXISTS "public"."cash_drawer_denominations" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "cash_drawer_id" uuid NOT NULL REFERENCES "public"."cash_drawers" ("id") ON DELETE RESTRICT,
    "stage" varchar(16) NOT NULL CHECK ("stage" IN ('opening', 'closing')),
    "denomination" numeric(8,2) NOT NULL CHECK ("denomination" > 0),
    "quantity" integer NOT NULL CHECK ("quantity" >= 0),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "cash_drawer_denominations_session_stage_denom_unique"
        UNIQUE ("cash_drawer_id", "stage", "denomination")
);

CREATE TABLE IF NOT EXISTS "public"."cash_drawer_handovers" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "cash_drawer_id" uuid NOT NULL REFERENCES "public"."cash_drawers" ("id") ON DELETE RESTRICT,
    "handover_type" varchar(24) NOT NULL CHECK ("handover_type" IN (
        'opening_float', 'additional_float', 'float_return', 'sales_handover'
    )),
    "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
    "sender_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "receiver_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "status" varchar(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'confirmed')),
    "confirmed_at" timestamptz,
    "notes" varchar(500),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "cash_drawer_handovers_different_parties"
        CHECK ("sender_user_id" <> "receiver_user_id")
);

CREATE INDEX IF NOT EXISTS "cash_drawer_handovers_receiver_status_idx"
    ON "public"."cash_drawer_handovers" ("receiver_user_id", "status", "createdAt");
CREATE INDEX IF NOT EXISTS "cash_drawer_handovers_branch_created_idx"
    ON "public"."cash_drawer_handovers" ("branch_id", "createdAt");

CREATE TABLE IF NOT EXISTS "public"."cash_drawer_adjustments" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "cash_drawer_id" uuid NOT NULL REFERENCES "public"."cash_drawers" ("id") ON DELETE RESTRICT,
    "direction" varchar(8) NOT NULL CHECK ("direction" IN ('in', 'out')),
    "amount" numeric(14,2) NOT NULL CHECK ("amount" > 0),
    "reason" varchar(500) NOT NULL,
    "status" varchar(16) NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'approved', 'rejected')),
    "requested_by_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "reviewed_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "reviewed_at" timestamptz,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS "cash_drawer_adjustments_session_status_idx"
    ON "public"."cash_drawer_adjustments" ("cash_drawer_id", "status", "createdAt");

COMMIT;