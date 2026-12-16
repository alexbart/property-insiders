ALTER TABLE "units"
    ADD COLUMN "has_parking" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "has_own_compound" BOOLEAN NOT NULL DEFAULT false;
