BEGIN;

CREATE SEQUENCE IF NOT EXISTS "public"."stock_category_code_seq" AS bigint;

DO $$
DECLARE
    category_table_missing boolean := to_regclass('"public"."stock_categories"') IS NULL;
BEGIN
    IF category_table_missing THEN
        CREATE TABLE "public"."stock_categories" (
            "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            "name" varchar(80) NOT NULL,
            "category_code" varchar(32) NOT NULL DEFAULT 'CAT-' || CASE
                WHEN nextval('public.stock_category_code_seq'::regclass) < 1000000
                    THEN lpad(currval('public.stock_category_code_seq'::regclass)::text, 6, '0')
                ELSE currval('public.stock_category_code_seq'::regclass)::text
            END,
            "description" varchar(255),
            "image_url" varchar(2048),
            "display_order" integer NOT NULL,
            "createdAt" timestamptz NOT NULL DEFAULT now(),
            "updatedAt" timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT "stock_categories_display_order_unique"
                UNIQUE ("display_order") DEFERRABLE INITIALLY DEFERRED,
            CONSTRAINT "stock_categories_display_order_positive"
                CHECK ("display_order" >= 1)
        );

        IF to_regclass('"public"."stock_items"') IS NOT NULL THEN
            CREATE TEMP TABLE stock_category_recovery ON COMMIT DROP AS
            WITH category_sources AS (
                SELECT
                    "categoryId" AS source_id,
                    MIN(COALESCE(NULLIF(BTRIM("category"), ''), 'General')) AS source_name
                FROM "public"."stock_items"
                WHERE "categoryId" IS NOT NULL
                GROUP BY "categoryId"
            ),
            ranked_sources AS (
                SELECT
                    source_id,
                    source_name,
                    first_value(source_id) OVER name_order AS canonical_id,
                    first_value(source_name) OVER name_order AS canonical_name,
                    ROW_NUMBER() OVER name_order AS name_rank
                FROM category_sources
                WINDOW name_order AS (
                    PARTITION BY LOWER(source_name)
                    ORDER BY source_id
                )
            )
            SELECT
                source_id,
                source_name,
                canonical_id,
                canonical_name,
                name_rank
            FROM ranked_sources;

            INSERT INTO "public"."stock_categories" ("id", "name", "display_order")
            SELECT
                canonical_id,
                canonical_name,
                ROW_NUMBER() OVER (
                    ORDER BY LOWER(canonical_name), canonical_name, canonical_id
                )::integer
            FROM stock_category_recovery
            WHERE name_rank = 1;

            UPDATE "public"."stock_items" AS item
            SET "categoryId" = recovery.canonical_id,
                "category" = recovery.canonical_name
            FROM stock_category_recovery AS recovery
            WHERE item."categoryId" = recovery.source_id;

            DROP TABLE stock_category_recovery;
        END IF;

        INSERT INTO "public"."stock_categories" ("name", "display_order")
        SELECT 'General', 1
        WHERE NOT EXISTS (SELECT 1 FROM "public"."stock_categories");
    END IF;
END;
$$;

ALTER TABLE "public"."stock_categories"
    ALTER COLUMN "category_code" SET DEFAULT 'CAT-' || CASE
        WHEN nextval('public.stock_category_code_seq'::regclass) < 1000000
            THEN lpad(currval('public.stock_category_code_seq'::regclass)::text, 6, '0')
        ELSE currval('public.stock_category_code_seq'::regclass)::text
    END;

SELECT setval(
    'public.stock_category_code_seq'::regclass,
    COALESCE(MAX(substring("category_code" FROM '^CAT-([0-9]+)$')::bigint), 0) + 1,
    false
)
FROM "public"."stock_categories";

CREATE UNIQUE INDEX IF NOT EXISTS "stock_categories_name_lower_unique"
    ON "public"."stock_categories" (LOWER("name"));
CREATE UNIQUE INDEX IF NOT EXISTS "stock_categories_category_code_unique"
    ON "public"."stock_categories" ("category_code");
CREATE INDEX IF NOT EXISTS "stock_categories_display_order_idx"
    ON "public"."stock_categories" ("display_order");

DO $$
BEGIN
    IF to_regclass('"public"."stock_items"') IS NOT NULL
       AND NOT EXISTS (
            SELECT 1
            FROM pg_constraint
            WHERE conname = 'stock_items_category_id_fkey'
              AND conrelid = '"public"."stock_items"'::regclass
       ) THEN
        ALTER TABLE "public"."stock_items"
            ADD CONSTRAINT "stock_items_category_id_fkey"
            FOREIGN KEY ("categoryId")
            REFERENCES "public"."stock_categories" ("id")
            ON DELETE RESTRICT;
    END IF;
END;
$$;

COMMIT;
