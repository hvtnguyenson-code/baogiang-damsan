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
