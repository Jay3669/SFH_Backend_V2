BEGIN;

ALTER TABLE "public"."cash_drawers"
    ADD COLUMN IF NOT EXISTS "branch_id" uuid;

UPDATE "public"."cash_drawers" drawer
SET "branch_id" = staff."branch_id"
FROM "public"."users" staff
WHERE drawer."branch_id" IS NULL
  AND drawer."cashier_id" = staff."id"
  AND staff."branch_id" IS NOT NULL;

UPDATE "public"."cash_drawers"
SET "branch_id" = (SELECT "id" FROM "public"."branches" WHERE "code" = 'MAIN')
WHERE "branch_id" IS NULL;

ALTER TABLE "public"."cash_drawers"
    ALTER COLUMN "branch_id" SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'cash_drawers_branch_id_fkey'
          AND conrelid = 'public.cash_drawers'::regclass
    ) THEN
        ALTER TABLE "public"."cash_drawers"
            ADD CONSTRAINT "cash_drawers_branch_id_fkey"
            FOREIGN KEY ("branch_id") REFERENCES "public"."branches" ("id") ON DELETE RESTRICT;
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS "cash_drawers_branch_date_idx"
    ON "public"."cash_drawers" ("branch_id", "business_date");

COMMIT;
