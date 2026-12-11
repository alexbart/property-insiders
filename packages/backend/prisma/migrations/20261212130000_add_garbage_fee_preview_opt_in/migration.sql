CREATE TABLE "garbage_fee_opt_ins" (
    "property_id" TEXT PRIMARY KEY REFERENCES "properties"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    "start_month" VARCHAR(7) NOT NULL CHECK ("start_month" ~ '^[2-9][0-9]{3}-(0[1-9]|1[0-2])$')
);
ALTER TABLE "garbage_fee_opt_ins" ENABLE ROW LEVEL SECURITY;
