BEGIN;

CREATE TABLE "public"."menu_item_groups" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "branch_id" uuid NOT NULL REFERENCES "public"."branches" ("id") ON DELETE RESTRICT,
    "name" varchar(120) NOT NULL,
    "categoryId" uuid NOT NULL REFERENCES "public"."menu_categories" ("id") ON DELETE RESTRICT,
    "category" varchar(80) NOT NULL,
    "display_order" integer NOT NULL DEFAULT 0 CHECK ("display_order" >= 0),
    "isVegetarian" boolean NOT NULL DEFAULT false,
    "description" text,
    "imageUrl" varchar(2048),
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE "public"."menu_items"
    ADD COLUMN "group_id" uuid,
    ADD COLUMN "variant_name" varchar(80),
    ADD COLUMN "fulfillment_type" varchar(16) NOT NULL DEFAULT 'prepared',
    ADD COLUMN "stock_item_id" uuid;

CREATE TEMP TABLE menu_item_group_backfill ON COMMIT DROP AS
SELECT
    item."id" AS menu_item_id,
    gen_random_uuid() AS group_id,
    item."branch_id",
    item."name",
    item."categoryId",
    item."category",
    item."display_order",
    item."isVegetarian",
    item."description",
    item."imageUrl",
    item."createdAt",
    item."updatedAt"
FROM "public"."menu_items" AS item;

INSERT INTO "public"."menu_item_groups" (
    "id", "branch_id", "name", "categoryId", "category", "display_order",
    "isVegetarian", "description", "imageUrl", "createdAt", "updatedAt"
)
SELECT
    "group_id", "branch_id", "name", "categoryId", "category", "display_order",
    "isVegetarian", "description", "imageUrl", "createdAt", "updatedAt"
FROM menu_item_group_backfill;

UPDATE "public"."menu_items" AS item
SET "group_id" = backfill."group_id",
    "variant_name" = 'Standard'
FROM menu_item_group_backfill AS backfill
WHERE item."id" = backfill.menu_item_id;

ALTER TABLE "public"."menu_items"
    ALTER COLUMN "group_id" SET NOT NULL,
    ALTER COLUMN "variant_name" SET NOT NULL,
    ADD CONSTRAINT "menu_items_group_id_fkey"
        FOREIGN KEY ("group_id")
        REFERENCES "public"."menu_item_groups" ("id")
        ON DELETE RESTRICT,
    ADD CONSTRAINT "menu_items_stock_item_id_fkey"
        FOREIGN KEY ("stock_item_id")
        REFERENCES "public"."stock_items" ("id")
        ON DELETE RESTRICT,
    ADD CONSTRAINT "menu_items_fulfillment_stock_check"
        CHECK (
            ("fulfillment_type" = 'prepared' AND "stock_item_id" IS NULL)
            OR ("fulfillment_type" = 'stock' AND "stock_item_id" IS NOT NULL)
        );

ALTER TABLE "public"."production_sale_items"
    ALTER COLUMN "productionRecordId" DROP NOT NULL;

CREATE INDEX "menu_item_groups_branch_idx"
    ON "public"."menu_item_groups" ("branch_id");
CREATE INDEX "menu_item_groups_category_idx"
    ON "public"."menu_item_groups" ("categoryId");
CREATE INDEX "menu_items_group_id_idx"
    ON "public"."menu_items" ("group_id");
CREATE INDEX "menu_items_stock_item_id_idx"
    ON "public"."menu_items" ("stock_item_id")
    WHERE "stock_item_id" IS NOT NULL;
CREATE UNIQUE INDEX "menu_items_group_variant_name_unique"
    ON "public"."menu_items" ("group_id", LOWER("variant_name"));

COMMIT;
