BEGIN;

CREATE TABLE IF NOT EXISTS "public"."branch_investment_settings" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL UNIQUE REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "investment_amount" numeric(14, 2) NOT NULL DEFAULT 0
        CHECK ("investment_amount" >= 0),
    "collection_percentage" numeric(5, 2) NOT NULL DEFAULT 0
        CHECK ("collection_percentage" >= 0 AND "collection_percentage" <= 100),
    "updated_by" uuid REFERENCES "public"."users" ("id") ON DELETE SET NULL,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "public"."branch_investment_collections" (
    "id" uuid PRIMARY KEY,
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "production_date" date NOT NULL,
    "net_profit" numeric(14, 2) NOT NULL,
    "collection_percentage" numeric(5, 2) NOT NULL
        CHECK ("collection_percentage" >= 0 AND "collection_percentage" <= 100),
    "calculated_amount" numeric(14, 2) NOT NULL CHECK ("calculated_amount" > 0),
    "collected_amount" numeric(14, 2) NOT NULL CHECK ("collected_amount" > 0),
    "pending_before" numeric(14, 2) NOT NULL CHECK ("pending_before" >= 0),
    "pending_after" numeric(14, 2) NOT NULL CHECK ("pending_after" >= 0),
    "actor_user_id" uuid NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "branch_investment_collections_branch_date_unique"
        UNIQUE ("branch_id", "production_date")
);

CREATE INDEX IF NOT EXISTS "branch_investment_collections_branch_date_idx"
    ON "public"."branch_investment_collections" ("branch_id", "production_date" DESC);

CREATE INDEX IF NOT EXISTS "branch_investment_collections_branch_created_idx"
    ON "public"."branch_investment_collections" ("branch_id", "createdAt");

COMMIT;
