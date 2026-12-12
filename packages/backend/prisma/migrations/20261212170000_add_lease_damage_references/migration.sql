BEGIN;
ALTER TABLE lease_damage_reports ADD COLUMN reference TEXT, ADD COLUMN sequence INTEGER;
ALTER TABLE lease_damage_reports DISABLE TRIGGER lease_damage_reports_immutable;
WITH numbered AS (
    SELECT report.id, lease.reference,
           row_number() OVER (PARTITION BY report.lease_id ORDER BY report.recorded_at, report.id)::integer AS sequence
    FROM lease_damage_reports report JOIN leases lease ON lease.id = report.lease_id
)
UPDATE lease_damage_reports report
SET sequence = numbered.sequence,
    reference = numbered.reference || '-DMG-' || lpad(numbered.sequence::text, greatest(3, length(numbered.sequence::text)), '0')
FROM numbered WHERE numbered.id = report.id;
ALTER TABLE lease_damage_reports ENABLE TRIGGER lease_damage_reports_immutable;
ALTER TABLE lease_damage_reports ALTER COLUMN reference SET NOT NULL, ALTER COLUMN sequence SET NOT NULL;
CREATE UNIQUE INDEX lease_damage_reports_reference_key ON lease_damage_reports(reference);
CREATE UNIQUE INDEX lease_damage_reports_lease_id_sequence_key ON lease_damage_reports(lease_id, sequence);
COMMIT;
