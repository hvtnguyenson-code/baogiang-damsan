import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { formatDateVi, formatVnSignatureDate } from '../lib/date';
import { DateInputVi } from '../components/DateInputVi';
import { SearchableSelect } from '../components/SearchableSelect';
import {
  Send,
  CheckCircle2,
  AlertCircle,
  FileCheck2,
  Printer,
  Download,
  FileSpreadsheet,
  FileText,
  ChevronDown,
  AlertTriangle,
  Info,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { useWorkingYear } from '../context/WorkingYearContext';

interface AcademicWeek {
  id: string;
  semester: number;
  weekNumber: number;
  displayCode?: string;
  isNoQuota?: boolean;
  startDate: string;
  endDate: string;
  isHoliday: boolean;
}

interface WeeklyStatementRow {
  weekNumber: number | null;
  weekLabel: string;
  startDate: string;
  endDate: string;
  isHoliday: boolean;
  classesTaught: string;
  standardPeriods: number;
  assignedPeriods: number;
  assignedDetails?: string[];
  notTaughtPeriods: number;
  notTaughtDetails: string[];
  makeupPeriods: number;
  makeupDetails: string[];
  substitutionPeriods: number;
  substitutionDetails: string[];
  dutyPeriods: number;
  dutyDetails: string[];
  specialActivityPeriods: number;
  totalPeriods: number;
}

interface StatementPreview {
  teacher: {
    id: string;
    fullName: string;
    username: string;
    role: string;
    subjectGroupName: string | null;
  };
  fromDate: string;
  toDate: string;
  weeksCount: number;
  daysWithoutTimetable: number;
  timetableSummary: {
    versionName: string;
    effectiveDate: string;
    weeklyPeriods: number;
  } | null;
  standardPeriodsPerWeek: number;
  hasWorkloadRule: boolean;
  gddpCoefficient: number;
  hdtnCoefficient: number;
  dutyReductions: {
    dutyName: string;
    scopeNote: string | null;
    reducedPeriodsPerWeek: number;
  }[];
  totalReducedPerWeek: number;
  effectiveQuotaPerWeek: number;
  quotaPeriods: number;
  breakdown: {
    mainPeriods: number;
    absenceDeducted: number;
    substitutionPeriods: number;
    makeupPeriods: number;
    dutyPeriodsTotal: number;
    gddpPeriods: number;
    hdtnPeriods: number;
  };
  weeklyRows: WeeklyStatementRow[];
  ppctCappedNotes?: string[];
  unmatchedChanges?: {
    id: string;
    changeType: string;
    date: string;
    shift: string;
    periodNumber: number;
    className: string | null;
    reason: string | null;
  }[];
  taughtPeriods: number;
  balancePeriods: number;
}

interface SavedStatement {
  id: string;
  periodLabel: string;
  fromDate: string;
  toDate: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  taughtPeriods: number;
  quotaPeriods: number;
  balancePeriods: number;
  reviewNote: string | null;
  submittedAt: string | null;
  approvedAt: string | null;
  approver: { id: string; fullName: string } | null;
}

const STATUS_BADGE: Record<SavedStatement['status'], { label: string; cls: string }> = {
  DRAFT: { label: 'Bản nháp', cls: 'bg-[#e2e8f0] text-[#334155]' },
  SUBMITTED: { label: 'Đang chờ duyệt', cls: 'bg-[#fef3c7] text-[#78350f]' },
  APPROVED: { label: 'Đã phê duyệt (Khóa)', cls: 'bg-[#dcfce7] text-[#065f46]' },
  REJECTED: { label: 'Trả lại chỉnh sửa', cls: 'bg-[#fee2e2] text-[#9f1239]' },
};

const ROLE_VI: Record<string, string> = {
  TEACHER: 'Giáo viên',
  SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
  DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng',
  PRINCIPAL: 'Hiệu trưởng',
  ADMIN: 'Quản trị hệ thống',
};

function defaultMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  const first = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  const last = new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
  const label = `Tháng ${String(m + 1).padStart(2, '0')}/${y}`;
  return { first, last, label };
}

function shortDate(iso: string) {
  const [, m, d] = iso.split('-');
  return `${d}/${m}`;
}

interface MonthWeekBucket {
  key: string; // YYYY-MM
  label: string;
  periodLabel: string;
  fromDate: string;
  toDate: string;
  firstWeekNumber: number;
  lastWeekNumber: number;
  weekCount: number;
}

function buildMonthWeekBuckets(weeks: AcademicWeek[]): MonthWeekBucket[] {
  const map = new Map<string, AcademicWeek[]>();
  for (const w of weeks) {
    // Quy tắc gom tuần trọn vẹn: tuần vắt qua 2 tháng thuộc về tháng chứa ngày Thứ 5 (startDate + 3 ngày = đa số ngày học)
    const start = new Date(`${w.startDate.slice(0, 10)}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() + 3);
    const key = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
    const arr = map.get(key) ?? [];
    arr.push(w);
    map.set(key, arr);
  }
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([key, list]) => {
      const sorted = [...list].sort((a, b) => a.weekNumber - b.weekNumber);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const [y, m] = key.split('-');
      const wRange =
        first.weekNumber === last.weekNumber
          ? `Tuần ${String(first.weekNumber).padStart(2, '0')}`
          : `Tuần ${String(first.weekNumber).padStart(2, '0')}–${String(last.weekNumber).padStart(2, '0')}`;
      return {
        key,
        label: `Tháng ${m}/${y} (${sorted.length} tuần: ${wRange} · ${shortDate(first.startDate.slice(0, 10))}→${shortDate(last.endDate.slice(0, 10))})`,
        periodLabel: `Tháng ${m}/${y} (${wRange})`,
        fromDate: first.startDate.slice(0, 10),
        toDate: last.endDate.slice(0, 10),
        firstWeekNumber: first.weekNumber,
        lastWeekNumber: last.weekNumber,
        weekCount: sorted.length,
      };
    });
}

export function TeacherStatementPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const def = defaultMonthRange();
  const [weeks, setWeeks] = useState<AcademicWeek[]>([]);
  const [selectedMonthKey, setSelectedMonthKey] = useState<string>('');
  const [fromWeekNum, setFromWeekNum] = useState<string>('');
  const [toWeekNum, setToWeekNum] = useState<string>('');
  const [fromDate, setFromDate] = useState(def.first);
  const [toDate, setToDate] = useState(def.last);
  const [periodLabel, setPeriodLabel] = useState(def.label);
  const [personalNote, setPersonalNote] = useState('');

  const [preview, setPreview] = useState<StatementPreview | null>(null);
  const [statements, setStatements] = useState<SavedStatement[]>([]);
  const [busy, setBusy] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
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

  const monthBuckets = useMemo(() => buildMonthWeekBuckets(weeks), [weeks]);

  useEffect(() => {
    if (!selectedYearId) return;
    void apiRequest<{ weeks: AcademicWeek[] }>(`/api/setup/years/${selectedYearId}/weeks`)
      .then((res) => {
        const list = res.weeks ?? [];
        setWeeks(list);
        if (list.length > 0) {
          const buckets = buildMonthWeekBuckets(list);
          const now = new Date();
          const curKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
          const matched = buckets.find((b) => b.key === curKey);
          if (matched) {
            setSelectedMonthKey(matched.key);
            setFromWeekNum(String(matched.firstWeekNumber));
            setToWeekNum(String(matched.lastWeekNumber));
            setFromDate(matched.fromDate);
            setToDate(matched.toDate);
            setPeriodLabel(matched.periodLabel);
          }
        }
      })
      .catch(() => setWeeks([]));
  }, [selectedYearId]);

  const handleSelectMonth = (monthKey: string) => {
    setSelectedMonthKey(monthKey);
    if (!monthKey) return;
    const b = monthBuckets.find((item) => item.key === monthKey);
    if (!b) return;
    setFromWeekNum(String(b.firstWeekNumber));
    setToWeekNum(String(b.lastWeekNumber));
    setFromDate(b.fromDate);
    setToDate(b.toDate);
    setPeriodLabel(b.periodLabel);
  };

  const applyWeekRange = (startNumStr: string, endNumStr: string) => {
    setSelectedMonthKey('');
    setFromWeekNum(startNumStr);
    setToWeekNum(endNumStr);
    const sNum = Number(startNumStr);
    const eNum = Number(endNumStr || startNumStr);
    if (!sNum) return;
    const low = Math.min(sNum, eNum || sNum);
    const high = Math.max(sNum, eNum || sNum);
    const wStart = weeks.find((w) => w.weekNumber === low);
    const wEnd = weeks.find((w) => w.weekNumber === high) ?? wStart;
    if (!wStart || !wEnd) return;
    setFromDate(wStart.startDate.slice(0, 10));
    setToDate(wEnd.endDate.slice(0, 10));
    setPeriodLabel(
      low === high
        ? `Tuần ${String(low).padStart(2, '0')} (HK${wStart.semester})`
        : `Tuần ${String(low).padStart(2, '0')}–${String(high).padStart(2, '0')}`,
    );
  };

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const [pRes, mRes] = await Promise.all([
        apiRequest<{ preview: StatementPreview }>(
          `/api/statements/years/${selectedYearId}/preview?fromDate=${fromDate}&toDate=${toDate}`,
        ),
        apiRequest<{ statements: SavedStatement[] }>(`/api/statements/years/${selectedYearId}/mine`),
      ]);
      setPreview(pRes.preview);
      setStatements(mRes.statements);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được bảng kê tiết dạy.',
      });
    }
  }, [selectedYearId, fromDate, toDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    setBusy(true);
    setNotice(null);
    try {
      await apiRequest(`/api/statements/years/${selectedYearId}/submit`, {
        method: 'POST',
        body: JSON.stringify({ periodLabel, fromDate, toDate }),
      });
      setNotice({
        type: 'success',
        text: `Đã chốt bản chụp (Snapshot) và gửi duyệt bảng kê "${periodLabel}" thành công.`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không gửi được bảng kê.',
      });
    } finally {
      setBusy(false);
    }
  };

  const today = new Date();
  const isCompactPrint = (preview?.weeklyRows.length ?? 0) >= 5;
  const canExport = Boolean(selectedYearId && fromDate && toDate);
  const exportQuery = `fromDate=${encodeURIComponent(fromDate)}&toDate=${encodeURIComponent(
    toDate,
  )}&periodLabel=${encodeURIComponent(periodLabel)}&personalNote=${encodeURIComponent(personalNote)}`;

  const handleDownloadPdf = async () => {
    if (!selectedYearId || !fromDate || !toDate) return;
    setExportOpen(false);
    setDownloadingPdf(true);
    setNotice(null);
    try {
      const resp = await fetch(`/api/statements/years/${selectedYearId}/my-export-pdf?${exportQuery}`, {
        credentials: 'include',
      });
      if (!resp.ok) {
        throw new Error('Không tải được file PDF Bảng kê.');
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = (periodLabel || `${fromDate}_${toDate}`).replace(/[^\w-]+/g, '_');
      a.download = `Bang_Ke_Tiet_Day_${safeName}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof Error ? err.message : 'Lỗi tải file PDF.' });
    } finally {
      setDownloadingPdf(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start print:block">
      {/* CỘT TRÁI (1/4, sticky): Bộ lọc kỳ + Gửi duyệt + Dropdown tải 3 định dạng + Lịch sử */}
      <aside className="lg:col-span-3 lg:sticky lg:top-4 space-y-3 print:hidden">
        <form onSubmit={handleSubmit} className="ds-card p-3.5 space-y-2.5">
          <div>
            <h1 className="text-base font-bold text-[#0f172a] leading-tight">Bảng kê số tiết dạy</h1>
            <p className="text-xs text-[#475569] mt-0.5">
              Năm học: <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
            </p>
          </div>

          {weeks.length > 0 && (
            <>
              <div>
                <label className="block text-[11px] font-semibold mb-1">Chọn nhanh theo Tháng</label>
                <SearchableSelect
                  options={monthBuckets.map((b) => ({
                    value: b.key,
                    label: b.label,
                  }))}
                  value={selectedMonthKey}
                  onChange={handleSelectMonth}
                  emptyOptionLabel="-- Tự chọn tuần/ngày --"
                  searchPlaceholder="Gõ tháng (VD: 01/2027)..."
                />
              </div>
              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Từ tuần</label>
                  <SearchableSelect
                    options={weeks.map((w) => ({
                      value: String(w.weekNumber),
                      label: `Tuần ${w.displayCode ?? String(w.weekNumber).padStart(2, '0')} (${shortDate(w.startDate.slice(0, 10))} → ${shortDate(w.endDate.slice(0, 10))})`,
                      sublabel: `HK${w.semester}`,
                    }))}
                    value={fromWeekNum}
                    onChange={(v) => applyWeekRange(v, toWeekNum || v)}
                    emptyOptionLabel="-- Chọn tuần đầu --"
                    searchPlaceholder="Gõ số tuần..."
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold mb-1">Đến tuần</label>
                  <SearchableSelect
                    options={weeks.map((w) => ({
                      value: String(w.weekNumber),
                      label: `Tuần ${w.displayCode ?? String(w.weekNumber).padStart(2, '0')} (${shortDate(w.startDate.slice(0, 10))} → ${shortDate(w.endDate.slice(0, 10))})`,
                      sublabel: `HK${w.semester}`,
                    }))}
                    value={toWeekNum}
                    onChange={(v) => applyWeekRange(fromWeekNum || v, v)}
                    emptyOptionLabel="-- Chọn tuần cuối --"
                    searchPlaceholder="Gõ số tuần..."
                  />
                </div>
              </div>
            </>
          )}

          <div className="space-y-2">
            <div>
              <label className="block text-[11px] font-semibold mb-1">Từ ngày</label>
              <DateInputVi
                value={fromDate}
                onChange={(v) => {
                  setSelectedMonthKey('');
                  setFromWeekNum('');
                  setToWeekNum('');
                  setFromDate(v);
                }}
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold mb-1">Đến ngày</label>
              <DateInputVi
                value={toDate}
                onChange={(v) => {
                  setSelectedMonthKey('');
                  setFromWeekNum('');
                  setToWeekNum('');
                  setToDate(v);
                }}
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold mb-1">Tên kỳ bảng kê</label>
            <input value={periodLabel} onChange={(e) => setPeriodLabel(e.target.value)} required className="ds-input text-xs py-1.5" />
          </div>

          <div>
            <label className="block text-[11px] font-semibold mb-1">Ghi chú cá nhân</label>
            <input
              value={personalNote}
              onChange={(e) => setPersonalNote(e.target.value)}
              placeholder="Tập sự, con nhỏ, nghỉ ốm..."
              className="ds-input text-xs py-1.5"
            />
          </div>

          <button type="submit" disabled={busy || !selectedYearId} className="ds-btn-primary w-full text-xs py-2.5">
            <Send className="w-4 h-4" />
            <span>{busy ? 'Đang chốt...' : 'Chốt & Gửi duyệt'}</span>
          </button>

          {/* Dropdown tải 3 định dạng */}
          <div className="relative" ref={exportMenuRef}>
            <button
              type="button"
              disabled={!canExport}
              onClick={() => setExportOpen((v) => !v)}
              className="ds-btn-primary w-full bg-[#0f766e] hover:bg-[#115e59] justify-between text-xs py-2.5"
            >
              <span className="inline-flex items-center gap-1.5">
                <Download className="w-4 h-4" />
                <span>Tải Bảng kê</span>
              </span>
              <ChevronDown className="w-4 h-4" />
            </button>
            {exportOpen && canExport && (
              <div className="absolute left-0 right-0 mt-1 z-40 rounded-md border border-[#cbd5e1] bg-white shadow-lg overflow-hidden text-sm">
                <a
                  href={`/api/statements/years/${selectedYearId}/my-export-excel?${exportQuery}`}
                  onClick={() => setExportOpen(false)}
                  className="flex items-center gap-2 px-3 py-2.5 text-[#0f172a] hover:bg-[#f1f5f9] border-b border-[#e2e8f0]"
                >
                  <FileSpreadsheet className="w-4 h-4 text-[#065f46]" />
                  <span>Tải Excel (.xlsx)</span>
                </a>
                <a
                  href={`/api/statements/years/${selectedYearId}/my-export-word?${exportQuery}`}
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
        </form>

        {notice && (
          <div
            role="status"
            className={`flex items-start gap-2 p-3 rounded border text-xs font-medium ${
              notice.type === 'success'
                ? 'bg-[#ecfdf5] border-[#065f46] text-[#065f46]'
                : 'bg-[#fff1f2] border-[#9f1239] text-[#9f1239]'
            }`}
          >
            {notice.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Lịch sử bảng kê đã chốt (gọn ở cột trái) */}
        <div className="ds-card overflow-hidden">
          <div className="bg-[#1e293b] text-white px-3 py-2 font-bold text-xs flex items-center gap-1.5">
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Đã gửi ({statements.length})</span>
          </div>
          <div className="divide-y divide-[#cbd5e1] max-h-60 overflow-y-auto text-xs">
            {statements.length === 0 ? (
              <div className="p-3 text-center text-[#64748b]">Chưa chốt bảng kê nào.</div>
            ) : (
              statements.map((st) => {
                const badge = STATUS_BADGE[st.status];
                return (
                  <div key={st.id} className="p-2.5 space-y-1 hover:bg-[#f8fafc]">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-[#0f172a] leading-tight">{st.periodLabel}</span>
                      <span className="font-mono font-bold text-[#1e3a8a] shrink-0">{st.taughtPeriods}t</span>
                    </div>
                    <div className="text-[11px] text-[#64748b]">
                      {formatDateVi(st.fromDate)} → {formatDateVi(st.toDate)}
                    </div>
                    <span className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded ${badge.cls}`}>
                      {badge.label}
                    </span>
                    {st.reviewNote && <div className="text-[11px] italic text-[#64748b]">"{st.reviewNote}"</div>}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>

      {/* CỘT PHẢI (3/4): Bảng kê số tiết dạy A4 ngang sát đỉnh trang */}
      <div className="lg:col-span-9 min-w-0 space-y-3 print:w-full print:space-y-0">

      {/* Cảnh báo nếu tài khoản chưa có tiết trên TKB hoặc TKB chưa phủ kỳ */}
      {preview &&
        (!preview.timetableSummary || preview.timetableSummary.weeklyPeriods === 0 || preview.daysWithoutTimetable > 0) && (
          <div className="flex items-start gap-2.5 p-3.5 rounded border border-[#b45309] bg-[#fffbeb] text-[#78350f] text-sm print:hidden">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              {!preview.timetableSummary && (
                <div>Chưa có phiên bản TKB nào trong năm học này nên cột Số tiết phân công dạy/tuần hiện bằng 0.</div>
              )}
              {preview.timetableSummary && preview.timetableSummary.weeklyPeriods === 0 && (
                <div>
                  Tài khoản <strong>{preview.teacher.fullName}</strong> ({preview.teacher.username}) hiện có{' '}
                  <strong>0 tiết/tuần</strong> trong TKB ({preview.timetableSummary.versionName}). Nếu bạn đang đăng nhập tài khoản quản trị/mẫu, hãy đăng nhập tài khoản giáo viên hoặc xem bảng tổng hợp toàn trường tại mục <strong>Phê duyệt &amp; Thống kê</strong>.
                </div>
              )}
              {preview.timetableSummary && preview.daysWithoutTimetable > 0 && (
                <div>
                  Có <strong>{preview.daysWithoutTimetable} ngày</strong> trong kỳ nằm trước ngày bắt đầu áp dụng TKB (
                  {preview.timetableSummary.effectiveDate}) nên chưa có tiết phân công.
                </div>
              )}
            </div>
          </div>
        )}

      {/* Cảnh báo đối soát nếu có bản ghi Nghỉ dạy / Dạy thay không khớp TKB gốc */}
      {preview && preview.unmatchedChanges && preview.unmatchedChanges.length > 0 && (
        <div className="flex items-start gap-2.5 p-3.5 rounded border border-[#9f1239] bg-[#fff1f2] text-[#881337] text-sm print:hidden">
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#9f1239]" />
          <div className="space-y-1">
            <div className="font-bold">
              Cảnh báo đối soát TKB: Có {preview.unmatchedChanges.length} bản ghi nghỉ dạy / dạy thay chưa khớp với ô TKB gốc nên chưa trừ vào Cột 4
            </div>
            <ul className="list-disc pl-5 text-xs space-y-0.5">
              {preview.unmatchedChanges.map((u) => (
                <li key={u.id}>
                  Ngày <strong>{formatDateVi(u.date)}</strong> · {u.shift === 'MORNING' ? 'Sáng' : 'Chiều'} Tiết {u.periodNumber}
                  {u.className ? ` · Lớp ${u.className}` : ''}
                  {u.reason ? ` (${u.reason})` : ''} — không có tiết TKB tương ứng vào ngày/buổi/tiết này.
                </li>
              ))}
            </ul>
            <div className="text-xs text-[#9f1239]">
              Vào mục <strong>Dạy thay / Dạy bù</strong> để hủy bản ghi sai ngày/tiết và khai báo lại đúng ô TKB.
            </div>
          </div>
        </div>
      )}

      {/* Cảnh báo nổi bật khi giáo viên có bảng kê bị trả lại chỉnh sửa */}
      {(() => {
        const currentRejected = statements.find(
          (st) =>
            st.status === 'REJECTED' &&
            st.fromDate.slice(0, 10) === fromDate &&
            st.toDate.slice(0, 10) === toDate,
        );
        const rejectedBanner = currentRejected ?? statements.find((st) => st.status === 'REJECTED') ?? null;
        if (!rejectedBanner) return null;
        const isDifferentPeriod =
          rejectedBanner.fromDate.slice(0, 10) !== fromDate || rejectedBanner.toDate.slice(0, 10) !== toDate;
        return (
          <div className="flex items-start gap-3 p-4 rounded-md border-2 border-[#9f1239] bg-[#fff1f2] text-[#881337] print:hidden">
            <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#9f1239]" />
            <div className="space-y-1.5 flex-1 min-w-0">
              <div className="font-bold text-sm">
                Bảng kê kỳ [{rejectedBanner.periodLabel}] đã bị trả lại chỉnh sửa
              </div>
              <div className="text-sm space-y-0.5">
                {rejectedBanner.approver?.fullName && (
                  <div>
                    Người trả lại: <strong>{rejectedBanner.approver.fullName}</strong>
                  </div>
                )}
                <div>
                  Lý do cụ thể:{' '}
                  <strong className="text-[#9f1239]">
                    {rejectedBanner.reviewNote || 'Chưa ghi lý do chi tiết.'}
                  </strong>
                </div>
              </div>
              {isDifferentPeriod && (
                <button
                  type="button"
                  onClick={() => {
                    setFromDate(rejectedBanner.fromDate.slice(0, 10));
                    setToDate(rejectedBanner.toDate.slice(0, 10));
                    setPeriodLabel(rejectedBanner.periodLabel);
                  }}
                  className="mt-1 inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1.5 rounded bg-[#9f1239] text-white hover:bg-[#881337]"
                >
                  Mở đúng kỳ này để sửa &amp; gửi lại
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Thông báo khi có lớp đã hoàn thành 100% trần PPCT (Chính khóa + Chuyên đề) và tự dừng tính tiết */}
      {preview && preview.ppctCappedNotes && preview.ppctCappedNotes.length > 0 && (
        <div className="flex items-start gap-2.5 p-3.5 rounded border border-[#b45309] bg-[#fffbeb] text-[#78350f] text-sm print:hidden">
          <Info className="w-5 h-5 shrink-0 mt-0.5 text-[#b45309]" />
          <div className="space-y-1">
            <div className="font-bold">Đã áp dụng trần PPCT (Chính khóa + Chuyên đề)</div>
            <ul className="list-disc pl-5 text-xs space-y-0.5">
              {preview.ppctCappedNotes.map((note, idx) => (
                <li key={idx}>{note}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* BẢNG KÊ SỐ TIẾT DẠY CHUẨN MẪU TRƯỜNG PTDTNT THPT ĐAM SAN */}
      {preview && (
        <div
          className={`print-a4-landscape ds-card p-4 sm:p-8 space-y-3 print:!mt-0 print:border-0 print:shadow-none print:p-0 print:text-black ${
            isCompactPrint ? 'print:space-y-1.5' : 'print:space-y-2'
          }`}
          style={{ fontFamily: "'Times New Roman', Times, serif" }}
        >
          {/* Quốc hiệu & Tiêu đề biểu mẫu (hiển thị đẹp cả trên màn hình và khi In, chuẩn NĐ 30/2020) */}
          <div className="grid grid-cols-2 gap-4 text-center text-[11pt] sm:text-[12pt] print:text-[12pt] leading-snug">
            <div>
              <div className="font-semibold uppercase">SỞ GIÁO DỤC VÀ ĐÀO TẠO ĐẮK LẮK</div>
              <div className="inline-block">
                <div className="font-bold uppercase">TRƯỜNG PTDTNT THPT ĐAM SAN</div>
                <div className="mx-auto mt-1 border-b border-black" style={{ width: '33.333%' }} />
              </div>
            </div>
            <div>
              <div className="font-bold uppercase">CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM</div>
              <div className="inline-block">
                <div className="font-semibold">Độc lập – Tự do – Hạnh phúc</div>
                <div className="mx-auto mt-1 border-b border-black w-full" />
              </div>
            </div>
          </div>

          <div className="text-center pt-1">
            <h2 className="text-[13pt] print:text-[13pt] font-bold uppercase text-[#0f172a]">BẢNG KÊ SỐ TIẾT DẠY</h2>
            <div className="text-[12pt] print:text-[12pt] font-medium text-[#334155]">
              {periodLabel} · Năm học {selectedYear?.name ?? ''}
            </div>
          </div>

          <div className="text-[12pt] print:text-[12pt] space-y-0.5 text-[#0f172a]">
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <span>
                <strong>Họ và tên:</strong> {preview.teacher.fullName}
              </span>
              <span>
                <strong>Chức vụ:</strong> {ROLE_VI[preview.teacher.role] ?? preview.teacher.role}
              </span>
              {preview.teacher.subjectGroupName && (
                <span>
                  <strong>Tổ chuyên môn:</strong> {preview.teacher.subjectGroupName}
                </span>
              )}
            </div>
            {personalNote && (
              <div>
                <strong>Ghi chú:</strong> {personalNote}
              </div>
            )}
          </div>

          <div className="text-center font-bold uppercase text-sm underline underline-offset-4 text-[#0f172a]">
            PHẦN KÊ KHAI
          </div>

          {/* Bảng 8 cột chuẩn mẫu Đam San — 12pt nội dung (tiêu đề 13pt), tự ép gọn 1 trang A4 ngang */}
          <div className="md:hidden text-[11px] text-[#64748b] italic print:hidden">
            Vuốt ngang bảng để xem đầy đủ 8 cột.
          </div>
          <div className="overflow-x-auto -mx-2 px-2 sm:mx-0 sm:px-0 print:overflow-visible">
            <table
              className={`w-full border-collapse border border-[#334155] print:table-fixed print:border-[1.5px] print:border-black text-[12pt] print:text-[12pt] break-words ${
                isCompactPrint ? 'print:leading-[1.08] [&_td]:print:py-1 [&_th]:print:py-1' : 'leading-[1.15] print:leading-[1.12]'
              }`}
            >
              <thead className="bg-[#f1f5f9] text-[#0f172a] text-center">
                <tr>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 w-28 print:w-[11%]">Tuần</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 print:w-[13%]">Dạy lớp</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 w-20 print:w-[7%]">Tiết tiêu chuẩn /tuần</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 w-20 print:w-[8%]">Số tiết phân công dạy/tuần</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 print:w-[15%]">Không dạy (Lớp–Lí do)</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 print:w-[15%]">Dạy bù (Lớp–thứ)</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 print:w-[14%]">Dạy thay (Lớp–thứ–GV)</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 w-20 print:w-[9%]">Kiêm nhiệm</th>
                  <th className="border border-[#334155] print:border-black px-2 py-2 print:py-1 print:px-1 w-24 print:w-[8%]">Tổng số tiết /tuần</th>
                </tr>
                <tr className="bg-[#f8fafc] italic font-normal text-[#475569]">
                  <th className="border border-[#334155] px-1 py-1"></th>
                  <th className="border border-[#334155] px-1 py-1">1</th>
                  <th className="border border-[#334155] px-1 py-1">2</th>
                  <th className="border border-[#334155] px-1 py-1">3</th>
                  <th className="border border-[#334155] px-1 py-1">4</th>
                  <th className="border border-[#334155] px-1 py-1">5</th>
                  <th className="border border-[#334155] px-1 py-1">6</th>
                  <th className="border border-[#334155] px-1 py-1">7</th>
                  <th className="border border-[#334155] px-1 py-1">8=3-4+5+6+7</th>
                </tr>
              </thead>
              <tbody>
                {preview.weeklyRows.map((row, idx) => (
                  <tr key={idx} className={row.isHoliday ? 'bg-[#fefce8]' : 'hover:bg-[#f8fafc]'}>
                    <td className="border border-[#334155] px-2 py-2 text-center align-top">
                      <div className="font-bold">{row.weekLabel}</div>
                      <div className="text-[11px] text-[#475569]">
                        Từ {shortDate(row.startDate)} đến {shortDate(row.endDate)}
                      </div>
                      {row.isHoliday && <div className="text-[11px] font-semibold text-[#b45309]">Nghỉ lễ</div>}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 align-top">{row.classesTaught || '—'}</td>
                    <td className="border border-[#334155] px-2 py-2 text-center font-mono align-top">
                      {row.standardPeriods || ''}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 text-center font-mono align-top">
                      {row.assignedDetails && row.assignedDetails.length > 0 ? (
                        <div>
                          <div className="font-bold">
                            {Number(row.assignedPeriods.toFixed(2)).toString().replace('.', ',')}
                          </div>
                          {row.assignedDetails.map((d, i) => (
                            <div key={i} className="text-[10px] text-[#334155] font-sans leading-tight">
                              {d}
                            </div>
                          ))}
                        </div>
                      ) : (
                        Number(row.assignedPeriods.toFixed(2)).toString().replace('.', ',')
                      )}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 align-top">
                      {row.notTaughtPeriods > 0 ? (
                        <div className="space-y-0.5">
                          <div className="font-mono font-bold text-[#9f1239]">{row.notTaughtPeriods} tiết</div>
                          {row.notTaughtDetails.map((d, i) => (
                            <div key={i} className="text-[11px] text-[#334155]">
                              {d}
                            </div>
                          ))}
                        </div>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 align-top">
                      {row.makeupPeriods > 0 ? (
                        <div className="space-y-0.5">
                          <div className="font-mono font-bold text-[#1e3a8a]">{row.makeupPeriods} tiết</div>
                          {row.makeupDetails.map((d, i) => (
                            <div key={i} className="text-[11px] text-[#334155]">
                              {d}
                            </div>
                          ))}
                        </div>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 align-top">
                      {row.substitutionPeriods > 0 ? (
                        <div className="space-y-0.5">
                          <div className="font-mono font-bold text-[#0f766e]">{row.substitutionPeriods} tiết</div>
                          {row.substitutionDetails.map((d, i) => (
                            <div key={i} className="text-[11px] text-[#334155]">
                              {d}
                            </div>
                          ))}
                        </div>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 text-center font-mono align-top">
                      {row.dutyPeriods > 0 ? (
                        <div>
                          <div className="font-bold">
                            {Number(row.dutyPeriods.toFixed(2)).toString().replace('.', ',')}
                          </div>
                          {row.dutyDetails.map((d, i) => (
                            <div key={i} className="text-[10px] text-[#475569] font-sans leading-tight">
                              {d}
                            </div>
                          ))}
                        </div>
                      ) : (
                        ''
                      )}
                    </td>
                    <td className="border border-[#334155] px-2 py-2 text-center font-mono font-bold text-[#1e3a8a] align-top">
                      {row.totalPeriods}
                    </td>
                  </tr>
                ))}
                <tr className="bg-[#f1f5f9] font-bold">
                  <td colSpan={8} className="border border-[#334155] px-3 py-2 text-center text-sm uppercase">
                    Tổng số tiết
                  </td>
                  <td className="border border-[#334155] px-2 py-2 text-center font-mono text-base text-[#1e3a8a]">
                    {preview.taughtPeriods}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="flex items-start gap-2 p-2.5 rounded bg-[#f8fafc] border border-[#cbd5e1] text-xs text-[#475569] print:hidden">
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#1e3a8a]" />
            <span>
              Cột <strong>Tiết tiêu chuẩn/tuần (Cột 2)</strong> chỉ dùng để tham chiếu; <strong>Kiêm nhiệm (Cột 7)</strong> được cộng trực tiếp vào <strong>Tổng số tiết/tuần (Cột 8)</strong> đúng mẫu Trường Đam San. Việc tổng hợp thừa/thiếu cuối học kỳ và cuối năm học do Phó Hiệu trưởng thực hiện tại mục Thống kê.
            </span>
          </div>

          {/* Phần ngày ký & chữ ký chuẩn mẫu Đam San (hiển thị đẹp khi in) */}
          <div className={`pt-2 space-y-3 print:break-inside-avoid ${isCompactPrint ? 'print:pt-1 print:space-y-1' : 'print:pt-1 print:space-y-2'}`}>
            <div className="text-right text-[12pt] italic text-[#334155]">
              Ea Drông, {formatVnSignatureDate(today)}
            </div>
            <div className="grid grid-cols-3 gap-4 text-center text-[12pt]">
              <div>
                <div className="font-bold uppercase">NGƯỜI KÊ</div>
                <div className={isCompactPrint ? 'h-10 print:h-8' : 'h-14 print:h-11'} />
                <div className="font-semibold">{preview.teacher.fullName}</div>
              </div>
              <div>
                <div className="font-bold uppercase">TỔ TRƯỞNG</div>
                <div className={isCompactPrint ? 'h-10 print:h-8' : 'h-14 print:h-11'} />
              </div>
              <div>
                <div className="font-bold uppercase">HIỆU TRƯỞNG</div>
                <div className={isCompactPrint ? 'h-10 print:h-8' : 'h-14 print:h-11'} />
              </div>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
