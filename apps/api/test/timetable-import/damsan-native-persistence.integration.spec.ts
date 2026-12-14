import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Phase01Harness, integration, testOrigin } from '../helpers/phase01-test-harness';
import { parseWorkbookBuffer } from '../../src/timetable-import/workbook-parser.worker';
import { validateAndExtractWorkbookStructure } from '../../src/timetable-import/damsan-native-parser';
import { reconcileNativeWorkbook } from '../../src/timetable-import/damsan-native-reconciler';

integration('Dam San native workbook persistence with real PostgreSQL', () => {
  const h = new Phase01Harness();
  beforeAll(async () => h.start());
  beforeEach(async () => h.clean());
  afterAll(async () => { await h.clean(); await h.stop(); });

  it('persists semantic-v2 receipt and special programme markers, then deduplicates a repeated native import', async () => {
    const bytes = readFileSync(resolve(__dirname, '../fixtures/tkb/sanitized-dam-san-tkb-fixture.xlsx'));
    const structure = validateAndExtractWorkbookStructure(await parseWorkbookBuffer(bytes), 'BOTH');
    const { reconciledSlots } = reconcileNativeWorkbook(structure, 'BOTH');
    expect(reconciledSlots).toHaveLength(455);
    await h.seedCapabilities([{ key: 'TIMETABLE_MANAGE', scopes: ['SCHOOL_WIDE'] }]);
    const actor = await h.actor({ grants: [{ capabilityKey: 'TIMETABLE_MANAGE' }] });
    const year = await h.prisma.academicYear.create({ data: { code: '2026-2027', name: 'Fixture year' } });
    const calendar = await h.prisma.academicCalendarVersion.create({ data: {
      academicYearId: year.id, versionNumber: 1, startDate: new Date('2026-09-07Z'), endDate: new Date('2027-05-08Z'),
      officialWeekCount: 35, reserveWeekCount: 0, teachingWeekdays: ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY'], isActive: true, activatedAt: new Date(),
    } });
    const week = await h.prisma.academicWeek.create({ data: { calendarVersionId: calendar.id, kind: 'OFFICIAL', officialWeekNumber: 1, displayLabel: 'Week 1', sortOrder: 1 } });
    await h.prisma.academicWeekSegment.create({ data: { academicWeekId: week.id, calendarVersionId: calendar.id, label: 'Week 1', segmentOrder: 1, startDate: new Date('2026-09-07Z'), endDate: new Date('2026-09-12Z') } });
    const classes = new Map<string, string>(), subjects = new Map<string, string>(), teachers = new Map<string, string>();
    for (const code of structure.morningClasses) {
      const row = await h.prisma.schoolClass.create({ data: { academicYearId: year.id, code, name: code, gradeLevel: Number(code.slice(0, 2)), status: 'ACTIVE' } });
      classes.set(code, row.id);
    }
    for (const code of new Set(reconciledSlots.map(x => x.classSlot.subjectCode!))) {
      const row = await h.prisma.subject.create({ data: { code, name: code, status: 'ACTIVE' } });
      subjects.set(code, row.id);
    }
    for (const code of new Set(reconciledSlots.map(x => x.derivedTeacherCode))) {
      const teacher = await h.actor({ usernamePrefix: 'fixture-' + code.toLowerCase() });
      await h.prisma.staffProfile.update({ where: { userId: teacher.id }, data: { staffCode: code, isTeachingStaff: true, displayName: code } });
      teachers.set(code, teacher.id);
    }
    const from = new Date('2026-09-07Z'), until = new Date('2027-05-08Z');
    const staffKeys = new Set<string>(), assignmentKeys = new Set<string>();
    for (const { classSlot, derivedTeacherCode } of reconciledSlots) {
      const subjectId = subjects.get(classSlot.subjectCode!)!, teacherUserId = teachers.get(derivedTeacherCode)!, schoolClassId = classes.get(classSlot.classCode)!;
      const staffKey = teacherUserId + ':' + subjectId;
      if (!staffKeys.has(staffKey)) {
        staffKeys.add(staffKey);
        await h.prisma.staffSubject.create({ data: { userId: teacherUserId, subjectId, validFrom: new Date('2026-09-06T17:00:00Z') } });
      }
      const key = [schoolClassId, subjectId, teacherUserId].join(':');
      if (!assignmentKeys.has(key)) {
        assignmentKeys.add(key);
        await h.prisma.teachingAssignment.create({ data: { academicYearId: year.id, schoolClassId, subjectId, teacherUserId, validFrom: from, validUntil: until } });
      }
    }
    expect(assignmentKeys.size).toBe(198);
    for (const weekday of calendar.teachingWeekdays) {
      for (const session of ['MORNING','AFTERNOON'] as const) {
        for (let ordinal = session === 'MORNING' ? 1 : 2; ordinal <= 5; ordinal++) {
          const hour = (session === 'MORNING' ? 6 : 12) + ordinal;
          const hh = String(hour).padStart(2, '0');
          await h.prisma.timeSlotDefinition.create({ data: { academicYearId: year.id, weekday, session, ordinal, revision: 1,
            displayLabel: 'Period ' + ordinal, startTime: new Date('1970-01-01T' + hh + ':00:00Z'), endTime: new Date('1970-01-01T' + hh + ':45:00Z'), isActive: true, allowRegularTeaching: true } });
        }
      }
    }
    const profile = await actor.agent.post('/api/timetable-import/profiles/damsan-default').set('Origin', testOrigin).send({});
    expect(profile.status).toBe(200);
    const target = { profileRevisionId: profile.body.activeRevision.id, sourceFormat: 'DAMSAN_NATIVE', nativeSessionMode: 'BOTH',
      academicYearId: year.id, calendarVersionId: calendar.id, effectiveAcademicWeekId: week.id };
    const upload = (action: string) => {
      let req = actor.agent.post('/api/timetable-import/workbooks/' + action).set('Origin', testOrigin);
      for (const [key, value] of Object.entries(target)) req = req.field(key, String(value));
      return req.attach('file', bytes, 'sanitized-dam-san-tkb-fixture.xlsx');
    };
    const preview = await upload('preview');
    expect(preview.status).toBe(201);
    expect(preview.body).toMatchObject({ canConfirm: true, blockingIssueCount: 0 });
    expect(preview.body.rows).toHaveLength(455);
    expect(preview.body.markers).toHaveLength(102);
    const confirmed = await upload('confirm');
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.receipt.serializationVersion).toBe('semantic-v2');
    const versionId: string = confirmed.body.version.id;
    expect(await h.prisma.timetableEntry.count({ where: { timetableVersionId: versionId } })).toBe(455);
    expect(await h.prisma.timetableSpecialProgrammeMarker.count({ where: { timetableVersionId: versionId, kind: 'GDDP' } })).toBe(48);
    expect(await h.prisma.timetableSpecialProgrammeMarker.count({ where: { timetableVersionId: versionId, kind: 'HDTN_HN' } })).toBe(54);
    expect(await h.prisma.timetableImportReceipt.count({ where: { timetableVersionId: versionId, serializationVersion: 'semantic-v2' } })).toBe(1);
    const repeated = await upload('confirm');
    expect(repeated.status).toBe(200);
    expect(repeated.body.version.id).toBe(versionId);
    expect(await h.prisma.timetableVersion.count({ where: { academicYearId: year.id } })).toBe(1);
    expect(await h.prisma.timetableImportReceipt.count()).toBe(1);
  }, 120000);
});
