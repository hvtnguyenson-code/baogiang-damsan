-- Preserve legacy generic import receipts; permit marker-aware native imports.
-- No stored data is rewritten and all other receipt checks remain in force.
BEGIN;
ALTER TABLE "timetable_import_receipts"
  DROP CONSTRAINT "timetable_import_receipts_serialization_version_check",
  ADD CONSTRAINT "timetable_import_receipts_serialization_version_check"
    CHECK ("serialization_version" IN ('semantic-v1', 'semantic-v2'));
COMMIT;
