CREATE TABLE "company_settings" (
    "id" INTEGER NOT NULL,
    "companyName" VARCHAR(120) NOT NULL,
    "logoUrl" VARCHAR(2048) NOT NULL,
    "supportEmail" VARCHAR(254) NOT NULL,
    "phone" VARCHAR(32) NOT NULL,
    "address" VARCHAR(500) NOT NULL,
    "revision" INTEGER NOT NULL,
    CONSTRAINT "company_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "company_settings_singleton" CHECK ("id" = 1)
);
