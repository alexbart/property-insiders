CREATE OR REPLACE FUNCTION operations_guard_order() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Work orders are retained';
  END IF;
  IF OLD.status IN ('COMPLETED','CANCELLED') OR NEW.revision <> OLD.revision + 1 OR
      (to_jsonb(NEW) - ARRAY['status','revision','assignmentId','scheduledStart','scheduledEnd',
          'completionSubmitterId','estimateMinor','updatedAt'])
      IS DISTINCT FROM
      (to_jsonb(OLD) - ARRAY['status','revision','assignmentId','scheduledStart','scheduledEnd',
          'completionSubmitterId','estimateMinor','updatedAt']) THEN
    RAISE EXCEPTION 'Immutable work-order attribution or invalid revision';
  END IF;
  IF OLD.status = 'IN_PROGRESS' AND NEW."assignmentId" IS DISTINCT FROM OLD."assignmentId"
    AND NOT (NEW.status = 'OPEN' AND NEW."assignmentId" IS NOT NULL
      AND NEW."scheduledStart" IS NULL AND NEW."scheduledEnd" IS NULL AND NEW."completionSubmitterId" IS NULL)
  THEN
    RAISE EXCEPTION 'Active work reassignment requires a handoff and lifecycle reset';
  END IF;
  IF NOT (
    NEW.status IN (OLD.status,'CANCELLED') OR
    (OLD.status='OPEN' AND NEW.status='SCHEDULED') OR
    (OLD.status='SCHEDULED' AND NEW.status IN ('OPEN','IN_PROGRESS')) OR
    (OLD.status='IN_PROGRESS' AND NEW.status='COMPLETION_SUBMITTED') OR
    (OLD.status='IN_PROGRESS' AND NEW.status='OPEN' AND NEW."assignmentId" IS DISTINCT FROM OLD."assignmentId") OR
    (OLD.status='COMPLETION_SUBMITTED' AND NEW.status IN ('IN_PROGRESS','COMPLETED'))
  ) THEN
    RAISE EXCEPTION 'Invalid work-order status transition';
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION operations_require_handoff_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM work_order_events event
    JOIN property_management_assignments previous_worker ON previous_worker.id = OLD."assignmentId"
    JOIN property_management_assignments replacement ON replacement.id = NEW."assignmentId"
    WHERE event."workOrderId" = NEW.id AND event.revision = NEW.revision
      AND event.kind = 'HANDOFF' AND event."previousStatus" = 'IN_PROGRESS' AND event.status = 'OPEN'
      AND event.details->>'previousAssignmentId' = previous_worker.id
      AND event.details->>'previousWorkerId' = previous_worker."userId"
      AND event.details->>'assignmentId' = replacement.id
      AND event.details->>'workerId' = replacement."userId"
      AND previous_worker."userId" <> replacement."userId"
      AND previous_worker."propertyId" = OLD."propertyId" AND replacement."propertyId" = NEW."propertyId"
      AND char_length(btrim(event.details->>'reason')) BETWEEN 1 AND 1000
  ) THEN
    RAISE EXCEPTION 'Active work handoff requires matching immutable worker attribution';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER work_order_handoff_event_required
  AFTER UPDATE ON work_orders
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (OLD.status = 'IN_PROGRESS' AND NEW.status = 'OPEN')
  EXECUTE FUNCTION operations_require_handoff_event();
