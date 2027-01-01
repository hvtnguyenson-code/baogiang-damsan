export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

const isoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const weekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: VN_TIMEZONE,
  weekday: 'short',
});

const WEEKDAY_TO_VN: Record<string, number> = {
  Mon: 2,
  Tue: 3,
  Wed: 4,
  Thu: 5,
  Fri: 6,
  Sat: 7,
  Sun: 8,
};

/** Trả về chuỗi 'YYYY-MM-DD' chính xác theo múi giờ Việt Nam (UTC+7), không phụ thuộc TZ máy chủ. */
export function todayVnIso(now: Date = new Date()): string {
  return isoFormatter.format(now);
}

/** Trả về { year, month, day, dayOfWeek } theo giờ Việt Nam (dayOfWeek: 2=Thứ 2 .. 7=Thứ 7, 8=CN). */
export function getVnDateParts(now: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  dayOfWeek: number;
} {
  const [y, m, d] = todayVnIso(now).split('-').map(Number);
  const wd = weekdayFormatter.format(now);
  return {
    year: y,
    month: m,
    day: d,
    dayOfWeek: WEEKDAY_TO_VN[wd] ?? 8,
  };
}

/** Trả về 'dd/mm/yyyy' theo giờ Việt Nam. */
export function formatVnDateDisplay(now: Date = new Date()): string {
  const { year, month, day } = getVnDateParts(now);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

/** Trả về 'ngày dd tháng mm năm yyyy' theo giờ Việt Nam (dùng cho dòng chữ ký Ea Drông, ...). */
export function formatVnSignatureDate(now: Date = new Date()): string {
  const { year, month, day } = getVnDateParts(now);
  return `ngày ${String(day).padStart(2, '0')} tháng ${String(month).padStart(2, '0')} năm ${year}`;
}

/**
 * Chọn tuần học mặc định chuẩn theo giờ Việt Nam:
 * 1) Nếu requestedWeek khớp tuần trong danh sách -> trả về tuần đó.
 * 2) Nếu hôm nay (UTC+7) nằm trong [startDate, endDate] của tuần (T2..T7) -> trả về đúng tuần đó.
 * 3) Nếu hôm nay là Chủ nhật hoặc rơi vào khoảng nghỉ giữa 2 tuần -> trả về tuần kế tiếp gần nhất.
 * 4) Nếu hôm nay đã qua tuần cuối năm học -> trả về tuần cuối cùng.
 * 5) Chỉ fallback về weeks[0] nếu hôm nay nhỏ hơn ngày bắt đầu tuần 1.
 */
export function selectDefaultSchoolWeek<T extends { weekNumber: number; startDate: Date; endDate: Date }>(
  weeks: T[],
  requestedWeek?: number,
  now: Date = new Date(),
): T {
  if (requestedWeek !== undefined && Number.isFinite(requestedWeek)) {
    const matched = weeks.find((w) => w.weekNumber === requestedWeek);
    if (matched) return matched;
  }

  const todayVn = todayVnIso(now);
  const toIso = (d: Date) => d.toISOString().slice(0, 10);

  const current = weeks.find((w) => toIso(w.startDate) <= todayVn && todayVn <= toIso(w.endDate));
  if (current) return current;

  const upcoming = weeks.find((w) => toIso(w.startDate) > todayVn);
  if (upcoming) return upcoming;

  const last = weeks[weeks.length - 1];
  if (last && todayVn > toIso(last.endDate)) return last;

  return weeks[0];
}
