BEGIN;

CREATE TABLE IF NOT EXISTS "public"."branch_daily_expense_settings" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "effective_from" date NOT NULL,
    "daily_rent" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("daily_rent" >= 0),
    "daily_electricity_bill" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("daily_electricity_bill" >= 0),
    "daily_maintenance" numeric(14,2) NOT NULL DEFAULT 0 CHECK ("daily_maintenance" >= 0),
    "created_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "updated_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "branch_daily_expense_settings_branch_date_unique"
        UNIQUE ("branch_id", "effective_from")
);

CREATE INDEX IF NOT EXISTS "branch_daily_expense_settings_effective_idx"
    ON "public"."branch_daily_expense_settings" ("branch_id", "effective_from");

COMMIT;
