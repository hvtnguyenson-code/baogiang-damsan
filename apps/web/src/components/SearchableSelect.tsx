import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, Search, X, Check } from 'lucide-react';
import { matchesVi } from '../lib/search';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  emptyOptionLabel?: string;
  required?: boolean;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
  ariaLabel?: string;
}

/**
 * Ô chọn thả xuống có thanh tìm kiếm tiếng Việt không dấu tích hợp.
 * - Tính tọa độ tuyệt đối theo tài liệu (document) NGAY lúc bấm mở -> không bao giờ nhảy trang.
 * - Focus ô tìm kiếm với { preventScroll: true } -> trình duyệt đứng yên tuyệt đối.
 * - Neo cố định theo vị trí ô nhập (position: absolute theo document), không chạy theo màn hình khi cuộn.
 */
export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder = '-- Chọn --',
  searchPlaceholder = 'Gõ để tìm nhanh...',
  emptyOptionLabel,
  required = false,
  disabled = false,
  compact = false,
  className = '',
  ariaLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties | null>(null);

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selectedOption = useMemo(
    () => options.find((o) => o.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(() => {
    if (!query.trim()) return options;
    return options.filter((o) => matchesVi(query, o.label, o.sublabel));
  }, [options, query]);

  const computeDocumentStyle = useCallback((): React.CSSProperties | null => {
    if (!triggerRef.current) return null;
    const rect = triggerRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    const menuHeight = 290;
    const openUpward = spaceBelow < menuHeight && rect.top > spaceBelow;
    const width = Math.max(rect.width, 240);
    const maxLeft = Math.max(8, document.documentElement.clientWidth - width - 8);
    const left = Math.min(rect.left + window.scrollX, maxLeft + window.scrollX);

    if (openUpward) {
      return {
        position: 'absolute',
        left: `${left}px`,
        top: `${rect.top + window.scrollY - 4}px`,
        transform: 'translateY(-100%)',
        width: `${width}px`,
        zIndex: 9999,
      };
    }

    return {
      position: 'absolute',
      left: `${left}px`,
      top: `${rect.bottom + window.scrollY + 4}px`,
      width: `${width}px`,
      zIndex: 9999,
    };
  }, []);

  const handleToggle = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      setQuery('');
      return;
    }
    const style = computeDocumentStyle();
    if (!style) return;
    setMenuStyle(style);
    setHighlightIdx(0);
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
    });

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        triggerRef.current &&
        !triggerRef.current.contains(target) &&
        menuRef.current &&
        !menuRef.current.contains(target)
      ) {
        setOpen(false);
        setQuery('');
      }
    };

    const handleResize = () => {
      const next = computeDocumentStyle();
      if (next) setMenuStyle(next);
    };

    // Nếu người dùng cuộn một khung cuộn nội bộ (không phải chính danh sách gợi ý), đóng menu gọn gàng
    const handleInnerScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (!target || target === document || target === document.documentElement || target === document.body) {
        return;
      }
      if (menuRef.current && menuRef.current.contains(target)) {
        return;
      }
      setOpen(false);
      setQuery('');
    };

    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('resize', handleResize);
    window.addEventListener('scroll', handleInnerScroll, true);
    return () => {
      window.cancelAnimationFrame(id);
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('scroll', handleInnerScroll, true);
    };
  }, [open, computeDocumentStyle]);

  const selectValue = (nextVal: string) => {
    onChange(nextVal);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[highlightIdx]) {
        selectValue(filtered[highlightIdx].value);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    }
  };

  const displayLabel = selectedOption ? selectedOption.label : emptyOptionLabel ?? placeholder;

  return (
    <div className={`relative ${className}`}>
      {required && (
        <input
          tabIndex={-1}
          aria-hidden="true"
          required
          value={value}
          onChange={() => {}}
          className="sr-only"
        />
      )}

      <button
        ref={triggerRef}
        type="button"
        aria-label={ariaLabel}
        aria-expanded={open}
        disabled={disabled}
        onClick={handleToggle}
        className={
          compact
            ? `w-full text-left flex items-center justify-between gap-1.5 rounded border border-[#94a3b8] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0f172a] hover:bg-[#f8fafc] disabled:opacity-60 ${
                open ? 'ring-2 ring-[#2563eb] border-[#2563eb]' : ''
              }`
            : `ds-input text-left flex items-center justify-between gap-2 cursor-pointer disabled:opacity-60 ${
                open ? 'bg-white border-[#2563eb]' : ''
              }`
        }
      >
        <span className={`truncate ${selectedOption ? 'text-[#0f172a]' : 'text-[#475569]'}`}>
          {displayLabel}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {value && !required && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              title="Xóa lựa chọn"
              onClick={(e) => {
                e.stopPropagation();
                selectValue('');
              }}
              className="p-0.5 rounded hover:bg-[#e2e8f0] text-[#64748b]"
            >
              <X className="w-3.5 h-3.5" />
            </span>
          )}
          <ChevronDown
            className={`w-4 h-4 text-[#475569] transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>

      {open &&
        menuStyle &&
        createPortal(
          <div
            ref={menuRef}
            style={menuStyle}
            className="bg-white border border-[#64748b] rounded-md shadow-2xl overflow-hidden"
          >
            <div className="p-2 border-b border-[#cbd5e1] bg-[#f8fafc]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#475569] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={inputRef}
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setHighlightIdx(0);
                  }}
                  onKeyDown={handleKeyDown}
                  placeholder={searchPlaceholder}
                  className="w-full text-sm text-[#0f172a] bg-white border border-[#94a3b8] rounded pl-8 pr-2.5 py-1.5 focus:outline-none focus:border-[#2563eb]"
                />
              </div>
            </div>

            <div className="max-h-60 overflow-y-scroll divide-y divide-[#f1f5f9]">
              {emptyOptionLabel && !query.trim() && (
                <button
                  type="button"
                  onClick={() => selectValue('')}
                  className={`w-full px-3 py-2 text-left text-sm flex items-center justify-between hover:bg-[#eff6ff] ${
                    value === '' ? 'bg-[#eff6ff] font-semibold text-[#1e3a8a]' : 'text-[#475569]'
                  }`}
                >
                  <span className="truncate">{emptyOptionLabel}</span>
                  {value === '' && <Check className="w-4 h-4 text-[#2563eb] shrink-0" />}
                </button>
              )}

              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-[#64748b]">
                  Không tìm thấy mục nào khớp "{query}".
                </div>
              ) : (
                filtered.map((opt, idx) => {
                  const isSelected = opt.value === value;
                  const isHighlighted = idx === highlightIdx;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onMouseEnter={() => setHighlightIdx(idx)}
                      onClick={() => selectValue(opt.value)}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 ${
                        isSelected
                          ? 'bg-[#eff6ff] text-[#1e3a8a]'
                          : isHighlighted
                            ? 'bg-[#f1f5f9] text-[#0f172a]'
                            : 'bg-white text-[#0f172a]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className={`text-sm truncate ${isSelected ? 'font-bold' : 'font-medium'}`}>
                          {opt.label}
                        </div>
                        {opt.sublabel && (
                          <div className="text-xs text-[#64748b] truncate">{opt.sublabel}</div>
                        )}
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-[#2563eb] shrink-0" />}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
