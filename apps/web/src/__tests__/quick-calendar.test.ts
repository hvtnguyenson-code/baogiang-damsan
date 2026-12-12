import { describe, expect, it } from 'vitest';
import { generateQuickCalendar, type QuickCalendarInput } from '../lib/quick-calendar';
const base: QuickCalendarInput = { firstDay: '2026-08-31', semesterOneWeeks: 2, semesterTwoWeeks: 2, reserveWeeks: 1, teachingWeekdays: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'], breaks: [] };
describe('quick calendar', () => {
  it('generates a complete two-semester calendar without hand-entering dates', () => {
    const draft = generateQuickCalendar(base);
    expect(draft.weeks.map(w => [w.displayLabel, w.segments[0]?.startDate, w.segments.at(-1)?.endDate])).toEqual([
      ['Tuần 1','2026-08-31','2026-09-04'], ['Tuần 2','2026-09-07','2026-09-11'],
      ['Tuần 3','2026-09-14','2026-09-18'], ['Tuần 4','2026-09-21','2026-09-25'], ['DP1','2026-09-28','2026-10-02']
    ]);
    expect(draft.semesters.map(s => [s.code,s.startDate,s.endDate])).toEqual([['HK1','2026-08-31','2026-09-11'],['HK2','2026-09-14','2026-10-02']]);
  });
  it('uses a partial first calendar week, splits a partial break and skips a full week off', () => {
    const draft = generateQuickCalendar({ ...base, firstDay: '2026-09-03', breaks: [
      { name: 'Nghỉ giữa tuần', startDate: '2026-09-09', endDate: '2026-09-09' },
      { name: 'Nghỉ cả tuần', startDate: '2026-09-14', endDate: '2026-09-20' }
    ] });
    expect(draft.weeks[0]?.segments).toMatchObject([{startDate:'2026-09-03',endDate:'2026-09-04'}]);
    expect(draft.weeks[1]?.segments).toMatchObject([{startDate:'2026-09-07',endDate:'2026-09-08'},{startDate:'2026-09-10',endDate:'2026-09-11'}]);
    expect(draft.weeks[2]?.segments[0]?.startDate).toBe('2026-09-21');
    expect(draft.interruptions).toHaveLength(2);
  });
  it.each([
    {firstDay: '2026-09-06'}, {firstDay:'2026-02-30'}, {semesterOneWeeks:0}, {reserveWeeks:61},
    {teachingWeekdays:[]},
    {breaks:[{name:'Ngoài lịch',startDate:'2027-01-01',endDate:'2027-01-05'}]},
    {breaks:[{name:'Cuối tuần',startDate:'2026-09-05',endDate:'2026-09-06'}]},
    {breaks:[{name:'Trùng',startDate:'2026-09-01',endDate:'2026-09-03'},{name:'Trùng',startDate:'2026-09-03',endDate:'2026-09-04'}]}
  ])('rejects unsafe input %j', patch => expect(() => generateQuickCalendar({...base,...patch} as QuickCalendarInput)).toThrow());
});
