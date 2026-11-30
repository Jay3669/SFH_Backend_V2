BEGIN;

ALTER TABLE "public"."production_sales"
    ADD COLUMN IF NOT EXISTS "order_type" varchar(16) NOT NULL DEFAULT 'takeaway';

UPDATE "public"."production_sales"
SET "order_type" = 'takeaway'
WHERE "order_type" IS NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'production_sales_order_type_check'
          AND conrelid = '"public"."production_sales"'::regclass
    ) THEN
        ALTER TABLE "public"."production_sales"
            ADD CONSTRAINT "production_sales_order_type_check"
            CHECK ("order_type" IN ('dine_in', 'takeaway'));
    END IF;
END
$$;

CREATE TABLE IF NOT EXISTS "public"."production_sale_corrections" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "sale_id" uuid NOT NULL REFERENCES "public"."production_sales" ("id") ON DELETE RESTRICT,
    "source" varchar(24) NOT NULL CHECK ("source" IN ('manager_request', 'admin_direct')),
    "status" varchar(16) NOT NULL DEFAULT 'pending'
        CHECK ("status" IN ('pending', 'approved', 'declined')),
    "reason" varchar(500) NOT NULL,
    "review_note" varchar(500),
    "requested_by_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "reviewed_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "original_snapshot" jsonb NOT NULL,
    "requested_changes" jsonb NOT NULL,
    "applied_changes" jsonb,
    "final_snapshot" jsonb,
    "payment_changes" jsonb NOT NULL DEFAULT '[]'::jsonb,
    "settlement_status" varchar(16) NOT NULL DEFAULT 'not_required'
        CHECK ("settlement_status" IN ('not_required', 'pending', 'settled')),
    "settled_by_user_id" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "settled_at" timestamptz,
    "settlement_date" date,
    "settlement_note" varchar(500),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "production_sale_corrections_source_status_check"
        CHECK (
            ("source" = 'manager_request' AND "status" IN ('pending', 'approved', 'declined')) OR
            ("source" = 'admin_direct' AND "status" = 'approved')
        )
);

CREATE INDEX IF NOT EXISTS "production_sale_corrections_sale_created_idx"
    ON "public"."production_sale_corrections" ("sale_id", "createdAt" DESC);
CREATE INDEX IF NOT EXISTS "production_sale_corrections_branch_status_created_idx"
    ON "public"."production_sale_corrections" ("branch_id", "status", "createdAt" DESC);
CREATE UNIQUE INDEX IF NOT EXISTS "production_sale_corrections_one_pending_per_sale"
    ON "public"."production_sale_corrections" ("sale_id")
    WHERE "status" = 'pending';

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cash_drawer_transactions_transaction_type_check'
          AND conrelid = '"public"."cash_drawer_transactions"'::regclass
    ) THEN
        ALTER TABLE "public"."cash_drawer_transactions"
            DROP CONSTRAINT "cash_drawer_transactions_transaction_type_check";
    END IF;
END
$$;

ALTER TABLE "public"."cash_drawer_transactions"
    ADD CONSTRAINT "cash_drawer_transactions_transaction_type_check"
    CHECK ("transaction_type" IN (
        'opening_float', 'customer_cash_received', 'change_given', 'additional_float',
        'approved_withdrawal', 'adjustment_in', 'adjustment_out', 'float_return',
        'sales_handover', 'sale_correction_in', 'sale_correction_out'
    ));

ALTER TABLE "public"."notifications"
    ADD COLUMN IF NOT EXISTS "action_url" varchar(500);

COMMIT;
