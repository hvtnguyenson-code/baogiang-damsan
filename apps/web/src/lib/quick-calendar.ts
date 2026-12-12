import type { AcademicWeekday } from '@baogiang/contracts';
import { buildWeekSkeleton, type CalendarWeekDraft } from './academic-structure-api';

export type CalendarBreak = { name: string; startDate: string; endDate: string };
export type QuickCalendarInput = {
  firstDay: string;
  semesterOneWeeks: number;
  semesterTwoWeeks: number;
  reserveWeeks: number;
  teachingWeekdays: AcademicWeekday[];
  breaks: CalendarBreak[];
};

const dayMs = 86_400_000;
const dayNames: AcademicWeekday[] = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];
function iso(day: number): string { return new Date(day * dayMs).toISOString().slice(0, 10); }
function dayNumber(date: string): number {
  const day = Date.parse(date + 'T00:00:00Z') / dayMs;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(day) || iso(day) !== date) {
    throw new Error('Ngày chưa hợp lệ. Hãy chọn ngày cụ thể.');
  }
  return day;
}
function weekday(day: number): number { return new Date(day * dayMs).getUTCDay(); }

/** Generates a proposed calendar only from operator-selected dates, days and breaks.
 * Never publishes it, and does not guess a holiday or a term boundary. */
export function generateQuickCalendar(input: QuickCalendarInput) {
  const { firstDay, semesterOneWeeks, semesterTwoWeeks, reserveWeeks, teachingWeekdays, breaks } = input;
  const official = semesterOneWeeks + semesterTwoWeeks;
  const total = official + reserveWeeks;
  if (![semesterOneWeeks, semesterTwoWeeks, reserveWeeks].every(Number.isInteger)
    || semesterOneWeeks < 1 || semesterTwoWeeks < 1 || reserveWeeks < 0 || total > 60) {
    throw new Error('Số tuần mỗi học kỳ phải lớn hơn 0, số tuần dự phòng không âm; tổng tối đa 60 tuần khi tạo nhanh.');
  }
  if (!teachingWeekdays.length) throw new Error('Chọn ít nhất một ngày dạy học trong tuần.');
  const start = dayNumber(firstDay);
  const teaches = (day: number) => teachingWeekdays.includes(dayNames[weekday(day)]!);
  const holidays = breaks.map((item) => {
    const from = dayNumber(item.startDate), to = dayNumber(item.endDate);
    if (!item.name.trim() || from > to || from < start || to > start + 420) throw new Error('Kiểm tra tên và khoảng ngày nghỉ trong năm học.');
    if (!Array.from({ length: to - from + 1 }, (_, i) => from + i).some(teaches)) {
      throw new Error('Khoảng nghỉ phải chứa ít nhất một ngày dạy học; không cần khai báo ngày nghỉ cuối tuần.');
    }
    return { ...item, name: item.name.trim(), from, to };
  }).sort((a, b) => a.from - b.from);
  if (holidays.some((item, i) => i > 0 && item.from <= holidays[i - 1]!.to)) throw new Error('Các khoảng nghỉ không được chồng lấn.');
  const off = (day: number) => holidays.some(item => day >= item.from && day <= item.to);
  if (!teaches(start) || off(start)) throw new Error('Ngày bắt đầu phải là ngày dạy học và không nằm trong khoảng nghỉ.');
  const weeks = buildWeekSkeleton(official, reserveWeeks);
  let cursor = start;
  for (const week of weeks) {
    const segments: CalendarWeekDraft['segments'] = [];
    while (!segments.length) {
      if (cursor > start + 420) throw new Error('Không thể xếp đủ tuần trong phạm vi một năm học. Hãy kiểm tra số tuần và khoảng nghỉ.');
      const last = cursor + (7 - weekday(cursor)) % 7;
      let first: number | undefined, end: number | undefined;
      const close = () => {
        if (first !== undefined && end !== undefined) segments.push({ label: 'Khoảng ' + (segments.length + 1), startDate: iso(first), endDate: iso(end) });
        first = undefined; end = undefined;
      };
      for (let d = cursor; d <= last; d++) {
        if (off(d)) { close(); continue; }
        if (teaches(d)) { first ??= d; end = d; }
      }
      close();
      cursor = last + 1;
    }
    week.segments = segments;
  }
  const endDate = weeks.at(-1)!.segments.at(-1)!.endDate;
  const end = dayNumber(endDate);
  if (holidays.some(item => item.from <= start || item.to >= end)) {
    throw new Error('Khoảng nghỉ phải nằm giữa các ngày dạy học trong lịch được tạo. Kiểm tra lại ngày bắt đầu, số tuần hoặc ngày nghỉ.');
  }
  const termOneEnd = weeks[semesterOneWeeks - 1]!.segments.at(-1)!.endDate;
  const termTwoStart = weeks[semesterOneWeeks]!.segments[0]!.startDate;
  return {
    startDate: firstDay, endDate, officialWeekCount: String(official), reserveWeekCount: String(reserveWeeks),
    teachingWeekdays: [...new Set(teachingWeekdays)], note: '',
    semesters: [
      { code: 'HK1', name: 'Học kỳ 1', startDate: firstDay, endDate: termOneEnd },
      { code: 'HK2', name: 'Học kỳ 2', startDate: termTwoStart, endDate },
    ],
    weeks,
    interruptions: holidays.map((item, i) => ({ code: 'NGHI' + (i + 1), name: item.name, startDate: item.startDate, endDate: item.endDate })),
  };
}
