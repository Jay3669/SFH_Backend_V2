BEGIN;

ALTER TABLE "public"."application_settings"
    ADD COLUMN IF NOT EXISTS "nextEmployeeNumber" bigint NOT NULL DEFAULT 1;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'application_settings_next_employee_number_positive'
          AND conrelid = '"public"."application_settings"'::regclass
    ) THEN
        ALTER TABLE "public"."application_settings"
            ADD CONSTRAINT "application_settings_next_employee_number_positive"
            CHECK ("nextEmployeeNumber" > 0);
    END IF;
END
$$;

DO $$
DECLARE
    duplicate_employee_id text;
    maximum_suffix numeric;
BEGIN
    SELECT "employeeId" INTO duplicate_employee_id
    FROM "public"."staff_profiles"
    WHERE "employeeId" IS NOT NULL
    GROUP BY "employeeId"
    HAVING COUNT(*) > 1
    LIMIT 1;

    IF duplicate_employee_id IS NOT NULL THEN
        RAISE EXCEPTION
            'Cannot enable globally unique employee IDs: duplicate value "%" exists in staff_profiles.',
            duplicate_employee_id;
    END IF;

    SELECT COALESCE(MAX(substring("employeeId" FROM '([0-9]+)$')::numeric), 0)
    INTO maximum_suffix
    FROM "public"."staff_profiles"
    WHERE "employeeId" ~ '[0-9]+$';

    IF maximum_suffix >= 9223372036854775807 THEN
        RAISE EXCEPTION 'Cannot initialize employee ID sequence: existing numeric suffix exceeds bigint capacity.';
    END IF;

    UPDATE "public"."application_settings"
    SET "nextEmployeeNumber" = GREATEST("nextEmployeeNumber", maximum_suffix::bigint + 1),
        "settings" = jsonb_set(
            COALESCE("settings", '{}'::jsonb),
            '{staff}',
            COALESCE("settings"->'staff', '{}'::jsonb) ||
                jsonb_build_object(
                    'employeeIdPrefix',
                    COALESCE(NULLIF("settings"->'staff'->>'employeeIdPrefix', ''), 'SFH000')
                ),
            true
        )
    WHERE "id" = 1;
END
$$;

DROP INDEX IF EXISTS "public"."staff_profiles_branch_employee_id_unique";
CREATE UNIQUE INDEX IF NOT EXISTS "staff_profiles_employeeId_unique"
    ON "public"."staff_profiles" ("employeeId");

COMMIT;
