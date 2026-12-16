BEGIN;

ALTER TABLE "public"."stock_categories"
    ADD COLUMN IF NOT EXISTS "sku_prefix" varchar(64),
    ADD COLUMN IF NOT EXISTS "sku_suffix" varchar(64),
    ADD COLUMN IF NOT EXISTS "sku_next_number" bigint,
    ADD COLUMN IF NOT EXISTS "sku_width" integer,
    ADD COLUMN IF NOT EXISTS "sku_auto_enabled" boolean NOT NULL DEFAULT false;

ALTER TABLE "public"."stock_categories"
    ADD CONSTRAINT "stock_categories_sku_next_number_check"
        CHECK ("sku_next_number" IS NULL OR "sku_next_number" > 0),
    ADD CONSTRAINT "stock_categories_sku_width_check"
        CHECK ("sku_width" IS NULL OR ("sku_width" >= 1 AND "sku_width" <= 64));

COMMIT;
