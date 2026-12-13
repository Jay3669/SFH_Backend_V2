BEGIN;

CREATE SEQUENCE IF NOT EXISTS "public"."menu_item_code_seq" AS bigint;

CREATE TABLE IF NOT EXISTS "public"."menu_item_groups" (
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

CREATE TABLE IF NOT EXISTS "public"."menu_items" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "branch_id" uuid NOT NULL,
    "item_code" varchar(32) NOT NULL DEFAULT 'MITM-' || CASE
        WHEN nextval('"public"."menu_item_code_seq"'::regclass) < 1000000
            THEN lpad(currval('"public"."menu_item_code_seq"'::regclass)::text, 6, '0')
        ELSE currval('"public"."menu_item_code_seq"'::regclass)::text
    END,
    "name" varchar(120) NOT NULL,
    "category" varchar(80) NOT NULL,
    "categoryId" uuid NOT NULL,
    "group_id" uuid NOT NULL,
    "variant_name" varchar(80) NOT NULL,
    "fulfillment_type" varchar(16) NOT NULL DEFAULT 'prepared',
    "stock_item_id" uuid,
    "price" numeric(12, 2) NOT NULL DEFAULT 0 CHECK ("price" >= 0),
    "display_order" integer NOT NULL DEFAULT 0 CHECK ("display_order" >= 0),
    "isVegetarian" boolean NOT NULL DEFAULT false,
    "description" text,
    "imageUrl" varchar(2048),
    "isActive" boolean NOT NULL DEFAULT true,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT "menu_items_fulfillment_stock_check" CHECK (
        ("fulfillment_type" = 'prepared' AND "stock_item_id" IS NULL)
        OR ("fulfillment_type" = 'stock' AND "stock_item_id" IS NOT NULL)
    )
);

ALTER TABLE "public"."menu_items"
    ADD COLUMN IF NOT EXISTS "branch_id" uuid,
    ADD COLUMN IF NOT EXISTS "item_code" varchar(32),
    ADD COLUMN IF NOT EXISTS "categoryId" uuid,
    ADD COLUMN IF NOT EXISTS "group_id" uuid,
    ADD COLUMN IF NOT EXISTS "variant_name" varchar(80),
    ADD COLUMN IF NOT EXISTS "fulfillment_type" varchar(16) NOT NULL DEFAULT 'prepared',
    ADD COLUMN IF NOT EXISTS "stock_item_id" uuid,
    ADD COLUMN IF NOT EXISTS "price" numeric(12, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS "display_order" integer NOT NULL DEFAULT 0;

UPDATE "public"."menu_items"
SET "branch_id" = COALESCE(
        "branch_id",
        (SELECT "id" FROM "public"."branches" WHERE "code" = 'MAIN' LIMIT 1),
        (SELECT "id" FROM "public"."branches" ORDER BY "id" LIMIT 1)
    )
WHERE "branch_id" IS NULL;

UPDATE "public"."menu_items"
SET "item_code" = 'MITM-' || CASE
        WHEN nextval('"public"."menu_item_code_seq"'::regclass) < 1000000
            THEN lpad(currval('"public"."menu_item_code_seq"'::regclass)::text, 6, '0')
        ELSE currval('"public"."menu_item_code_seq"'::regclass)::text
    END
WHERE "item_code" IS NULL;

UPDATE "public"."menu_items"
SET "variant_name" = 'Standard'
WHERE "variant_name" IS NULL;

DO $$
DECLARE
    menu_row record;
    generated_group_id uuid;
BEGIN
    FOR menu_row IN
        SELECT "id", "group_id", "branch_id", "name", "categoryId", "category",
               "display_order", "isVegetarian", "description", "imageUrl",
               "createdAt", "updatedAt"
        FROM "public"."menu_items"
        WHERE "group_id" IS NULL
        ORDER BY "id"
    LOOP
        generated_group_id := gen_random_uuid();
        INSERT INTO "public"."menu_item_groups" (
            "id", "branch_id", "name", "categoryId", "category", "display_order",
            "isVegetarian", "description", "imageUrl", "createdAt", "updatedAt"
        )
        VALUES (
            generated_group_id, menu_row."branch_id", menu_row."name", menu_row."categoryId",
            menu_row."category", menu_row."display_order", menu_row."isVegetarian",
            menu_row."description", menu_row."imageUrl", menu_row."createdAt", menu_row."updatedAt"
        );
        UPDATE "public"."menu_items"
        SET "group_id" = generated_group_id
        WHERE "id" = menu_row."id";
    END LOOP;

    INSERT INTO "public"."menu_item_groups" (
        "id", "branch_id", "name", "categoryId", "category", "display_order",
        "isVegetarian", "description", "imageUrl", "createdAt", "updatedAt"
    )
    SELECT DISTINCT ON (item."group_id")
        item."group_id", item."branch_id",
        COALESCE(NULLIF(split_part(item."name", ' - ', 1), ''), item."name"),
        item."categoryId", item."category", item."display_order",
        item."isVegetarian", item."description", item."imageUrl",
        item."createdAt", item."updatedAt"
    FROM "public"."menu_items" AS item
    WHERE item."group_id" IS NOT NULL
      AND NOT EXISTS (
          SELECT 1
          FROM "public"."menu_item_groups" AS existing
          WHERE existing."id" = item."group_id"
      )
    ORDER BY item."group_id", item."id";
END;
$$;

ALTER TABLE "public"."menu_items"
    ALTER COLUMN "branch_id" SET NOT NULL,
    ALTER COLUMN "item_code" SET NOT NULL,
    ALTER COLUMN "group_id" SET NOT NULL,
    ALTER COLUMN "variant_name" SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'menu_items_branch_id_fkey'
          AND conrelid = '"public"."menu_items"'::regclass
    ) THEN
        ALTER TABLE "public"."menu_items"
            ADD CONSTRAINT "menu_items_branch_id_fkey"
            FOREIGN KEY ("branch_id")
            REFERENCES "public"."branches" ("id")
            ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'menu_items_category_id_fkey'
          AND conrelid = '"public"."menu_items"'::regclass
    ) THEN
        ALTER TABLE "public"."menu_items"
            ADD CONSTRAINT "menu_items_category_id_fkey"
            FOREIGN KEY ("categoryId")
            REFERENCES "public"."menu_categories" ("id")
            ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'menu_items_group_id_fkey'
          AND conrelid = '"public"."menu_items"'::regclass
    ) THEN
        ALTER TABLE "public"."menu_items"
            ADD CONSTRAINT "menu_items_group_id_fkey"
            FOREIGN KEY ("group_id")
            REFERENCES "public"."menu_item_groups" ("id")
            ON DELETE RESTRICT;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'menu_items_stock_item_id_fkey'
          AND conrelid = '"public"."menu_items"'::regclass
    ) THEN
        ALTER TABLE "public"."menu_items"
            ADD CONSTRAINT "menu_items_stock_item_id_fkey"
            FOREIGN KEY ("stock_item_id")
            REFERENCES "public"."stock_items" ("id")
            ON DELETE RESTRICT;
    END IF;
END;
$$;

ALTER TABLE "public"."menu_items"
    ALTER COLUMN "item_code" SET DEFAULT 'MITM-' || CASE
        WHEN nextval('"public"."menu_item_code_seq"'::regclass) < 1000000
            THEN lpad(currval('"public"."menu_item_code_seq"'::regclass)::text, 6, '0')
        ELSE currval('"public"."menu_item_code_seq"'::regclass)::text
    END;

SELECT setval(
    '"public"."menu_item_code_seq"'::regclass,
    COALESCE(MAX(substring("item_code" FROM '^MITM-([0-9]+)$')::bigint), 0) + 1,
    false
)
FROM "public"."menu_items";

CREATE UNIQUE INDEX IF NOT EXISTS "menu_items_item_code_unique"
    ON "public"."menu_items" ("item_code");
CREATE INDEX IF NOT EXISTS "menu_items_active_name_idx"
    ON "public"."menu_items" ("isActive", "name");
CREATE INDEX IF NOT EXISTS "menu_items_category_id_idx"
    ON "public"."menu_items" ("categoryId");
CREATE INDEX IF NOT EXISTS "menu_items_display_order_idx"
    ON "public"."menu_items" ("display_order");
CREATE INDEX IF NOT EXISTS "menu_items_group_id_idx"
    ON "public"."menu_items" ("group_id");
CREATE INDEX IF NOT EXISTS "menu_items_stock_item_id_idx"
    ON "public"."menu_items" ("stock_item_id")
    WHERE "stock_item_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "menu_items_group_variant_name_unique"
    ON "public"."menu_items" ("group_id", LOWER("variant_name"));
CREATE INDEX IF NOT EXISTS "menu_item_groups_branch_idx"
    ON "public"."menu_item_groups" ("branch_id");
CREATE INDEX IF NOT EXISTS "menu_item_groups_category_idx"
    ON "public"."menu_item_groups" ("categoryId");

COMMIT;
