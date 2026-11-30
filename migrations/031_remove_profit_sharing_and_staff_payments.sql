BEGIN;

DELETE FROM "public"."role_permissions"
WHERE "permissionId" LIKE 'profit_share:%';

DELETE FROM "public"."user_permissions"
WHERE "permissionId" LIKE 'profit_share:%';

DELETE FROM "public"."permissions"
WHERE "id" LIKE 'profit_share:%';

UPDATE "public"."application_settings"
SET "settings" = "settings" - 'profitSharing'
WHERE "settings" ? 'profitSharing';

DROP TABLE IF EXISTS "public"."profit_share_wallet_transactions" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_payment_details" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_payments" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_adjustments" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_approvals" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_calculation_details" CASCADE;
DROP TABLE IF EXISTS "public"."profit_share_calculations" CASCADE;
DROP TABLE IF EXISTS "public"."role_profit_share_configurations" CASCADE;
DROP TABLE IF EXISTS "public"."branch_profit_share_allocations" CASCADE;

ALTER TABLE "public"."staff_role_assignments"
    DROP COLUMN IF EXISTS "customProfitPercentage";

ALTER TABLE "public"."branches"
    DROP CONSTRAINT IF EXISTS "branches_profit_sharing_percentage_range",
    DROP COLUMN IF EXISTS "profit_sharing_percentage";

COMMIT;
