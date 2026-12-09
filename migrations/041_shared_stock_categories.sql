BEGIN;

WITH ranked_categories AS (
    SELECT
        category."id",
        first_value(category."id") OVER category_order AS canonical_id,
        first_value(category."name") OVER category_order AS canonical_name
    FROM "public"."stock_categories" AS category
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
UPDATE "public"."stock_items" AS item
SET "categoryId" = ranked.canonical_id,
    "category" = ranked.canonical_name
FROM ranked_categories AS ranked
WHERE item."categoryId" = ranked."id";

WITH ranked_categories AS (
    SELECT
        category."id",
        first_value(category."id") OVER category_order AS canonical_id
    FROM "public"."stock_categories" AS category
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
DELETE FROM "public"."stock_categories" AS category
USING ranked_categories AS ranked
WHERE category."id" = ranked."id"
  AND ranked."id" <> ranked.canonical_id;

WITH ordered_categories AS (
    SELECT
        "id",
        ROW_NUMBER() OVER (
            ORDER BY "display_order" ASC, "name" ASC, "id" ASC
        )::integer AS next_order
    FROM "public"."stock_categories"
)
UPDATE "public"."stock_categories" AS category
SET "display_order" = ordered_categories.next_order
FROM ordered_categories
WHERE category."id" = ordered_categories."id";

ALTER TABLE "public"."stock_categories"
    DROP COLUMN IF EXISTS "branch_id";

COMMIT;
