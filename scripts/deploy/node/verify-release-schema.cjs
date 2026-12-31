const { PrismaClient } = require('@prisma/client');

const REQUIRED_V2_TABLES = [
  'User',
  'SubjectGroup',
  'Subject',
  'DutyCatalog',
  'AuditLog',
  'AcademicYear',
  'AcademicWeek',
  'SchoolClass',
  'TimeSlot',
  'TeachingAssignment',
  'DutyAssignment',
  'TimetableVersion',
  'TimetableEntry',
  'PpctLesson',
  'ScheduleChange',
  'SpecialActivity',
  'WorkloadRule',
  'ReportingStatement',
  'Notification',
];

async function verifyReleaseSchema(db) {
  const rows = await db.$queryRawUnsafe(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = 'public'
       AND table_type = 'BASE TABLE'`,
  );
  const existing = new Set(rows.map((r) => r.table_name));
  const missing = REQUIRED_V2_TABLES.filter((t) => !existing.has(t));
  if (missing.length > 0) {
    throw new Error(`RELEASE_SCHEMA_NOT_VERIFIED: missing=${missing.join(',')}`);
  }
}

module.exports = { verifyReleaseSchema, REQUIRED_V2_TABLES };

if (require.main === module) {
  const db = new PrismaClient();
  db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    await verifyReleaseSchema(tx);
  })
    .then(() => {
      process.stdout.write('RELEASE_SCHEMA_VERIFIED\n');
    })
    .catch(() => {
      process.stderr.write('RELEASE_SCHEMA_NOT_VERIFIED\n');
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
