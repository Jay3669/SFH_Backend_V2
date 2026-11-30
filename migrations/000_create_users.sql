BEGIN;

CREATE TABLE IF NOT EXISTS "public"."users" (
    "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    "name" varchar(255),
    "email" varchar(254) NOT NULL,
    "passwordHash" varchar(255) NOT NULL,
    "phoneNumber" varchar(30),
    "role" varchar(30) NOT NULL,
    "isActive" boolean NOT NULL DEFAULT true,
    "isVerified" boolean NOT NULL DEFAULT false,
    "isSubscribed" boolean NOT NULL DEFAULT false,
    "createdAt" timestamptz NOT NULL DEFAULT now(),
    "updatedAt" timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "users_email" ON "public"."users" ("email");
CREATE UNIQUE INDEX IF NOT EXISTS "users_phone_number" ON "public"."users" ("phoneNumber");
CREATE INDEX IF NOT EXISTS "users_role" ON "public"."users" ("role");
CREATE INDEX IF NOT EXISTS "users_isVerified" ON "public"."users" ("isVerified");
CREATE INDEX IF NOT EXISTS "users_isSubscribed" ON "public"."users" ("isSubscribed");

COMMIT;
