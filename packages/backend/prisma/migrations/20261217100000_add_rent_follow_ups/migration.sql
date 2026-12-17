CREATE TYPE "RentFollowUpOutcome" AS ENUM ('OPEN', 'CONTACTED', 'PROMISED', 'DISPUTED');

CREATE TABLE "rent_follow_ups" (
  "charge_id" TEXT PRIMARY KEY REFERENCES "rent_charges"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "assignee_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "deadline" DATE NOT NULL,
  "assigned_at" TIMESTAMPTZ(3) NOT NULL,
  "outcome" "RentFollowUpOutcome" NOT NULL DEFAULT 'OPEN',
  "promised_on" DATE,
  "revision" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "rent_follow_ups_promise_date" CHECK (("outcome" = 'PROMISED') = ("promised_on" IS NOT NULL))
);

CREATE TABLE "rent_follow_up_events" (
  "id" TEXT PRIMARY KEY,
  "charge_id" TEXT NOT NULL REFERENCES "rent_follow_ups"("charge_id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "actor_id" TEXT NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "kind" TEXT NOT NULL,
  "details" JSONB NOT NULL
);

CREATE INDEX "rent_follow_ups_assignee_id_deadline_idx" ON "rent_follow_ups"("assignee_id", "deadline");
CREATE INDEX "rent_follow_up_events_charge_id_created_at_idx" ON "rent_follow_up_events"("charge_id", "created_at");
