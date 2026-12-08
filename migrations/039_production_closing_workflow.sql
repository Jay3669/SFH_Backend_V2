BEGIN;

ALTER TABLE "public"."production_days"
    ADD COLUMN IF NOT EXISTS "status" varchar(24) NOT NULL DEFAULT 'open',
    ADD COLUMN IF NOT EXISTS "submitted_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "submitted_by" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "approved_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "approved_by" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "rejection_reason" varchar(1000),
    ADD COLUMN IF NOT EXISTS "closing_remarks" varchar(2000),
    ADD COLUMN IF NOT EXISTS "reopened_at" timestamptz,
    ADD COLUMN IF NOT EXISTS "reopened_by" uuid REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    ADD COLUMN IF NOT EXISTS "reopen_reason" varchar(1000);

UPDATE "public"."production_days"
SET "status" = CASE WHEN "isClosed" THEN 'closed' ELSE 'open' END
WHERE "status" = 'open' AND "isClosed" = true;

ALTER TABLE "public"."production_records"
    ADD COLUMN IF NOT EXISTS "is_carry_forward" boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "source_production_date" date;

ALTER TABLE "public"."production_day_items"
    ADD COLUMN IF NOT EXISTS "openingPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "physicalRemainingPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "remainingPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "carryForwardPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "staffConsumptionPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "complimentaryPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "otherConsumptionPlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "differencePlates" numeric(14,3) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "carryForwardNotes" varchar(1000),
    ADD COLUMN IF NOT EXISTS "discrepancyReason" varchar(1000);

DO $$
DECLARE
    unique_constraint_name text;
BEGIN
    FOR unique_constraint_name IN
        SELECT constraint_row.conname
        FROM pg_constraint AS constraint_row
        WHERE constraint_row.conrelid = '"public"."production_day_items"'::regclass
          AND constraint_row.contype = 'u'
          AND (
              SELECT array_agg(attribute_row.attname::text ORDER BY attribute_row.attname::text)
              FROM unnest(constraint_row.conkey) AS key_column(attnum)
              JOIN pg_attribute AS attribute_row
                ON attribute_row.attrelid = constraint_row.conrelid
               AND attribute_row.attnum = key_column.attnum
          ) = ARRAY['menuItemId', 'productionDate']::text[]
    LOOP
        EXECUTE format('ALTER TABLE "public"."production_day_items" DROP CONSTRAINT %I', unique_constraint_name);
    END LOOP;
END
$$;
DROP INDEX IF EXISTS "public"."production_day_items_date_menu_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "production_day_items_branch_date_menu_unique"
    ON "public"."production_day_items" ("branch_id", "productionDate", "menuItemId");

CREATE INDEX IF NOT EXISTS "production_days_branch_status_date_idx"
    ON "public"."production_days" ("branch_id", "status", "productionDate");
CREATE INDEX IF NOT EXISTS "production_records_branch_carry_forward_date_idx"
    ON "public"."production_records" ("branch_id", "is_carry_forward", "productionDate");

CREATE TABLE IF NOT EXISTS "public"."production_day_closing_events" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "production_date" date NOT NULL,
    "action" varchar(24) NOT NULL,
    "actor_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "reason" varchar(1000),
    "snapshot" jsonb NOT NULL DEFAULT '{}'::jsonb,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "production_day_closing_events_day_fkey"
        FOREIGN KEY ("branch_id", "production_date")
        REFERENCES "public"."production_days" ("branch_id", "productionDate")
        ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS "production_day_closing_events_branch_date_idx"
    ON "public"."production_day_closing_events" ("branch_id", "production_date", "createdAt");

CREATE TABLE IF NOT EXISTS "public"."production_carry_forwards" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "source_production_date" date NOT NULL,
    "destination_production_date" date NOT NULL,
    "menu_item_id" uuid NOT NULL REFERENCES "public"."menu_items" ("id") ON DELETE RESTRICT,
    "production_record_id" uuid NOT NULL REFERENCES "public"."production_records" ("id") ON DELETE RESTRICT,
    "closing_event_id" uuid NOT NULL REFERENCES "public"."production_day_closing_events" ("id") ON DELETE RESTRICT,
    "quantity" numeric(14,3) NOT NULL CHECK ("quantity" > 0),
    "cost_per_plate" numeric(14,2) NOT NULL CHECK ("cost_per_plate" >= 0),
    "status" varchar(16) NOT NULL DEFAULT 'approved',
    "requested_by" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "approved_by" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "production_carry_forwards_day_fkey"
        FOREIGN KEY ("branch_id", "source_production_date")
        REFERENCES "public"."production_days" ("branch_id", "productionDate")
        ON DELETE RESTRICT,
    CONSTRAINT "production_carry_forwards_source_destination_menu_unique"
        UNIQUE ("branch_id", "source_production_date", "destination_production_date", "menu_item_id")
);
CREATE INDEX IF NOT EXISTS "production_carry_forwards_destination_idx"
    ON "public"."production_carry_forwards" ("branch_id", "destination_production_date", "status");

COMMIT;
