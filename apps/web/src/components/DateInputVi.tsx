import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { formatDateVi, parseDateViToIso } from '../lib/date';

interface DateInputViProps {
  value: string; // ISO YYYY-MM-DD hoặc ''
  onChange: (isoDate: string) => void;
  required?: boolean;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  'aria-label'?: string;
}

const MONTH_NAMES_VI = [
  'Tháng 1',
  'Tháng 2',
  'Tháng 3',
  'Tháng 4',
  'Tháng 5',
  'Tháng 6',
  'Tháng 7',
  'Tháng 8',
  'Tháng 9',
  'Tháng 10',
  'Tháng 11',
  'Tháng 12',
];

const WEEKDAYS_VI = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIso(y: number, mZeroBased: number, d: number): string {
  return `${y}-${pad2(mZeroBased + 1)}-${pad2(d)}`;
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return null;
  return { year: y, month: m - 1, day: d };
}

function getTodayIso(): string {
  const now = new Date();
  return toIso(now.getFullYear(), now.getMonth(), now.getDate());
}

function parseFlexibleDateVi(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Hỗ trợ gõ nhanh 8 chữ số liền nhau: 30122026 -> 30/12/2026
  if (/^\d{8}$/.test(trimmed)) {
    const formatted = `${trimmed.slice(0, 2)}/${trimmed.slice(2, 4)}/${trimmed.slice(4, 8)}`;
    return parseDateViToIso(formatted);
  }
  return parseDateViToIso(trimmed);
}

/**
 * Ô nhập ngày chuẩn tiếng Việt (dd/mm/yyyy) thống nhất toàn hệ thống:
 * - Gõ tay tự do không nhảy con trỏ, không tự đổi số khi đang gõ dở (VD: sửa 29 -> 30)
 * - Hỗ trợ dd/mm/yyyy, d/m/yyyy hoặc 8 chữ số liền (30122026) khi xác nhận
 * - Bấm biểu tượng lịch để mở bộ lịch tiếng Việt (T2–CN, chọn Tháng / Năm / Hôm nay)
 */
export function DateInputVi({
  value,
  onChange,
  required,
  disabled,
  className = 'ds-input',
  placeholder = 'dd/mm/yyyy',
  'aria-label': ariaLabel,
}: DateInputViProps) {
  const [text, setText] = useState(() => formatDateVi(value));
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  const initialParts = parseIsoParts(value) ?? parseIsoParts(getTodayIso())!;
  const [viewYear, setViewYear] = useState(initialParts.year);
  const [viewMonth, setViewMonth] = useState(initialParts.month);

  const isFocusedRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  // Chỉ đồng bộ text từ props value khi người dùng KHÔNG đang gõ trong ô (tránh nhảy con trỏ / ghi đè số đang gõ)
  useEffect(() => {
    if (!isFocusedRef.current) {
      setText(formatDateVi(value));
    }
  }, [value]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const handleTextChange = (raw: string) => {
    // Chỉ nhận chữ số và dấu phân cách ngày, giữ nguyên tuyệt đối vị trí con trỏ của người dùng
    const cleaned = raw.replace(/[^\d/.-]/g, '').slice(0, 10);
    setText(cleaned);

    if (!cleaned.trim()) {
      onChange('');
      return;
    }

    // Chỉ cập nhật value ngay khi đã gõ ĐỦ 10 ký tự chuẩn dd/mm/yyyy (tránh gõ '3/12/2026' bị nhảy sớm sang 03/12/2026)
    if (/^\d{2}[/.-]\d{2}[/.-]\d{4}$/.test(cleaned)) {
      const iso = parseDateViToIso(cleaned);
      if (iso) {
        onChange(iso);
        const parts = parseIsoParts(iso);
        if (parts) {
          setViewYear(parts.year);
          setViewMonth(parts.month);
        }
      }
    }
  };

  const commitText = () => {
    const trimmed = text.trim();
    if (!trimmed) {
      onChange('');
      setText('');
      return;
    }
    const iso = parseFlexibleDateVi(trimmed);
    if (iso) {
      onChange(iso);
      setText(formatDateVi(iso));
      const parts = parseIsoParts(iso);
      if (parts) {
        setViewYear(parts.year);
        setViewMonth(parts.month);
      }
    } else {
      // Khôi phục giá trị hợp lệ gần nhất nếu gõ sai ngày/tháng
      setText(formatDateVi(value));
    }
  };

  const handleFocus = () => {
    isFocusedRef.current = true;
  };

  const handleBlur = () => {
    isFocusedRef.current = false;
    commitText();
  };

  const toggleCalendar = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      return;
    }

    // Nếu người dùng vừa gõ tay 1 ngày hợp lệ rồi bấm mở lịch, đồng bộ bộ lịch về đúng tháng/năm đó
    const typedIso = parseFlexibleDateVi(text);
    const activeIso = typedIso ?? value;
    if (typedIso && typedIso !== value) {
      onChange(typedIso);
      setText(formatDateVi(typedIso));
    }
    const parts = parseIsoParts(activeIso) ?? parseIsoParts(getTodayIso())!;
    setViewYear(parts.year);
    setViewMonth(parts.month);

    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      const popW = 284;
      const popH = 318;
      const spaceBelow = window.innerHeight - rect.bottom;
      const top =
        spaceBelow >= popH + 8 || spaceBelow >= rect.top
          ? rect.bottom + window.scrollY + 4
          : Math.max(8, rect.top + window.scrollY - popH - 4);
      const maxLeft = Math.max(8, window.innerWidth + window.scrollX - popW - 8);
      const left = Math.min(Math.max(8, rect.left + window.scrollX), maxLeft);
      setCoords({ top, left });
    }
    setOpen(true);
  };

  const selectIso = (iso: string) => {
    isFocusedRef.current = false;
    onChange(iso);
    setText(formatDateVi(iso));
    const parts = parseIsoParts(iso);
    if (parts) {
      setViewYear(parts.year);
      setViewMonth(parts.month);
    }
    setOpen(false);
  };

  const prevMonth = () => {
    if (viewMonth === 0) {
      setViewMonth(11);
      setViewYear((y) => y - 1);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      setViewMonth(0);
      setViewYear((y) => y + 1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  // Dựng lưới 42 ô (6 tuần, bắt đầu từ Thứ 2)
  const firstOfMonth = new Date(viewYear, viewMonth, 1);
  const firstWeekdayMon0 = (firstOfMonth.getDay() + 6) % 7; // 0 = T2, ..., 6 = CN
  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

  const cells: { iso: string; day: number; inMonth: boolean; isSunday: boolean }[] = [];
  for (let i = firstWeekdayMon0 - 1; i >= 0; i -= 1) {
    const d = daysInPrevMonth - i;
    const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;
    const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
    cells.push({ iso: toIso(prevY, prevM, d), day: d, inMonth: false, isSunday: cells.length % 7 === 6 });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    cells.push({ iso: toIso(viewYear, viewMonth, d), day: d, inMonth: true, isSunday: cells.length % 7 === 6 });
  }
  let nextDay = 1;
  while (cells.length < 42) {
    const nextY = viewMonth === 11 ? viewYear + 1 : viewYear;
    const nextM = viewMonth === 11 ? 0 : viewMonth + 1;
    cells.push({ iso: toIso(nextY, nextM, nextDay), day: nextDay, inMonth: false, isSunday: cells.length % 7 === 6 });
    nextDay += 1;
  }

  const todayIso = getTodayIso();
  const minYear = Math.min(2020, viewYear - 5);
  const maxYear = Math.max(2035, viewYear + 5);
  const yearOptions: number[] = [];
  for (let y = minYear; y <= maxYear; y += 1) yearOptions.push(y);

  return (
    <div ref={containerRef} className="relative flex items-center">
      <input
        type="text"
        inputMode="numeric"
        value={text}
        onFocus={handleFocus}
        onChange={(e) => handleTextChange(e.target.value)}
        onBlur={handleBlur}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commitText();
            setOpen(false);
          }
        }}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        style={{ paddingRight: '2.25rem' }}
        className={`${className} font-mono`}
      />
      <button
        type="button"
        tabIndex={-1}
        disabled={disabled}
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggleCalendar}
        title="Mở bộ lịch tiếng Việt"
        aria-label="Mở bộ lịch tiếng Việt"
        className="absolute right-2 p-1 text-[#475569] hover:text-[#1e3a8a] disabled:opacity-40"
      >
        <Calendar className="w-4 h-4" />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            style={{
              position: 'absolute',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              width: '284px',
              zIndex: 9999,
            }}
            className="bg-white border border-[#94a3b8] rounded-md shadow-xl p-2.5 text-[#0f172a] select-none"
          >
            {/* Thanh chọn Tháng / Năm tiếng Việt */}
            <div className="flex items-center justify-between gap-1 mb-2">
              <button
                type="button"
                onClick={prevMonth}
                title="Tháng trước"
                className="p-1.5 rounded hover:bg-[#f1f5f9] text-[#334155]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex items-center gap-1">
                <select
                  value={viewMonth}
                  onChange={(e) => setViewMonth(Number(e.target.value))}
                  className="text-xs font-bold bg-[#f8fafc] border border-[#cbd5e1] rounded px-1.5 py-1 text-[#0f172a] focus:outline-none focus:border-[#1e3a8a]"
                >
                  {MONTH_NAMES_VI.map((label, idx) => (
                    <option key={idx} value={idx}>
                      {label}
                    </option>
                  ))}
                </select>
                <select
                  value={viewYear}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                  className="text-xs font-bold bg-[#f8fafc] border border-[#cbd5e1] rounded px-1.5 py-1 text-[#0f172a] focus:outline-none focus:border-[#1e3a8a]"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={nextMonth}
                title="Tháng sau"
                className="p-1.5 rounded hover:bg-[#f1f5f9] text-[#334155]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {/* Tiêu đề các thứ trong tuần (T2 -> CN) */}
            <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
              {WEEKDAYS_VI.map((w, idx) => (
                <div
                  key={w}
                  className={`text-[11px] font-bold py-1 ${idx === 6 ? 'text-[#be123c]' : 'text-[#475569]'}`}
                >
                  {w}
                </div>
              ))}
            </div>

            {/* Lưới ngày */}
            <div className="grid grid-cols-7 gap-0.5 text-center">
              {cells.map((cell) => {
                const isSelected = cell.iso === value;
                const isToday = cell.iso === todayIso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => selectIso(cell.iso)}
                    className={[
                      'h-8 w-full rounded text-xs font-medium transition-colors',
                      isSelected
                        ? 'bg-[#1e3a8a] text-white font-bold'
                        : isToday
                          ? 'bg-[#eff6ff] text-[#1e3a8a] font-bold border border-[#1e3a8a]'
                          : cell.inMonth
                            ? cell.isSunday
                              ? 'text-[#be123c] hover:bg-[#fff1f2]'
                              : 'text-[#0f172a] hover:bg-[#e2e8f0]'
                            : 'text-[#94a3b8] hover:bg-[#f1f5f9]',
                    ].join(' ')}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            {/* Chân lịch: Hôm nay & Đóng */}
            <div className="flex items-center justify-between mt-2 pt-2 border-t border-[#e2e8f0]">
              <button
                type="button"
                onClick={() => selectIso(todayIso)}
                className="text-xs font-bold text-[#1e3a8a] hover:underline px-1.5 py-0.5"
              >
                Hôm nay ({formatDateVi(todayIso)})
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-xs font-semibold text-[#475569] hover:text-[#0f172a] px-2 py-0.5 rounded hover:bg-[#f1f5f9]"
              >
                Đóng
              </button>
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
