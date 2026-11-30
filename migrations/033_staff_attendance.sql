BEGIN;

CREATE TABLE IF NOT EXISTS "public"."staff_attendance_records" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "staff_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "attendance_date" date NOT NULL,
    "status" varchar(20) NOT NULL
        CHECK ("status" IN ('present', 'absent', 'half_day', 'leave')),
    "recorded_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "staff_attendance_branch_staff_date_unique"
        UNIQUE ("branch_id", "staff_id", "attendance_date")
);

CREATE INDEX IF NOT EXISTS "staff_attendance_branch_date_idx"
    ON "public"."staff_attendance_records" ("branch_id", "attendance_date");

COMMIT;
