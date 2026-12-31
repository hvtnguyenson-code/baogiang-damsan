import { Link } from 'react-router-dom';
import { useEffect, useState, useCallback, useMemo } from 'react';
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
  List,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';
import { useAuth } from '../context/AuthContext';

interface WeekItem {
  id: string;
  weekNumber: number;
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
  activeVersion: { id: string; name: string; effectiveWeek: number } | null;
  teacherInfo?: TeacherInfo | null;
  noWeeks?: boolean;
  items: ScheduleItem[];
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
  const [displayMode, setDisplayMode] = useState<'official' | 'list'>('official');
  const [selectedTeacherId, setSelectedTeacherId] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scheduleSearch, setScheduleSearch] = useState('');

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

  return (
    <div className="space-y-4">
      {/* Header điều khiển (ẩn khi in) */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Thời khóa biểu &amp; Lịch báo giảng tuần</h1>
          <p className="text-sm text-[#334155]">
            Tự động đồng bộ TKB, PPCT (Chính khóa &amp; Chuyên đề) và biến động theo đúng mẫu nộp BGH hàng tuần · Năm học:{' '}
            <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!data?.selectedWeek || !data?.activeVersion}
            className="ds-btn-primary bg-[#0f766e] hover:bg-[#115e59]"
          >
            <Printer className="w-4 h-4" />
            <span>In / Xuất PDF (A4)</span>
          </button>
          {selectedYearId && data?.selectedWeek && data?.activeVersion && (
            <a
              href={`/api/schedule/years/${selectedYearId}/weekly/export-excel?week=${data.selectedWeek.weekNumber}${
                viewMode === 'class' && selectedClassId
                  ? `&classId=${encodeURIComponent(selectedClassId)}`
                  : selectedTeacherId
                    ? `&teacherId=${encodeURIComponent(selectedTeacherId)}`
                    : ''
              }`}
              className="ds-btn-secondary"
            >
              <Download className="w-4 h-4" />
              <span>Tải Excel (A4)</span>
            </a>
          )}
          <Link
            to={
              user && ['SUBJECT_HEAD', 'DEPUTY_PRINCIPAL', 'PRINCIPAL', 'ADMIN'].includes(user.role)
                ? '/ttcm/day-thay?type=MAKEUP'
                : '/day-bu-thay?type=MAKEUP'
            }
            className="ds-btn-primary"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Khai báo dạy bù</span>
          </Link>
          <button type="button" onClick={() => void loadSchedule()} disabled={loading} className="ds-btn-secondary">
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
        </div>
      </div>

      {/* Bộ lọc tuần, chuyển tuần nhanh & chọn kiểu hiển thị (ẩn khi in) */}
      <div className="ds-card p-4 flex flex-wrap items-end gap-3 print:hidden">
        <div className="flex items-end gap-1.5">
          <button
            type="button"
            onClick={() => handleStepWeek(-1)}
            disabled={currentWeekIdx <= 0}
            title="Tuần trước"
            className="min-h-[44px] px-2.5 rounded border border-[#94a3b8] bg-white text-[#1e293b] hover:bg-[#f1f5f9] disabled:opacity-40"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="min-w-[235px]">
            <label className="block text-xs font-semibold text-[#334155] mb-1">Tuần học</label>
            <SearchableSelect
              options={weeksList.map((w) => ({
                value: String(w.weekNumber),
                label: `Tuần ${w.weekNumber} (${formatDateVi(w.startDate)} – ${formatDateVi(w.endDate)})`,
              }))}
              value={weekNumber}
              onChange={setWeekNumber}
              placeholder="Chọn tuần học..."
              searchPlaceholder="Gõ số tuần hoặc ngày..."
            />
          </div>
          <button
            type="button"
            onClick={() => handleStepWeek(1)}
            disabled={currentWeekIdx < 0 || currentWeekIdx >= weeksList.length - 1}
            title="Tuần tiếp theo"
            className="min-h-[44px] px-2.5 rounded border border-[#94a3b8] bg-white text-[#1e293b] hover:bg-[#f1f5f9] disabled:opacity-40"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[#334155] mb-1">Kiểu hiển thị</label>
          <div className="flex rounded overflow-hidden border border-[#94a3b8]">
            <button
              type="button"
              onClick={() => setDisplayMode('official')}
              className={`px-3 min-h-[44px] text-sm font-semibold inline-flex items-center gap-1.5 ${
                displayMode === 'official' ? 'bg-[#0f766e] text-white' : 'bg-white text-[#1e293b]'
              }`}
            >
              <FileText className="w-4 h-4" />
              <span>Mẫu Lịch báo giảng</span>
            </button>
            <button
              type="button"
              onClick={() => setDisplayMode('list')}
              className={`px-3 min-h-[44px] text-sm font-semibold inline-flex items-center gap-1.5 ${
                displayMode === 'list' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
              }`}
            >
              <List className="w-4 h-4" />
              <span>Danh sách chi tiết</span>
            </button>
          </div>
        </div>

        {data?.canViewAll && (
          <>
            <div>
              <label className="block text-xs font-semibold text-[#334155] mb-1">Chế độ xem</label>
              <div className="flex rounded overflow-hidden border border-[#94a3b8]">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('teacher');
                    setSelectedClassId('');
                  }}
                  className={`px-3 min-h-[44px] text-sm font-semibold ${
                    viewMode === 'teacher' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
                  }`}
                >
                  Theo Giáo viên
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('class');
                    if (!selectedClassId && data.classes[0]) {
                      setSelectedClassId(data.classes[0].id);
                    }
                  }}
                  className={`px-3 min-h-[44px] text-sm font-semibold ${
                    viewMode === 'class' ? 'bg-[#1e3a8a] text-white' : 'bg-white text-[#1e293b]'
                  }`}
                >
                  Theo Lớp học
                </button>
              </div>
            </div>

            {viewMode === 'teacher' ? (
              <div className="min-w-[230px]">
                <label className="block text-xs font-semibold text-[#334155] mb-1">Giáo viên</label>
                <SearchableSelect
                  options={data.teachers.map((t) => ({
                    value: t.id,
                    label: t.fullName,
                    sublabel: t.username,
                  }))}
                  value={selectedTeacherId}
                  onChange={setSelectedTeacherId}
                  emptyOptionLabel={`-- Lịch cá nhân (${user?.fullName ?? ''}) --`}
                  searchPlaceholder="Gõ tên giáo viên..."
                />
              </div>
            ) : (
              <div className="min-w-[160px]">
                <label className="block text-xs font-semibold text-[#334155] mb-1">Lớp học</label>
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

        {data?.activeVersion && (
          <div className="ml-auto text-xs text-[#475569] bg-[#f1f5f9] border border-[#cbd5e1] rounded px-3 py-2">
            TKB đang áp dụng: <strong className="text-[#0f172a]">{data.activeVersion.name}</strong> (từ tuần {data.activeVersion.effectiveWeek})
          </div>
        )}
      </div>

      {error && (
        <div className="flex items-center gap-2 p-3.5 rounded border bg-[#fff1f2] border-[#9f1239] text-[#9f1239] text-sm font-medium print:hidden">
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI tổng quan tuần (ẩn khi in) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 print:hidden">
        <div className="ds-card p-3.5">
          <div className="text-xs font-semibold text-[#475569]">TỔNG TIẾT TRONG TUẦN</div>
          <div className="text-2xl font-bold text-[#0f172a] mt-1">{items.length}</div>
        </div>
        <div className="ds-card p-3.5">
          <div className="text-xs font-semibold text-[#475569]">CHÍNH KHÓA / CHUYÊN ĐỀ</div>
          <div className="text-2xl font-bold text-[#1e3a8a] mt-1">{mainCount}</div>
        </div>
        <div className="ds-card p-3.5">
          <div className="text-xs font-semibold text-[#475569]">DẠY THAY / DẠY BÙ</div>
          <div className="text-2xl font-bold text-[#0f766e] mt-1">{subMakeupCount}</div>
        </div>
        <div className="ds-card p-3.5">
          <div className="text-xs font-semibold text-[#475569]">NGHỈ DẠY / NGOẠI LỆ</div>
          <div className="text-2xl font-bold text-[#9f1239] mt-1">{offCount}</div>
        </div>
      </div>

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
      ) : displayMode === 'official' ? (
        /* ============================================================================
           MẪU LỊCH BÁO GIẢNG CHUẨN TRƯỜNG PTDTNT THPT ĐAM SAN (1 TRANG A4)
           ============================================================================ */
        <div
          className="print-a4-portrait bg-white border border-[#94a3b8] rounded-lg shadow-sm px-6 py-6 sm:px-8 sm:py-7 max-w-[900px] mx-auto text-black print:!mt-0 print:border-0 print:rounded-none print:shadow-none print:px-0 print:py-0 print:max-w-none"
          style={{ fontFamily: "'Times New Roman', Times, serif" }}
        >
          {/* Quốc hiệu & Tên trường */}
          <div className="grid grid-cols-2 gap-4 text-center text-[13px] print:text-[11.5pt] leading-snug mb-2.5 print:mb-2">
            <div>
              <div className="uppercase">SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK</div>
              <div className="font-bold uppercase inline-block border-b border-black pb-0.5">
                TRƯỜNG PTDTNT THPT ĐAM SAN
              </div>
            </div>
            <div>
              <div className="font-bold uppercase">CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
              <div className="font-bold inline-block border-b border-black pb-0.5">
                Độc lập - Tự do - Hạnh phúc
              </div>
            </div>
          </div>

          {/* Tiêu đề & Thông tin tuần */}
          <div className="text-center mt-2 mb-2 print:mt-1.5 print:mb-1.5">
            <h2 className="text-[19px] print:text-[15pt] font-bold uppercase tracking-wide">LỊCH BÁO GIẢNG</h2>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[13.5px] print:text-[11.5pt] mb-1 px-0.5">
            <div>
              <span className="font-bold uppercase">TUẦN HỌC THỨ:</span>{' '}
              <span className="font-bold ml-1.5">{data.selectedWeek?.weekNumber ?? ''}</span>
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

          {/* Bảng 7 cột chuẩn Đam San (Thứ 2..7 × Tiết 1..5) — co gọn chuẩn 1 trang A4 */}
          <table className="w-full table-fixed border-collapse border-[1.5px] border-black text-[13px] print:text-[11pt] leading-[1.2] print:leading-[1.12]">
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
  );
}
