import { Link } from 'react-router-dom';
import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import {
  Calendar,
  RefreshCw,
  AlertCircle,
  BookOpen,
  Search,
  CalendarPlus,
  Printer,
  Download,
  FileText,
  FileSpreadsheet,
  List,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { getVnDayOfWeek, todayVnIso } from '../lib/date';
import { SearchableSelect } from '../components/SearchableSelect';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';
import { useAuth } from '../context/AuthContext';

interface WeekItem {
  id: string;
  weekNumber: number;
  displayCode?: string;
  isNoQuota?: boolean;
  startDate: string;
  endDate: string;
}

interface ScheduleItem {
  id: string;
  date: string;
  dayOfWeek: number;
  shift: 'MORNING' | 'AFTERNOON';
  periodNumber: number;
  timeRange: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  teacherId: string;
  teacherName: string;
  source?: 'TKB' | 'MAKEUP';
  changeType?: string | null;
  changeReason?: string | null;
  ppctType?: 'CORE' | 'SPECIALIZED' | null;
  ppctNumber: number | null;
  ppctTitle: string | null;
  ppctCapped?: boolean;
  countsAsTaught?: boolean;
  statusBadge: string;
  note: string | null;
  isSpecialMarker: boolean;
  isExcludedFromQuota?: boolean;
}

interface WeeklySummary {
  scheduledPeriods: number;
  absentPeriods: number;
  makeupPeriods: number;
  substitutePeriods: number;
  dutyPeriods: number;
  dutyDetails: string[];
  gddpPeriods: number;
  gddpDetail: string | null;
  hdtnPeriods: number;
  hdtnDetail: string | null;
  specialActivityPeriods: number;
  specialActivityDetails: string[];
  standardPeriods: number;
  totalPeriods: number;
}

interface TeacherInfo {
  id: string;
  fullName: string;
  subjectGroupName: string | null;
  subjectHeadName: string | null;
}

interface WeeklyResponse {
  weeks: WeekItem[];
  selectedWeek: WeekItem | null;
  todayVn?: string;
  activeVersion: { id: string; name: string; effectiveWeek: number } | null;
  teacherInfo?: TeacherInfo | null;
  noWeeks?: boolean;
  items: ScheduleItem[];
  weeklySummary?: WeeklySummary | null;
  classes: { id: string; name: string }[];
  teachers: { id: string; fullName: string; username: string }[];
  canViewAll: boolean;
}

const DAY_LABELS: Record<number, string> = {
  2: 'Thứ 2',
  3: 'Thứ 3',
  4: 'Thứ 4',
  5: 'Thứ 5',
  6: 'Thứ 6',
  7: 'Thứ 7',
  8: 'Chủ nhật',
};

function formatDateVi(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function formatDayMonth(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

function getBadgeStyle(badge: string): string {
  if (badge.startsWith('Dạy thay')) return 'bg-[#0f766e] text-white';
  if (badge === 'Dạy bù') return 'bg-[#1e3a8a] text-white';
  if (badge.startsWith('Quản lớp')) return 'bg-[#78350f] text-white';
  if (badge.startsWith('Nghỉ')) return 'bg-[#9f1239] text-white';
  if (badge === 'Chuyên đề') return 'bg-[#6d28d9] text-white';
  if (badge.includes('hết PPCT') || badge.includes('hết trần PPCT')) return 'bg-[#fef3c7] text-[#92400e] border border-[#f59e0b]';
  if (badge.startsWith('Marker')) return 'bg-[#f1f5f9] text-[#475569] border border-[#94a3b8]';
  return 'bg-[#e2e8f0] text-[#0f172a]';
}

function formatOfficialPpctCell(item: ScheduleItem): string {
  if (item.isSpecialMarker) return '';
  if (item.changeType === 'HOLIDAY' || item.changeType === 'ABSENCE' || item.changeType === 'SUPERVISION') return '';
  if (item.ppctCapped) return 'Hết';
  if (item.ppctType === 'SPECIALIZED') {
    return item.ppctNumber ? `CĐ ${item.ppctNumber}` : 'CĐ';
  }
  return item.ppctNumber ? String(item.ppctNumber) : '';
}

function formatOfficialLessonTitle(item: ScheduleItem): string {
  if (item.changeType === 'HOLIDAY') {
    return item.changeReason ? `Nghỉ: ${item.changeReason}` : 'Nghỉ lễ / Hoạt động toàn trường';
  }
  if (item.changeType === 'ABSENCE') {
    return item.changeReason ? `Nghỉ dạy (${item.changeReason})` : 'Nghỉ dạy';
  }
  if (item.isSpecialMarker) {
    return `${item.subjectName} (xác nhận mục GDĐP/HĐTN)`;
  }
  if (item.ppctCapped) {
    return 'Đã hoàn thành trần PPCT cả năm';
  }
  if (item.ppctTitle) return item.ppctTitle;
  if (item.ppctType === 'SPECIALIZED') return 'Chuyên đề';
  return '';
}

function formatAfternoonSummary(item: ScheduleItem): string {
  const tag =
    item.source === 'MAKEUP'
      ? 'Dạy bù'
      : item.changeType === 'SUBSTITUTION'
        ? 'Dạy thay'
        : item.changeType === 'ABSENCE'
          ? 'Nghỉ dạy'
          : item.changeType === 'HOLIDAY'
            ? 'Nghỉ lễ'
            : 'Chiều';
  const ppctPart = item.ppctNumber
    ? item.ppctType === 'SPECIALIZED'
      ? ` · CĐ ${item.ppctNumber}`
      : ` · PPCT ${item.ppctNumber}`
    : '';
  const reasonPart = item.changeReason ? ` — ${item.changeReason}` : item.ppctTitle ? ` — ${item.ppctTitle}` : '';
  return `Chiều T${item.periodNumber} · ${item.className}: ${tag}${ppctPart}${reasonPart}`;
}

export function TeacherSchedulePage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const { user } = useAuth();

  const [data, setData] = useState<WeeklyResponse | null>(null);
  const [weekNumber, setWeekNumber] = useState<string>('');
  const [viewMode, setViewMode] = useState<'teacher' | 'class'>('teacher');
  const [displayMode, setDisplayMode] = useState<'official' | 'list' | 'cards'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 768 ? 'cards' : 'official',
  );
  const [mobileDayFilter, setMobileDayFilter] = useState<'TODAY' | 'ALL' | 2 | 3 | 4 | 5 | 6 | 7>('ALL');
  const [autoDayInitKey, setAutoDayInitKey] = useState<string>('');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scheduleSearch, setScheduleSearch] = useState('');
  const [exportOpen, setExportOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExportOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [exportOpen]);

  const loadSchedule = useCallback(async () => {
    if (!selectedYearId) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (weekNumber) params.set('week', weekNumber);
      if (viewMode === 'class' && selectedClassId) {
        params.set('classId', selectedClassId);
      } else if (selectedTeacherId) {
        params.set('teacherId', selectedTeacherId);
      }
      const res = await apiRequest<WeeklyResponse>(
        `/api/schedule/years/${selectedYearId}/weekly?${params.toString()}`,
      );
      setData(res);
      if (!weekNumber && res.selectedWeek) {
        setWeekNumber(String(res.selectedWeek.weekNumber));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Không tải được lịch báo giảng tuần.');
    } finally {
      setLoading(false);
    }
  }, [selectedYearId, weekNumber, viewMode, selectedTeacherId, selectedClassId]);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  const weeksList = data?.weeks ?? [];
  const currentWeekIdx = useMemo(
    () => weeksList.findIndex((w) => String(w.weekNumber) === weekNumber),
    [weeksList, weekNumber],
  );

  const handleStepWeek = (delta: -1 | 1) => {
    if (weeksList.length === 0) return;
    const baseIdx = currentWeekIdx >= 0 ? currentWeekIdx : 0;
    const nextIdx = baseIdx + delta;
    if (nextIdx >= 0 && nextIdx < weeksList.length) {
      setWeekNumber(String(weeksList[nextIdx].weekNumber));
    }
  };

  const items = data?.items ?? [];
  const filteredItems = useMemo(
    () =>
      items.filter((item) =>
        matchesVi(
          scheduleSearch,
          item.className,
          item.subjectName,
          item.teacherName,
          item.ppctTitle,
          item.statusBadge,
          item.note,
          DAY_LABELS[item.dayOfWeek],
          formatDateVi(item.date),
        ),
      ),
    [items, scheduleSearch],
  );

  const mainCount = items.filter((i) => i.statusBadge === 'Chính khóa' || i.statusBadge === 'Chuyên đề').length;
  const subMakeupCount = items.filter((i) => i.statusBadge.startsWith('Dạy thay') || i.statusBadge === 'Dạy bù').length;
  const offCount = items.filter((i) => i.statusBadge.startsWith('Nghỉ')).length;

  const todayIso = data?.todayVn ?? todayVnIso();
  const todayDayOfWeek = useMemo(() => getVnDayOfWeek(todayIso), [todayIso]);
  const isCurrentWeekSelected = useMemo(() => {
    const sw = data?.selectedWeek;
    if (!sw) return false;
    return sw.startDate.slice(0, 10) <= todayIso && todayIso <= sw.endDate.slice(0, 10);
  }, [data?.selectedWeek, todayIso]);

  const todayHasLessons = useMemo(
    () => items.some((it) => it.dayOfWeek === todayDayOfWeek),
    [items, todayDayOfWeek],
  );

  useEffect(() => {
    if (!data?.selectedWeek) return;
    const key = `${selectedYearId}-${data.selectedWeek.weekNumber}`;
    if (autoDayInitKey === key) return;
    setAutoDayInitKey(key);
    if (isCurrentWeekSelected && todayDayOfWeek >= 2 && todayDayOfWeek <= 7 && todayHasLessons) {
      setMobileDayFilter('TODAY');
    } else {
      setMobileDayFilter('ALL');
    }
  }, [data?.selectedWeek, selectedYearId, autoDayInitKey, isCurrentWeekSelected, todayDayOfWeek, todayHasLessons]);

  const mobileVisibleItems = useMemo(() => {
    if (mobileDayFilter === 'ALL') return items;
    if (mobileDayFilter === 'TODAY') {
      return items.filter((it) => it.dayOfWeek === todayDayOfWeek);
    }
    return items.filter((it) => it.dayOfWeek === mobileDayFilter);
  }, [items, mobileDayFilter, todayDayOfWeek]);

  const mobileGroupedByDay = useMemo(() => {
    const map = new Map<number, { day: number; date: string; morning: ScheduleItem[]; afternoon: ScheduleItem[] }>();
    for (const it of mobileVisibleItems) {
      const existing = map.get(it.dayOfWeek) ?? {
        day: it.dayOfWeek,
        date: it.date,
        morning: [],
        afternoon: [],
      };
      if (it.shift === 'MORNING') existing.morning.push(it);
      else existing.afternoon.push(it);
      map.set(it.dayOfWeek, existing);
    }
    return Array.from(map.values())
      .sort((a, b) => a.day - b.day)
      .map((g) => ({
        ...g,
        morning: g.morning.sort((a, b) => a.periodNumber - b.periodNumber),
        afternoon: g.afternoon.sort((a, b) => a.periodNumber - b.periodNumber),
      }));
  }, [mobileVisibleItems]);

  // Xây dựng ma trận chuẩn Mẫu Lịch báo giảng Trường Đam San: Thứ 2..7 × Tiết 1..5
  // Buổi sáng hiển thị ở cột chính; tiết Buổi chiều (dạy bù / dạy thay / chính khóa chiều) và ghi chú đặc biệt hiển thị gọn vào cột Ghi chú đúng ngày đó
  const officialGrid = useMemo(() => {
    const days = [2, 3, 4, 5, 6, 7];
    const periods = [1, 2, 3, 4, 5];

    const byDayMorning = new Map<string, ScheduleItem[]>();
    const byDayAfternoon = new Map<number, ScheduleItem[]>();

    for (const it of items) {
      if (it.shift === 'MORNING' && it.periodNumber >= 1 && it.periodNumber <= 5) {
        const k = `${it.dayOfWeek}-${it.periodNumber}`;
        const arr = byDayMorning.get(k) ?? [];
        arr.push(it);
        byDayMorning.set(k, arr);
      } else {
        const arr = byDayAfternoon.get(it.dayOfWeek) ?? [];
        arr.push(it);
        byDayAfternoon.set(it.dayOfWeek, arr);
      }
    }

    return days.map((day) => {
      const afternoonItems = (byDayAfternoon.get(day) ?? []).sort((a, b) => a.periodNumber - b.periodNumber);
      // Phân bổ các dòng Ghi chú buổi chiều vào 5 ô Ghi chú của ngày (ưu tiên ô chưa có ghi chú buổi sáng)
      const noteBuckets: string[][] = [[], [], [], [], []];

      periods.forEach((p, idx) => {
        const mItems = byDayMorning.get(`${day}-${p}`) ?? [];
        for (const m of mItems) {
          if (m.source === 'MAKEUP') {
            noteBuckets[idx].push(`Dạy bù${m.changeReason ? `: ${m.changeReason}` : ''}`);
          } else if (m.statusBadge.startsWith('Dạy thay')) {
            noteBuckets[idx].push(m.note ? `${m.statusBadge} (${m.note})` : m.statusBadge);
          } else if (m.statusBadge.startsWith('Quản lớp')) {
            noteBuckets[idx].push(m.note ? `${m.statusBadge} (${m.note})` : m.statusBadge);
          } else if (m.note && m.changeType !== 'HOLIDAY' && m.changeType !== 'ABSENCE') {
            noteBuckets[idx].push(m.note);
          }
        }
      });

      // Xếp các tiết buổi chiều (Dạy bù chiều, Dạy thay chiều, Chính khóa chiều) vào các dòng Ghi chú trong ngày
      afternoonItems.forEach((af, afIdx) => {
        const summary = formatAfternoonSummary(af);
        const preferredIdx = noteBuckets.findIndex((b) => b.length === 0);
        const targetIdx = preferredIdx >= 0 ? preferredIdx : Math.min(4, afIdx);
        noteBuckets[targetIdx].push(summary);
      });

      return {
        day,
        rows: periods.map((p, idx) => ({
          period: p,
          morningItems: byDayMorning.get(`${day}-${p}`) ?? [],
          notes: noteBuckets[idx],
        })),
      };
    });
  }, [items]);

  // Kiểm tra xem tuần này GV chỉ dạy 1 môn hay nhiều môn để hiển thị cột Môn gọn gàng
  const distinctSubjectsCount = useMemo(
    () => new Set(items.filter((i) => i.shift === 'MORNING').map((i) => i.subjectName)).size,
    [items],
  );
  const selectedClassName = useMemo(
    () => data?.classes.find((c) => c.id === selectedClassId)?.name ?? '',
    [data, selectedClassId],
  );

  const exportQuery = data?.selectedWeek
    ? `week=${data.selectedWeek.weekNumber}${
        viewMode === 'class' && selectedClassId
          ? `&classId=${encodeURIComponent(selectedClassId)}`
          : selectedTeacherId
            ? `&teacherId=${encodeURIComponent(selectedTeacherId)}`
            : ''
      }`
    : '';
  const canExport = Boolean(selectedYearId && data?.selectedWeek && data?.activeVersion);

  const handleDownloadPdf = async () => {
    if (!selectedYearId || !data?.selectedWeek) return;
    setExportOpen(false);
    setDownloadingPdf(true);
    setError(null);
    try {
      const resp = await fetch(`/api/schedule/years/${selectedYearId}/weekly/export-pdf?${exportQuery}`, {
        credentials: 'include',
      });
      if (!resp.ok) {
        throw new Error('Không tải được file PDF Lịch báo giảng.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Lich_Bao_Giang_Tuan_${String(data.selectedWeek.weekNumber).padStart(2, '0')}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Lỗi tải file PDF.');
    } finally {
      setDownloadingPdf(false);
    }
  };

  const ws = data?.weeklySummary ?? null;
  const modeShortLabel =
    displayMode === 'cards' ? 'Sổ ĐB' : displayMode === 'official' ? 'Mẫu A4' : 'Chi tiết';
  const contextShortLabel =
    viewMode === 'class' && selectedClassName
      ? `Lớp ${selectedClassName}`
      : data?.teacherInfo?.fullName && data.teacherInfo.id !== user?.id
        ? data.teacherInfo.fullName
        : '';

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 lg:gap-4 items-start print:block">
      {/* CỘT TRÁI (1/4, sticky): Điều khiển gọn + dropdown tải 3 định dạng + 6 thẻ thống kê */}
      <aside className="lg:col-span-3 lg:sticky lg:top-4 space-y-2.5 lg:space-y-3 print:hidden">
        <div className="ds-card p-3 lg:p-3.5 space-y-2.5 lg:space-y-3">
          <div className="hidden md:block">
            <h1 className="text-base font-bold text-[#0f172a] leading-tight">Lịch báo giảng tuần</h1>
            <p className="text-xs text-[#475569] mt-0.5">
              Năm học: <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
            </p>
          </div>

          {/* Chọn tuần + nút < / > (luôn hiển thị trên cả Mobile & Desktop) */}
          <div>
            <label className="hidden md:block text-[11px] font-semibold text-[#334155] mb-1">Tuần học</label>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleStepWeek(-1)}
                disabled={currentWeekIdx <= 0}
                title="Tuần trước"
                className="min-h-[40px] px-2 rounded border border-[#94a3b8] bg-white text-[#1e293b] hover:bg-[#f1f5f9] disabled:opacity-40 shrink-0"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <div className="flex-1 min-w-0">
                <SearchableSelect
                  options={weeksList.map((w) => ({
                    value: String(w.weekNumber),
                    label: `Tuần ${w.displayCode ?? w.weekNumber} (${formatDayMonth(w.startDate)}–${formatDayMonth(w.endDate)})`,
                  }))}
                  value={weekNumber}
                  onChange={setWeekNumber}
                  placeholder="Chọn tuần..."
                  searchPlaceholder="Gõ số tuần..."
                />
              </div>
              <button
                type="button"
                onClick={() => handleStepWeek(1)}
                disabled={currentWeekIdx < 0 || currentWeekIdx >= weeksList.length - 1}
                title="Tuần tiếp theo"
                className="min-h-[40px] px-2 rounded border border-[#94a3b8] bg-white text-[#1e293b] hover:bg-[#f1f5f9] disabled:opacity-40 shrink-0"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Hàng 2 gọn trên Mobile: tóm tắt trạng thái + nút Tùy chọn / Tải */}
          <div className="md:hidden flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1.5 min-w-0 text-xs">
              <span className="px-2 py-0.5 rounded bg-[#eff6ff] text-[#1e3a8a] border border-[#bfdbfe] font-bold shrink-0">
                {modeShortLabel}
              </span>
              {contextShortLabel && (
                <span className="text-[#334155] font-semibold truncate">{contextShortLabel}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setMobileFiltersOpen((v) => !v)}
              className="min-h-[36px] px-2.5 rounded border border-[#94a3b8] bg-[#f8fafc] hover:bg-[#e2e8f0] text-xs font-bold text-[#0f172a] inline-flex items-center gap-1 shrink-0"
            >
              <span>{mobileFiltersOpen ? 'Thu gọn ▴' : 'Tùy chọn / Tải ▾'}</span>
            </button>
          </div>

          {/* Khối điều khiển đầy đủ: MẶC ĐỊNH THU GỌN trên Mobile, LUÔN MỞ SẴN trên Desktop */}
          <div className={`${mobileFiltersOpen ? 'block' : 'hidden'} md:block space-y-3 pt-1 md:pt-0`}>
          {/* Kiểu hiển thị */}
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] mb-1">Kiểu hiển thị</label>
            <div className="grid grid-cols-3 rounded overflow-hidden border border-[#94a3b8]">
              <button
                type="button"
                onClick={() => setDisplayMode('cards')}
                className={`px-1.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1 border-r border-[#94a3b8] ${
                  displayMode === 'cards' ? 'bg-[#2563eb] text-white' : 'bg-white text-[#1e293b]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>Sổ ĐB</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('official')}
                className={`px-1.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1 border-r border-[#94a3b8] ${
                  displayMode === 'official' ? 'bg-[#0f766e] text-white' : 'bg-white text-[#1e293b]'
                }`}
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Mẫu A4</span>
              </button>
              <button
                type="button"
                onClick={() => setDisplayMode('list')}
                className={`px-1.5 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1 ${
                  displayMode === 'list' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
                }`}
              >
                <List className="w-3.5 h-3.5 shrink-0" />
                <span>Chi tiết</span>
              </button>
            </div>
          </div>

          {data?.canViewAll && (
            <>
              <div>
                <label className="block text-[11px] font-semibold text-[#334155] mb-1">Chế độ xem</label>
                <div className="grid grid-cols-2 rounded overflow-hidden border border-[#94a3b8]">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('teacher');
                      setSelectedClassId('');
                    }}
                    className={`px-2 py-2 text-xs font-semibold ${
                      viewMode === 'teacher' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
                    }`}
                  >
                    Giáo viên
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('class');
                      if (!selectedClassId && data.classes[0]) {
                        setSelectedClassId(data.classes[0].id);
                      }
                    }}
                    className={`px-2 py-2 text-xs font-semibold ${
                      viewMode === 'class' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
                    }`}
                  >
                    Lớp học
                  </button>
                </div>
              </div>

              {viewMode === 'teacher' ? (
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">Giáo viên</label>
                  <SearchableSelect
                    options={data.teachers.map((t) => ({
                      value: t.id,
                      label: t.fullName,
                      sublabel: t.username,
                    }))}
                    value={selectedTeacherId}
                    onChange={setSelectedTeacherId}
                    emptyOptionLabel={`Lịch cá nhân (${user?.fullName ?? ''})`}
                    searchPlaceholder="Gõ tên giáo viên..."
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] font-semibold text-[#334155] mb-1">Lớp học</label>
                  <SearchableSelect
                    options={data.classes.map((c) => ({
                      value: c.id,
                      label: `Lớp ${c.name}`,
                    }))}
                    value={selectedClassId}
                    onChange={setSelectedClassId}
                    placeholder="Chọn lớp..."
                    searchPlaceholder="Gõ tên lớp..."
                  />
                </div>
              )}
            </>
          )}

          {/* Dropdown tải 3 định dạng */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              disabled={!canExport}
              onClick={() => setExportOpen((v) => !v)}
              className="ds-btn-primary w-full bg-[#0f766e] hover:bg-[#115e59] justify-between"
            >
              <span className="inline-flex items-center gap-1.5">
                <Download className="w-4 h-4" />
                <span>Tải Báo giảng</span>
              </span>
              <ChevronDown className="w-4 h-4" />
            </button>
            {exportOpen && canExport && (
              <div className="absolute left-0 right-0 mt-1 z-40 rounded-md border border-[#cbd5e1] bg-white shadow-lg overflow-hidden text-sm">
                <a
                  href={`/api/schedule/years/${selectedYearId}/weekly/export-excel?${exportQuery}`}
                  onClick={() => setExportOpen(false)}
                  className="flex items-center gap-2 px-3 py-2.5 text-[#0f172a] hover:bg-[#f1f5f9] border-b border-[#e2e8f0]"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#065f46]" />
                  <span>Tải Excel (.xlsx)</span>
                </a>
                <a
                  href={`/api/schedule/years/${selectedYearId}/weekly/export-word?${exportQuery}`}
                  onClick={() => setExportOpen(false)}
                  className="flex items-center gap-2 px-3 py-2.5 text-[#0f172a] hover:bg-[#f1f5f9] border-b border-[#e2e8f0]"
                >
                  <FileText className="w-4 h-4 text-[#1e3a8a]" />
                  <span>Tải Word (.docx)</span>
                </a>
                <button
                  type="button"
                  disabled={downloadingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-[#0f172a] hover:bg-[#f1f5f9] border-b border-[#e2e8f0] disabled:opacity-50"
                >
                  <Download className="w-4 h-4 text-[#9f1239]" />
                  <span>{downloadingPdf ? 'Đang tạo PDF...' : 'Tải PDF (.pdf)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExportOpen(false);
                    window.print();
                  }}
                  className="w-full flex items-center gap-2 px-3 py-2.5 text-left text-[#475569] hover:bg-[#f1f5f9] text-xs"
                >
                  <Printer className="w-3.5 h-3.5 text-[#64748b]" />
                  <span>In trực tiếp</span>
                </button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Link
              to={
                user && ['SUBJECT_HEAD', 'DEPUTY_PRINCIPAL', 'PRINCIPAL', 'ADMIN'].includes(user.role)
                  ? '/ttcm/day-thay?type=MAKEUP'
                  : '/day-bu-thay?type=MAKEUP'
              }
              className="ds-btn-primary text-xs px-2 py-2"
            >
              <CalendarPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Dạy bù</span>
            </Link>
            <button
              type="button"
              onClick={() => void loadSchedule()}
              disabled={loading}
              className="ds-btn-secondary text-xs px-2 py-2"
            >
              <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
              <span>Làm mới</span>
            </button>
          </div>

          {data?.activeVersion && (
            <div className="text-[11px] text-[#475569] bg-[#f8fafc] border border-[#e2e8f0] rounded px-2.5 py-1.5">
              TKB: <strong className="text-[#0f172a]">{data.activeVersion.name}</strong> (từ T{data.activeVersion.effectiveWeek})
            </div>
          )}
          </div>
        </div>

        {/* Bộ 8 thẻ thống kê tuần cân đối 2 cột × 4 hàng */}
        {ws ? (
          <div className="grid grid-cols-2 gap-2">
            {/* Hàng 1 - Ô 1: Tổng dạy & kiêm nhiệm (nổi bật) */}
            <div className="ds-card px-3 py-2.5 bg-blue-50 border-blue-300">
              <div className="text-[10px] font-bold text-[#1e3a8a] leading-tight">TỔNG DẠY &amp; KIÊM NHIỆM</div>
              <div className="text-xl font-extrabold text-[#1e3a8a] mt-0.5 leading-tight">{ws.totalPeriods}</div>
              <div className="text-[10px] text-[#334155] leading-tight mt-0.5">
                Định mức: {ws.standardPeriods}t/tuần
              </div>
            </div>

            {/* Hàng 1 - Ô 2: Tiết theo TKB (đã trừ SHL) */}
            <div className="ds-card px-3 py-2.5">
              <div className="text-[10px] font-bold text-[#475569] leading-tight">TIẾT THEO TKB</div>
              <div className="text-xl font-bold text-[#1e3a8a] mt-0.5 leading-tight">{ws.scheduledPeriods}</div>
              <div className="text-[10px] text-[#64748b] leading-tight mt-0.5">Đã trừ SHL</div>
            </div>

            {/* Hàng 2 - Ô 3: Kiêm nhiệm / CN */}
            <div className="ds-card px-3 py-2.5">
              <div className="text-[10px] font-bold text-[#475569] leading-tight">KIÊM NHIỆM / CN</div>
              <div className="text-xl font-bold text-purple-700 mt-0.5 leading-tight">{ws.dutyPeriods}</div>
              <div className="text-[10px] text-[#64748b] leading-tight mt-0.5 break-words">
                {ws.dutyDetails.length > 0 ? ws.dutyDetails.join(' · ') : 'Không có'}
              </div>
            </div>

            {/* Hàng 2 - Ô 4: Nghỉ / Không dạy */}
            <div className="ds-card px-3 py-2.5">
              <div className="text-[10px] font-bold text-[#475569] leading-tight">NGHỈ / KHÔNG DẠY</div>
              <div className="text-xl font-bold text-rose-600 mt-0.5 leading-tight">{ws.absentPeriods}</div>
            </div>

            {/* Hàng 3 - Ô 5: Dạy bù */}
            <div className="ds-card px-3 py-2.5">
              <div className="text-[10px] font-bold text-[#475569] leading-tight">DẠY BÙ</div>
              <div className="text-xl font-bold text-emerald-600 mt-0.5 leading-tight">{ws.makeupPeriods}</div>
            </div>

            {/* Hàng 3 - Ô 6: Dạy thay / Coi lớp */}
            <div className="ds-card px-3 py-2.5">
              <div className="text-[10px] font-bold text-[#475569] leading-tight">DẠY THAY / COI LỚP</div>
              <div className="text-xl font-bold text-amber-600 mt-0.5 leading-tight">{ws.substitutePeriods}</div>
            </div>

            {/* Hàng 4 - Ô 7: GDĐP */}
            <div
              className={`ds-card px-3 py-2.5 ${
                ws.gddpPeriods > 0 ? 'border-teal-200 bg-teal-50/40' : ''
              }`}
            >
              <div className="text-[10px] font-bold text-[#475569] leading-tight">GDĐP</div>
              <div className="text-xl font-bold text-teal-700 mt-0.5 leading-tight">{ws.gddpPeriods}</div>
              {ws.gddpPeriods > 0 && ws.gddpDetail && (
                <div className="text-[10px] text-teal-800/90 leading-tight mt-0.5 break-words">{ws.gddpDetail}</div>
              )}
            </div>

            {/* Hàng 4 - Ô 8: HĐTN-HN */}
            <div
              className={`ds-card px-3 py-2.5 ${
                ws.hdtnPeriods > 0 ? 'border-indigo-200 bg-indigo-50/40' : ''
              }`}
            >
              <div className="text-[10px] font-bold text-[#475569] leading-tight">HĐTN-HN</div>
              <div className="text-xl font-bold text-indigo-700 mt-0.5 leading-tight">{ws.hdtnPeriods}</div>
              {ws.hdtnPeriods > 0 && ws.hdtnDetail && (
                <div className="text-[10px] text-indigo-800/90 leading-tight mt-0.5 break-words">{ws.hdtnDetail}</div>
              )}
            </div>
          </div>
        ) : (
          /* Chế độ xem theo Lớp học: hiển thị gọn thống kê lớp, không cộng kiêm nhiệm cá nhân */
          <div className="grid grid-cols-2 gap-2">
            <div className="ds-card p-2.5 bg-blue-50 border-blue-300">
              <div className="text-[10px] font-bold text-[#1e3a8a]">TỔNG TIẾT LỚP</div>
              <div className="text-xl font-extrabold text-[#1e3a8a] mt-0.5">{items.length}</div>
            </div>
            <div className="ds-card p-2.5">
              <div className="text-[10px] font-bold text-[#475569]">CHÍNH KHÓA / CĐ</div>
              <div className="text-xl font-bold text-[#1e3a8a] mt-0.5">{mainCount}</div>
            </div>
            <div className="ds-card p-2.5">
              <div className="text-[10px] font-bold text-[#475569]">THAY / BÙ</div>
              <div className="text-xl font-bold text-[#0f766e] mt-0.5">{subMakeupCount}</div>
            </div>
            <div className="ds-card p-2.5">
              <div className="text-[10px] font-bold text-[#475569]">NGHỈ / NGOẠI LỆ</div>
              <div className="text-xl font-bold text-rose-600 mt-0.5">{offCount}</div>
            </div>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 p-3 rounded border bg-[#fff1f2] border-[#9f1239] text-[#9f1239] text-xs font-medium">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}
      </aside>

      {/* CỘT PHẢI (3/4): Tờ A4 Lịch báo giảng ngay sát đỉnh trang */}
      <div className="lg:col-span-9 min-w-0 print:w-full">

      {/* Trạng thái thiếu tuần học hoặc thiếu TKB */}
      {data?.noWeeks ? (
        <div className="ds-card p-8 text-center text-sm text-[#475569] space-y-2 print:hidden">
          <BookOpen className="w-8 h-8 mx-auto text-[#64748b]" />
          <p className="font-semibold text-[#0f172a]">Năm học này chưa được sinh danh sách tuần học.</p>
          <p>
            Phó Hiệu trưởng chuyên môn hoặc Quản trị viên cần vào mục <strong>Thiết lập năm học → Tự sinh lịch tuần học</strong>.
          </p>
        </div>
      ) : !data?.activeVersion ? (
        <div className="ds-card p-8 text-center text-sm text-[#475569] space-y-2 print:hidden">
          <BookOpen className="w-8 h-8 mx-auto text-[#64748b]" />
          <p className="font-semibold text-[#0f172a]">Chưa có Thời khóa biểu đang áp dụng cho năm học này.</p>
          <p>
            Phó Hiệu trưởng chuyên môn hoặc Quản trị viên cần nhập TKB ở mục <strong>TKB &amp; PPCT</strong>.
          </p>
        </div>
      ) : displayMode === 'cards' ? (
        /* ============================================================================
           CHẾ ĐỘ XEM DẠY TRÊN LỚP (CARD VIEW TỐI ƯU GHI SỔ ĐẦU BÀI TRÊN ĐIỆN THOẠI)
           ============================================================================ */
        <div className="space-y-3 print:hidden">
          {/* Thanh chọn nhanh ngày: Hôm nay | T2 | T3 | T4 | T5 | T6 | T7 | Cả tuần */}
          <div className="ds-card p-2.5 flex items-center gap-1.5 overflow-x-auto">
            {(
              [
                { id: 'TODAY' as const, label: 'Hôm nay' },
                { id: 2 as const, label: 'T2' },
                { id: 3 as const, label: 'T3' },
                { id: 4 as const, label: 'T4' },
                { id: 5 as const, label: 'T5' },
                { id: 6 as const, label: 'T6' },
                { id: 7 as const, label: 'T7' },
                { id: 'ALL' as const, label: 'Cả tuần' },
              ]
            ).map((pill) => {
              const active = mobileDayFilter === pill.id;
              const isTodayPill = pill.id === 'TODAY' || pill.id === todayDayOfWeek;
              return (
                <button
                  key={String(pill.id)}
                  type="button"
                  onClick={() => setMobileDayFilter(pill.id)}
                  className={[
                    'min-h-[40px] px-3 rounded-md text-xs font-bold whitespace-nowrap shrink-0 border transition-colors',
                    active
                      ? 'bg-[#1e3a8a] text-white border-[#1e3a8a] shadow-sm'
                      : isTodayPill && isCurrentWeekSelected
                        ? 'bg-[#eff6ff] text-[#1e3a8a] border-[#3b82f6]'
                        : 'bg-white text-[#334155] border-[#cbd5e1] hover:bg-[#f1f5f9]',
                  ].join(' ')}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          {isCurrentWeekSelected && !todayHasLessons && mobileDayFilter === 'ALL' && (
            <div className="rounded-md bg-[#eff6ff] border border-[#93c5fd] text-[#1e3a8a] px-3.5 py-2.5 text-xs font-medium">
              Hôm nay không có tiết dạy — đang hiển thị <strong>Cả tuần</strong> để bạn xem nhanh các ngày khác.
            </div>
          )}

          {mobileGroupedByDay.length === 0 ? (
            <div className="ds-card p-6 text-center text-sm text-[#475569]">
              Không có tiết dạy nào trong ngày đã chọn.
              {mobileDayFilter !== 'ALL' && (
                <button
                  type="button"
                  onClick={() => setMobileDayFilter('ALL')}
                  className="block mx-auto mt-3 ds-btn-secondary text-xs"
                >
                  Xem cả tuần
                </button>
              )}
            </div>
          ) : (
            mobileGroupedByDay.map((dayGroup) => (
              <div key={dayGroup.day} className="space-y-2.5">
                <div className="flex items-center justify-between px-1">
                  <div className="font-bold text-sm text-[#0f172a]">
                    {DAY_LABELS[dayGroup.day] ?? `Thứ ${dayGroup.day}`} · {formatDateVi(dayGroup.date)}
                    {dayGroup.day === todayDayOfWeek && isCurrentWeekSelected && (
                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#2563eb] text-white uppercase">
                        Hôm nay
                      </span>
                    )}
                  </div>
                  <div className="text-xs text-[#475569] font-semibold">
                    {dayGroup.morning.length + dayGroup.afternoon.length} tiết
                  </div>
                </div>

                {(['MORNING', 'AFTERNOON'] as const).map((shift) => {
                  const list = shift === 'MORNING' ? dayGroup.morning : dayGroup.afternoon;
                  if (list.length === 0) return null;
                  const isMorning = shift === 'MORNING';
                  return (
                    <div key={shift} className="space-y-2">
                      <div
                        className={`px-3 py-1.5 rounded-md text-xs font-bold uppercase tracking-wide flex items-center justify-between ${
                          isMorning
                            ? 'bg-[#eff6ff] text-[#1e3a8a] border border-[#bfdbfe]'
                            : 'bg-[#f5f3ff] text-[#5b21b6] border border-[#ddd6fe]'
                        }`}
                      >
                        <span>{isMorning ? 'BUỔI SÁNG' : 'BUỔI CHIỀU'}</span>
                        <span>{list.length} tiết</span>
                      </div>

                      {list.map((it) => {
                        const isOff =
                          it.changeType === 'ABSENCE' ||
                          it.changeType === 'HOLIDAY' ||
                          it.changeType === 'SCHOOL_EXCEPTION' ||
                          it.statusBadge.startsWith('Nghỉ');
                        const isMakeupOrSub =
                          it.source === 'MAKEUP' ||
                          it.changeType === 'SUBSTITUTION' ||
                          it.statusBadge.startsWith('Dạy bù') ||
                          it.statusBadge.startsWith('Dạy thay');
                        const isSpec = it.ppctType === 'SPECIALIZED';

                        const borderLeftClass = isOff
                          ? 'border-l-rose-500 bg-slate-50'
                          : isMakeupOrSub
                            ? 'border-l-amber-500 bg-white'
                            : isSpec
                              ? 'border-l-purple-600 bg-white'
                              : 'border-l-blue-600 bg-white';

                        const ppctLabel = it.isSpecialMarker
                          ? null
                          : it.ppctCapped
                            ? 'Hết PPCT'
                            : it.ppctNumber
                              ? isSpec
                                ? `CĐ ${it.ppctNumber}`
                                : `PPCT ${it.ppctNumber}`
                              : null;

                        return (
                          <div
                            key={it.id}
                            className={`rounded-lg border border-[#cbd5e1] border-l-4 shadow-sm p-3.5 space-y-2 ${borderLeftClass}`}
                          >
                            {/* Hàng đầu: Tiết X · Lớp · PPCT · Môn */}
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-base font-extrabold text-[#0f172a]">
                                Tiết {it.periodNumber}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-[#1e3a8a] text-white text-sm font-bold">
                                {it.className}
                              </span>
                              {ppctLabel && (
                                <span
                                  className={`px-2 py-0.5 rounded text-xs font-bold font-mono ${
                                    isSpec
                                      ? 'bg-[#ede9fe] text-[#6d28d9] border border-[#c4b5fd]'
                                      : 'bg-[#dcfce7] text-[#065f46] border border-[#86efac]'
                                  }`}
                                >
                                  {ppctLabel}
                                </span>
                              )}
                              <span className="text-xs font-semibold text-[#475569] ml-auto">
                                {it.subjectName}
                              </span>
                            </div>

                            {/* Tên bài dạy lớn, rõ, không cắt chữ */}
                            <div
                              className={`text-[16px] font-semibold leading-snug break-words ${
                                isOff ? 'text-[#64748b] line-through' : 'text-[#0f172a]'
                              }`}
                            >
                              {formatOfficialLessonTitle(it) ||
                                (it.isSpecialMarker ? 'Theo kế hoạch tuần' : 'Chưa gắn tên bài PPCT')}
                            </div>

                            {/* Badges & ghi chú */}
                            <div className="flex flex-wrap items-center gap-1.5 text-xs">
                              {it.statusBadge !== 'Chính khóa' && (
                                <span className={`px-2 py-0.5 rounded font-semibold ${getBadgeStyle(it.statusBadge)}`}>
                                  {it.statusBadge}
                                </span>
                              )}
                              {viewMode === 'class' && !it.isSpecialMarker && it.teacherName && (
                                <span className="text-[#334155] font-medium">GV: {it.teacherName}</span>
                              )}
                              {it.note && (
                                <span className="text-[#475569] italic">{it.note}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      ) : displayMode === 'official' ? (
        /* ============================================================================
           MẪU LỊCH BÁO GIẢNG CHUẨN TRƯỜNG PTDTNT THPT ĐAM SAN (1 TRANG A4)
           ============================================================================ */
        <div
          className="print-a4-portrait bg-white border border-[#94a3b8] rounded-lg shadow-sm px-6 py-6 sm:px-8 sm:py-7 max-w-[900px] mx-auto text-black print:!mt-0 print:border-0 print:rounded-none print:shadow-none print:px-0 print:py-0 print:max-w-none"
          style={{ fontFamily: "'Times New Roman', Times, serif" }}
        >
          {/* Quốc hiệu & Tên trường (chuẩn NĐ 30/2020) */}
          <div className="grid grid-cols-2 gap-4 text-center text-[13pt] print:text-[13pt] leading-snug mb-2.5 print:mb-1.5">
            <div>
              <div className="uppercase">SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK</div>
              <div className="inline-block">
                <div className="font-bold uppercase">TRƯỜNG PTDTNT THPT ĐAM SAN</div>
                <div className="mx-auto mt-1 border-b border-black" style={{ width: '33.333%' }} />
              </div>
            </div>
            <div>
              <div className="font-bold uppercase">CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
              <div className="inline-block">
                <div className="font-bold">Độc lập - Tự do - Hạnh phúc</div>
                <div className="mx-auto mt-1 border-b border-black w-full" />
              </div>
            </div>
          </div>

          {/* Tiêu đề & Thông tin tuần */}
          <div className="text-center mt-2 mb-2 print:mt-1 print:mb-1">
            <h2 className="text-[14pt] print:text-[14pt] font-bold uppercase tracking-wide">LỊCH BÁO GIẢNG</h2>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[13pt] print:text-[13pt] mb-1 px-0.5">
            <div>
              <span className="font-bold uppercase">TUẦN HỌC THỨ:</span>{' '}
              <span className="font-bold ml-1.5">{data.selectedWeek?.displayCode ?? data.selectedWeek?.weekNumber ?? ''}</span>
              {viewMode === 'class' && selectedClassName && (
                <span className="ml-4 font-bold">Lớp: {selectedClassName}</span>
              )}
            </div>
            <div>
              Từ ngày:{' '}
              <span className="font-bold">
                {data.selectedWeek ? formatDayMonth(data.selectedWeek.startDate) : ''}
              </span>{' '}
              đến ngày:{' '}
              <span className="font-bold">
                {data.selectedWeek ? formatDateVi(data.selectedWeek.endDate) : ''}
              </span>
            </div>
          </div>

          {viewMode === 'teacher' && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px] print:text-[11.5pt] mb-1 px-0.5">
              <div>
                Họ và tên giáo viên:{' '}
                <span className="font-bold">{data.teacherInfo?.fullName ?? user?.fullName ?? ''}</span>
              </div>
              <div>
                Tổ chuyên môn:{' '}
                <span className="font-bold">{data.teacherInfo?.subjectGroupName ?? ''}</span>
              </div>
            </div>
          )}

          {/* Bảng 7 cột chuẩn Đam San (Thứ 2..7 × Tiết 1..5) — 13pt nội dung, co gọn chuẩn 1 trang A4 */}
          <table className="w-full table-fixed border-collapse border-[1.5px] border-black text-[13pt] print:text-[13pt] leading-[1.15] print:leading-[1.12]">
            <thead>
              <tr className="text-center font-bold">
                <th className="border border-black px-0.5 py-1 print:py-[2px] w-[5%]">Thứ</th>
                <th className="border border-black px-0.5 py-1 print:py-[2px] w-[5%]">Tiết</th>
                <th className="border border-black px-0.5 py-1 print:py-[2px] w-[8%]">Môn</th>
                <th className="border border-black px-0.5 py-1 print:py-[2px] w-[7%]">Lớp</th>
                <th className="border border-black px-0.5 py-1 print:py-[2px] w-[8%]">PPCT</th>
                <th className="border border-black px-1.5 py-1 print:py-[2px] w-[41%]">Tên bài dạy</th>
                <th className="border border-black px-1.5 py-1 print:py-[2px] w-[26%]">Ghi chú</th>
              </tr>
            </thead>
            <tbody>
              {officialGrid.map((dayBlock) =>
                dayBlock.rows.map((row, rIdx) => {
                  const isLastPeriodOfDay = rIdx === 4;
                  const cellBottomClass = isLastPeriodOfDay
                    ? 'border-b-[1.5px] border-b-solid border-b-black'
                    : 'border-b border-dotted border-b-[#64748b]';
                  const mItems = row.morningItems;

                  return (
                    <tr key={`${dayBlock.day}-${row.period}`} className="align-middle h-[24px] print:h-[5.5mm]">
                      {rIdx === 0 && (
                        <td
                          rowSpan={5}
                          className="border-l border-r border-black border-b-[1.5px] border-b-black text-center font-bold align-middle"
                        >
                          {dayBlock.day}
                        </td>
                      )}
                      <td className={`border-r border-black ${cellBottomClass} text-center py-[2.5px] print:py-[1.5px] px-0.5`}>
                        {row.period}
                      </td>
                      <td className={`border-r border-black ${cellBottomClass} text-center py-[2.5px] print:py-[1.5px] px-0.5 break-words leading-tight`}>
                        {mItems.length > 0 && (distinctSubjectsCount > 1 || viewMode === 'class' || rIdx === 0 || mItems[0].subjectName)
                          ? mItems.map((it, i) => <div key={it.id || i}>{it.subjectName}</div>)
                          : ''}
                      </td>
                      <td className={`border-r border-black ${cellBottomClass} text-center py-[2.5px] print:py-[1.5px] px-0.5`}>
                        {mItems.map((it, i) => (
                          <div key={it.id || i}>{it.className}</div>
                        ))}
                      </td>
                      <td className={`border-r border-black ${cellBottomClass} text-center py-[2.5px] print:py-[1.5px] px-0.5`}>
                        {mItems.map((it, i) => (
                          <div
                            key={it.id || i}
                            className={it.ppctType === 'SPECIALIZED' ? 'font-semibold' : undefined}
                          >
                            {formatOfficialPpctCell(it)}
                          </div>
                        ))}
                      </td>
                      <td className={`border-r border-black ${cellBottomClass} text-left py-[2.5px] print:py-[1.5px] px-1.5 break-words`}>
                        {mItems.map((it, i) => (
                          <div
                            key={it.id || i}
                            className={
                              it.changeType === 'ABSENCE' || it.changeType === 'HOLIDAY'
                                ? 'italic'
                                : undefined
                            }
                          >
                            {formatOfficialLessonTitle(it)}
                            {viewMode === 'class' && !it.isSpecialMarker && it.teacherName ? ` (${it.teacherName})` : ''}
                          </div>
                        ))}
                      </td>
                      <td className={`border-r border-black ${cellBottomClass} text-left py-[2px] print:py-[1px] px-1 text-[12px] print:text-[10.5pt] break-words`}>
                        {row.notes.map((n, i) => (
                          <div key={i}>{n}</div>
                        ))}
                      </td>
                    </tr>
                  );
                }),
              )}
            </tbody>
          </table>

          {/* Khối chữ ký GIÁO VIÊN — TỔ TRƯỞNG */}
          <div className="grid grid-cols-2 gap-4 text-center mt-4 print:mt-3 text-[13.5px] print:text-[11.5pt]">
            <div>
              <div className="font-bold uppercase">GIÁO VIÊN</div>
              <div className="h-14 print:h-12" />
              <div className="font-bold">
                {viewMode === 'teacher'
                  ? data.teacherInfo?.fullName ?? user?.fullName ?? ''
                  : ''}
              </div>
            </div>
            <div>
              <div className="font-bold uppercase">TỔ TRƯỞNG</div>
              <div className="h-14 print:h-12" />
              <div className="font-bold">
                {viewMode === 'teacher' ? data.teacherInfo?.subjectHeadName ?? '' : ''}
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* ============================================================================
           CHẾ ĐỘ XEM DANH SÁCH CHI TIẾT (TÌM KIẾM / LỌC NHANH)
           ============================================================================ */
        <div className="ds-card overflow-x-auto print:hidden">
          <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-bold text-sm">
              <Calendar className="w-4 h-4" />
              <span>
                Lịch báo giảng chi tiết
                {data?.selectedWeek ? ` — Tuần ${data.selectedWeek.weekNumber}` : ''}
              </span>
              <span className="text-xs font-normal text-[#cbd5e1]">
                ({filteredItems.length}
                {scheduleSearch.trim() ? ` / ${items.length}` : ''} tiết)
              </span>
            </div>
            <div className="relative w-60">
              <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={scheduleSearch}
                onChange={(e) => setScheduleSearch(e.target.value)}
                placeholder="Tìm lớp, môn, tên bài, GV..."
                className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
              />
            </div>
          </div>

          {filteredItems.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#475569]">
              Không có tiết dạy nào trong tuần này cho đối tượng đang chọn.
            </div>
          ) : (
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f1f5f9] border-b border-[#94a3b8] text-[#0f172a]">
                <tr>
                  <th className="px-3 py-2.5">Thứ / Ngày</th>
                  <th className="px-3 py-2.5">Buổi · Tiết</th>
                  <th className="px-3 py-2.5">Lớp</th>
                  <th className="px-3 py-2.5">Môn học</th>
                  <th className="px-3 py-2.5">Giáo viên thực dạy</th>
                  <th className="px-3 py-2.5">Tiến độ PPCT &amp; Tên bài học</th>
                  <th className="px-3 py-2.5">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cbd5e1]">
                {filteredItems.map((item) => (
                  <tr key={item.id} className="hover:bg-[#f8fafc]">
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-bold text-[#0f172a]">{DAY_LABELS[item.dayOfWeek] ?? `Thứ ${item.dayOfWeek}`}</div>
                      <div className="text-xs text-[#475569]">{formatDateVi(item.date)}</div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <div className="font-semibold">
                        {item.shift === 'MORNING' ? 'Sáng' : 'Chiều'} · Tiết {item.periodNumber}
                      </div>
                      <div className="text-xs text-[#475569]">{item.timeRange}</div>
                    </td>
                    <td className="px-3 py-2.5 font-bold text-[#1e3a8a]">{item.className}</td>
                    <td className="px-3 py-2.5 font-medium">{item.subjectName}</td>
                    <td className="px-3 py-2.5">
                      {item.isSpecialMarker ? (
                        <span className="italic text-[#64748b]">Theo kế hoạch tuần</span>
                      ) : (
                        item.teacherName
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      {item.isSpecialMarker ? (
                        <span className="text-xs italic text-[#475569]">
                          Xác nhận riêng ở mục GDĐP / HĐTN-HN (không đếm trùng từ TKB)
                        </span>
                      ) : item.ppctCapped ? (
                        <span className="text-xs font-semibold text-[#92400e]">
                          Đã hoàn thành 100% trần PPCT cả năm (dừng cộng tiết thực dạy trên Bảng kê)
                        </span>
                      ) : item.ppctNumber ? (
                        <div>
                          <span
                            className={`inline-block font-mono text-xs font-bold px-1.5 py-0.5 rounded mr-1.5 border ${
                              item.ppctType === 'SPECIALIZED'
                                ? 'bg-[#f5f3ff] text-[#6d28d9] border-[#c4b5fd]'
                                : 'bg-[#eff6ff] text-[#1e3a8a] border-[#bfdbfe]'
                            }`}
                          >
                            {item.ppctType === 'SPECIALIZED' ? `CĐ Tiết ${item.ppctNumber}` : `Tiết ${item.ppctNumber}`}
                          </span>
                          <span className="text-[#0f172a]">
                            {item.ppctTitle ?? '(Chưa nhập tên bài PPCT cho tiết này)'}
                          </span>
                        </div>
                      ) : (
                        <span className="text-xs text-[#475569]">{item.ppctTitle ?? 'Không tiêu thụ PPCT'}</span>
                      )}
                      {item.note && <div className="text-xs text-[#64748b] mt-0.5">Ghi chú: {item.note}</div>}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <span className={`inline-block text-xs font-semibold px-2.5 py-1 rounded ${getBadgeStyle(item.statusBadge)}`}>
                        {item.statusBadge}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
      </div>
    </div>
  );
}
