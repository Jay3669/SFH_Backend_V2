BEGIN;

CREATE TABLE "public"."stock_item_catalogs" (
    "id" uuid PRIMARY KEY,
    "item_code" varchar(32) NOT NULL,
    "name" varchar(120) NOT NULL,
    "sku" varchar(64),
    "categoryId" uuid NOT NULL REFERENCES "public"."stock_categories" ("id") ON DELETE RESTRICT,
    "category" varchar(80) NOT NULL,
    "unit" varchar(24) NOT NULL,
    "image_url" varchar(2048),
    "display_order" integer NOT NULL DEFAULT 0 CHECK ("display_order" >= 0),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "stock_item_catalogs_item_code_unique"
    ON "public"."stock_item_catalogs" ("item_code");
CREATE UNIQUE INDEX "stock_item_catalogs_sku_unique"
    ON "public"."stock_item_catalogs" ("sku")
    WHERE "sku" IS NOT NULL;

ALTER TABLE "public"."stock_items"
    ADD COLUMN "catalog_id" uuid;

DROP INDEX IF EXISTS "public"."stock_items_item_code_unique";

CREATE TEMP TABLE stock_item_catalog_migration ON COMMIT DROP AS
WITH identified_items AS (
    SELECT
        item.*,
        CASE
            WHEN NULLIF(BTRIM(item."sku"), '') IS NOT NULL
                THEN 'sku:' || BTRIM(item."sku")
            ELSE 'item:' || LOWER(BTRIM(item."name")) || CHR(31)
                || LOWER(BTRIM(item."unit")) || CHR(31)
                || LOWER(BTRIM(item."category"))
        END AS catalog_key
    FROM "public"."stock_items" AS item
),
ranked_items AS (
    SELECT
        item."id" AS stock_item_id,
        first_value(item."id") OVER catalog_order AS catalog_id,
        first_value(item."item_code") OVER catalog_order AS item_code,
        first_value(item."name") OVER catalog_order AS name,
        first_value(NULLIF(BTRIM(item."sku"), '')) OVER catalog_order AS sku,
        first_value(item."categoryId") OVER catalog_order AS "categoryId",
        first_value(item."category") OVER catalog_order AS category,
        first_value(item."unit") OVER catalog_order AS unit,
        first_value(item."image_url") OVER catalog_order AS image_url,
        first_value(item."display_order") OVER catalog_order AS display_order,
        first_value(item."createdAt") OVER catalog_order AS "createdAt",
        first_value(item."updatedAt") OVER catalog_order AS "updatedAt",
        ROW_NUMBER() OVER catalog_order AS catalog_rank
    FROM identified_items AS item
    LEFT JOIN "public"."branches" AS branch
        ON branch."id" = item."branch_id"
    WINDOW catalog_order AS (
        PARTITION BY item.catalog_key
        ORDER BY
            CASE WHEN branch."code" = 'MAIN' THEN 0 ELSE 1 END,
            item."createdAt",
            item."id"
    )
)
SELECT * FROM ranked_items;

INSERT INTO "public"."stock_item_catalogs" (
    "id", "item_code", "name", "sku", "categoryId", "category", "unit",
    "image_url", "display_order", "createdAt", "updatedAt"
)
SELECT
    "catalog_id", "item_code", "name", "sku", "categoryId", "category", "unit",
    "image_url", "display_order", "createdAt", "updatedAt"
FROM stock_item_catalog_migration
WHERE catalog_rank = 1;

UPDATE "public"."stock_items" AS item
SET "catalog_id" = migration."catalog_id",
    "item_code" = migration."item_code",
    "name" = migration."name",
    "sku" = migration."sku",
    "categoryId" = migration."categoryId",
    "category" = migration."category",
    "unit" = migration."unit",
    "image_url" = migration."image_url",
    "display_order" = migration."display_order"
FROM stock_item_catalog_migration AS migration
WHERE item."id" = migration.stock_item_id;

ALTER TABLE "public"."stock_items"
    ALTER COLUMN "catalog_id" SET NOT NULL,
    ADD CONSTRAINT "stock_items_catalog_id_fkey"
        FOREIGN KEY ("catalog_id")
        REFERENCES "public"."stock_item_catalogs" ("id")
        ON DELETE RESTRICT;

INSERT INTO "public"."stock_items" (
    "id", "catalog_id", "branch_id", "item_code", "name", "sku",
    "categoryId", "category", "unit", "image_url", "display_order",
    "quantity", "reorderLevel", "unitCost", "isActive", "expiry_date",
    "createdAt", "updatedAt"
)
SELECT
    gen_random_uuid(), catalog."id", branch."id", catalog."item_code", catalog."name", catalog."sku",
    catalog."categoryId", catalog."category", catalog."unit", catalog."image_url", catalog."display_order",
    0, 0, 0, true, NULL, now(), now()
FROM "public"."stock_item_catalogs" AS catalog
CROSS JOIN "public"."branches" AS branch
WHERE NOT EXISTS (
    SELECT 1
    FROM "public"."stock_items" AS item
    WHERE item."catalog_id" = catalog."id"
      AND item."branch_id" = branch."id"
);

CREATE INDEX "stock_items_catalog_id_idx"
    ON "public"."stock_items" ("catalog_id");
CREATE INDEX IF NOT EXISTS "stock_items_branch_item_code_idx"
    ON "public"."stock_items" ("branch_id", "item_code");

COMMIT;
