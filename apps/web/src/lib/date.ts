export const VN_TIMEZONE = 'Asia/Ho_Chi_Minh';

const vnIsoFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const vnWeekdayFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: VN_TIMEZONE,
  weekday: 'short',
});

const vnDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VN_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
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

/**
 * Trả về ngày hôm nay dạng 'YYYY-MM-DD' theo đúng múi giờ Việt Nam (UTC+7).
 */
export function todayVnIso(now: Date = new Date()): string {
  return vnIsoFormatter.format(now);
}

/**
 * Trả về thứ trong tuần theo giờ Việt Nam (2 = Thứ 2 .. 7 = Thứ 7, 8 = Chủ nhật).
 */
export function getVnDayOfWeek(isoOrDate?: string | Date): number {
  if (typeof isoOrDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(isoOrDate)) {
    const [y, m, d] = isoOrDate.slice(0, 10).split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    return utcDay === 0 ? 8 : utcDay + 1;
  }
  const dateObj = isoOrDate instanceof Date ? isoOrDate : new Date();
  return WEEKDAY_TO_VN[vnWeekdayFormatter.format(dateObj)] ?? 8;
}

/**
 * Định dạng ngày giờ đầy đủ theo múi giờ Việt Nam (Asia/Ho_Chi_Minh).
 */
export function formatVnDateTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '';
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  return vnDateTimeFormatter.format(d);
}

/**
 * Trả về 'ngày dd tháng mm năm yyyy' theo giờ Việt Nam (dùng cho dòng ký Ea Drông, ...).
 */
export function formatVnSignatureDate(now: Date = new Date()): string {
  const [y, m, d] = todayVnIso(now).split('-');
  return `ngày ${d} tháng ${m} năm ${y}`;
}

/**
 * Chuẩn hóa định dạng ngày toàn hệ thống về dd/mm/yyyy (Việt Nam)
 */
export function formatDateVi(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '';
  const iso = typeof isoOrDate === 'string' ? isoOrDate.slice(0, 10) : isoOrDate.toISOString().slice(0, 10);
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  if (!y || !m || !d) return iso;
  return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

/**
 * Chuyển chuỗi dd/mm/yyyy (hoặc d/m/yyyy) người dùng nhập sang ISO YYYY-MM-DD.
 * Trả về null nếu chưa đủ hoặc không hợp lệ.
 */
export function parseDateViToIso(input: string): string | null {
  const m = input.trim().match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  if (!m) return null;
  const day = Number(m[1]);
  const month = Number(m[2]);
  const year = Number(m[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
