/**
 * Chuẩn hóa chuỗi tiếng Việt không dấu để tìm kiếm tức thì phía client (0ms, không giật màn hình).
 */
export function normalizeVi(input: string | number | null | undefined): string {
  if (input == null) return '';
  return String(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .trim();
}

export function matchesVi(query: string, ...fields: (string | number | null | undefined)[]): boolean {
  const q = normalizeVi(query);
  if (!q) return true;
  return fields.some((f) => normalizeVi(f).includes(q));
}
