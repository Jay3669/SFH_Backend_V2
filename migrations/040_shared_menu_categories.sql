BEGIN;

WITH ranked_categories AS (
    SELECT
        category."id",
        first_value(category."id") OVER category_order AS canonical_id,
        first_value(category."name") OVER category_order AS canonical_name
    FROM "public"."menu_categories" AS category
    LEFT JOIN "public"."branches" AS main_branch
        ON main_branch."code" = 'MAIN'
    WINDOW category_order AS (
        PARTITION BY LOWER(category."name")
        ORDER BY
            CASE WHEN category."branch_id" = main_branch."id" THEN 0 ELSE 1 END,
            category."createdAt",
            category."id"
    )
)
UPDATE "public"."menu_items" AS item
SET "categoryId" = ranked.canonical_id,
    "category" = ranked.canonical_name
FROM ranked_categories AS ranked
WHERE item."categoryId" = ranked."id";

WITH ranked_categories AS (
    SELECT
        category."id",
        first_value(category."id") OVER category_order AS canonical_id
    FROM "public"."menu_categories" AS category
    LEFT JOIN "public"."branches" AS main_branch
        ON main_branch."code" = 'MAIN'
    WINDOW category_order AS (
        PARTITION BY LOWER(category."name")
        ORDER BY
            CASE WHEN category."branch_id" = main_branch."id" THEN 0 ELSE 1 END,
            category."createdAt",
            category."id"
    )
)
DELETE FROM "public"."menu_categories" AS category
USING ranked_categories AS ranked
WHERE category."id" = ranked."id"
  AND ranked."id" <> ranked.canonical_id;

DROP INDEX IF EXISTS "public"."menu_categories_branch_name_lower_unique";
ALTER TABLE "public"."menu_categories"
    DROP COLUMN IF EXISTS "branch_id";
CREATE UNIQUE INDEX IF NOT EXISTS "menu_categories_name_lower_unique"
    ON "public"."menu_categories" (LOWER("name"));

COMMIT;
