import { useEffect, useState, useCallback, useMemo } from 'react';
import { DateInputVi } from '../components/DateInputVi';
import { SearchableSelect } from '../components/SearchableSelect';
import { formatDateVi } from '../lib/date';
import { CheckCircle2, XCircle, AlertCircle, AlertTriangle, Download, Printer, BarChart3, ClipboardCheck, Search, Eye, X, Calendar } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';
import { useAuth } from '../context/AuthContext';

type SubTab = 'queue' | 'stats';

interface WeekOption {
  id: string;
  weekNumber: number;
  displayCode?: string;
  isNoQuota?: boolean;
  semester: number;
  startDate: string;
  endDate: string;
  isHoliday: boolean;
}

interface SnapshotWeeklyRow {
  weekNumber: number | null;
  weekLabel: string;
  startDate: string;
  endDate: string;
  isHoliday: boolean;
  classesTaught: string;
  standardPeriods: number;
  assignedPeriods: number;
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

interface StatementSnapshot {
  teacher?: {
    fullName: string;
    username: string;
    role: string;
    subjectGroupName: string | null;
  };
  fromDate?: string;
  toDate?: string;
  weeksCount?: number;
  standardPeriodsPerWeek?: number;
  totalReducedPerWeek?: number;
  effectiveQuotaPerWeek?: number;
  quotaPeriods?: number;
  taughtPeriods?: number;
  balancePeriods?: number;
  dutyReductions?: { dutyName: string; scopeNote: string | null; reducedPeriodsPerWeek: number }[];
  breakdown?: {
    mainPeriods: number;
    absenceDeducted: number;
    substitutionPeriods: number;
    makeupPeriods: number;
    dutyPeriodsTotal: number;
    gddpPeriods: number;
    hdtnPeriods: number;
  };
  weeklyRows?: SnapshotWeeklyRow[];
}

interface QueueItem {
  id: string;
  periodLabel: string;
  fromDate: string;
  toDate: string;
  status: 'DRAFT' | 'SUBMITTED' | 'APPROVED' | 'REJECTED';
  taughtPeriods: number;
  quotaPeriods: number;
  balancePeriods: number;
  reviewNote: string | null;
  submittedAt?: string | null;
  approvedAt?: string | null;
  snapshotData?: StatementSnapshot | null;
  teacher: {
    id: string;
    fullName: string;
    username: string;
    role?: string;
    subjectGroup: { name: string } | null;
  };
  approver: { id: string; fullName: string } | null;
}

const ROLE_VI: Record<string, string> = {
  TEACHER: 'Giáo viên',
  SUBJECT_HEAD: 'Tổ trưởng chuyên môn',
  DEPUTY_PRINCIPAL: 'Phó Hiệu trưởng',
  PRINCIPAL: 'Hiệu trưởng',
  ADMIN: 'Quản trị hệ thống',
};

interface StatRow {
  teacher: { id: string; fullName: string; subjectGroupName: string | null };
  weeksCount: number;
  weeklyRows?: { standardPeriods: number; isHoliday?: boolean }[];
  standardPeriodsPerWeek: number;
  totalReducedPerWeek: number;
  quotaPeriods: number;
  taughtPeriods: number;
  balancePeriods: number;
  breakdown: {
    mainPeriods: number;
    absenceDeducted: number;
    substitutionPeriods: number;
    makeupPeriods: number;
    dutyPeriodsTotal: number;
    gddpPeriods: number;
    hdtnPeriods: number;
  };
}

interface StatsResponse {
  totals: {
    teacherCount: number;
    weeksCount?: number;
    daysWithoutTimetable?: number;
    timetableEffectiveDate?: string | null;
    timetableVersionName?: string | null;
    totalMain?: number;
    totalMakeup?: number;
    totalSubstitution?: number;
    totalSpecial?: number;
    totalDuty?: number;
    totalTaught: number;
    totalQuota: number;
    totalExcess: number;
    totalDeficit: number;
  };
  rows: StatRow[];
}

function defaultMonthRange() {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth();
  return {
    first: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10),
    last: new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10),
  };
}

function shortDayMonth(iso: string): string {
  const [, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}`;
}

export function ApprovalStatsPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const { user } = useAuth();
  const [tab, setTab] = useState<SubTab>('queue');

  const def = defaultMonthRange();
  const [weeks, setWeeks] = useState<WeekOption[]>([]);
  const [selectedWeekId, setSelectedWeekId] = useState('');
  const [fromWeekId, setFromWeekId] = useState('');
  const [toWeekId, setToWeekId] = useState('');
  const [fromDate, setFromDate] = useState(def.first);
  const [toDate, setToDate] = useState(def.last);
  const [groupFilter, setGroupFilter] = useState('');
  const [teacherSearch, setTeacherSearch] = useState('');
  const [queueSearch, setQueueSearch] = useState('');

  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [viewingItem, setViewingItem] = useState<QueueItem | null>(null);
  const [rejectTarget, setRejectTarget] = useState<QueueItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const canApprove = user && ['SUBJECT_HEAD', 'DEPUTY_PRINCIPAL', 'PRINCIPAL'].includes(user.role);

  useEffect(() => {
    if (!selectedYearId) return;
    apiRequest<{ weeks: WeekOption[] }>(`/api/setup/years/${selectedYearId}/weeks`)
      .then((res) => setWeeks(res.weeks))
      .catch(() => setWeeks([]));
  }, [selectedYearId]);

  const handleSelectWeek = (weekId: string) => {
    setSelectedWeekId(weekId);
    setFromWeekId(weekId);
    setToWeekId(weekId);
    if (!weekId) return;
    const found = weeks.find((w) => w.id === weekId);
    if (found) {
      setFromDate(found.startDate.slice(0, 10));
      setToDate(found.endDate.slice(0, 10));
    }
  };

  const handleSelectFromWeek = (weekId: string) => {
    setFromWeekId(weekId);
    if (!weekId) {
      setSelectedWeekId('');
      return;
    }
    const fromW = weeks.find((w) => w.id === weekId);
    if (!fromW) return;
    setFromDate(fromW.startDate.slice(0, 10));
    const currentToW = weeks.find((w) => w.id === toWeekId);
    if (!currentToW || currentToW.weekNumber < fromW.weekNumber) {
      setToWeekId(fromW.id);
      setToDate(fromW.endDate.slice(0, 10));
      setSelectedWeekId(fromW.id);
    } else if (currentToW.id === fromW.id) {
      setSelectedWeekId(fromW.id);
    } else {
      setSelectedWeekId('');
    }
  };

  const handleSelectToWeek = (weekId: string) => {
    setToWeekId(weekId);
    if (!weekId) {
      setSelectedWeekId('');
      return;
    }
    const toW = weeks.find((w) => w.id === weekId);
    if (!toW) return;
    setToDate(toW.endDate.slice(0, 10));
    const currentFromW = weeks.find((w) => w.id === fromWeekId);
    if (!currentFromW || currentFromW.weekNumber > toW.weekNumber) {
      setFromWeekId(toW.id);
      setFromDate(toW.startDate.slice(0, 10));
      setSelectedWeekId(toW.id);
    } else if (currentFromW.id === toW.id) {
      setSelectedWeekId(toW.id);
    } else {
      setSelectedWeekId('');
    }
  };

  const handleManualFromDate = (val: string) => {
    setFromDate(val);
    const matchFrom = weeks.find((w) => w.startDate.slice(0, 10) === val);
    const matchTo = weeks.find((w) => w.endDate.slice(0, 10) === toDate);
    setFromWeekId(matchFrom?.id ?? '');
    setToWeekId(matchTo?.id ?? '');
    setSelectedWeekId(matchFrom && matchTo && matchFrom.id === matchTo.id ? matchFrom.id : '');
  };

  const handleManualToDate = (val: string) => {
    setToDate(val);
    const matchFrom = weeks.find((w) => w.startDate.slice(0, 10) === fromDate);
    const matchTo = weeks.find((w) => w.endDate.slice(0, 10) === val);
    setFromWeekId(matchFrom?.id ?? '');
    setToWeekId(matchTo?.id ?? '');
    setSelectedWeekId(matchFrom && matchTo && matchFrom.id === matchTo.id ? matchFrom.id : '');
  };

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const [qRes, sRes] = await Promise.all([
        apiRequest<{ statements: QueueItem[] }>(`/api/statements/years/${selectedYearId}/queue`),
        apiRequest<StatsResponse>(
          `/api/statements/years/${selectedYearId}/statistics?fromDate=${fromDate}&toDate=${toDate}`,
        ),
      ]);
      setQueue(qRes.statements);
      setStats(sRes);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được dữ liệu phê duyệt & thống kê.',
      });
    }
  }, [selectedYearId, fromDate, toDate]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!viewingItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setViewingItem(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewingItem]);

  const handleReview = async (id: string, decision: 'APPROVED' | 'REJECTED', explicitNote?: string) => {
    const noteToSend = (explicitNote ?? reviewNotes[id] ?? '').trim();
    if (decision === 'REJECTED' && !noteToSend) {
      setNotice({
        type: 'error',
        text: 'Vui lòng nhập lý do trả lại bảng kê để giáo viên biết và chỉnh sửa.',
      });
      return;
    }
    setBusyId(id);
    setNotice(null);
    try {
      await apiRequest(`/api/statements/${id}/review`, {
        method: 'POST',
        body: JSON.stringify({ decision, reviewNote: noteToSend }),
      });
      setNotice({
        type: 'success',
        text: decision === 'APPROVED' ? 'Đã phê duyệt và khóa cứng bảng kê.' : 'Đã trả lại bảng kê cho giáo viên chỉnh sửa.',
      });
      setRejectTarget(null);
      setRejectReason('');
      if (viewingItem?.id === id) setViewingItem(null);
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Thao tác duyệt không thành công.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const openRejectModal = (item: QueueItem) => {
    setRejectTarget(item);
    setRejectReason((reviewNotes[item.id] ?? '').trim());
  };

  const QUICK_REJECT_REASONS = [
    'Thiếu tiết dạy bù',
    'Chưa khớp ngày nghỉ / dạy thay',
    'Sai số tiết kiêm nhiệm',
    'Chưa đủ số tuần trong kỳ',
  ];

  const pendingCount = queue.filter((q) => q.status === 'SUBMITTED').length;
  const filteredQueue = useMemo(
    () =>
      queue.filter((item) =>
        matchesVi(queueSearch, item.teacher.fullName, item.teacher.subjectGroup?.name, item.periodLabel, item.status),
      ),
    [queue, queueSearch],
  );

  const groupOptions = useMemo(() => {
    if (!stats) return [];
    return Array.from(
      new Set(stats.rows.map((r) => r.teacher.subjectGroupName).filter((g): g is string => Boolean(g))),
    ).sort((a, b) => a.localeCompare(b, 'vi'));
  }, [stats]);

  const filteredRows = useMemo(() => {
    if (!stats) return [];
    return stats.rows.filter((r) => {
      if (groupFilter && (r.teacher.subjectGroupName ?? '') !== groupFilter) return false;
      return matchesVi(teacherSearch, r.teacher.fullName, r.teacher.subjectGroupName);
    });
  }, [stats, groupFilter, teacherSearch]);

  const filteredTotals = useMemo(() => {
    const sum = (fn: (r: StatRow) => number) =>
      Number(filteredRows.reduce((acc, r) => acc + fn(r), 0).toFixed(2));
    const quota = sum((r) => r.quotaPeriods);
    const main = sum((r) => r.breakdown.mainPeriods);
    const makeup = sum((r) => r.breakdown.makeupPeriods);
    const sub = sum((r) => r.breakdown.substitutionPeriods);
    const teaching = Number((main + makeup + sub).toFixed(2));
    const gddp = sum((r) => r.breakdown.gddpPeriods);
    const hdtn = sum((r) => r.breakdown.hdtnPeriods);
    const special = Number((gddp + hdtn).toFixed(2));
    const duty = sum((r) => r.breakdown.dutyPeriodsTotal);
    const total = Number((teaching + duty + gddp + hdtn).toFixed(2));
    const netBalance = Number((total - quota).toFixed(2));
    return {
      quota,
      main,
      makeup,
      sub,
      teaching,
      gddp,
      hdtn,
      special,
      duty,
      taught: total,
      excess: sum((r) => (r.balancePeriods > 0 ? r.balancePeriods : 0)),
      deficit: sum((r) => (r.balancePeriods < 0 ? Math.abs(r.balancePeriods) : 0)),
      netBalance,
    };
  }, [filteredRows]);

  const weeksCount = stats?.totals.weeksCount ?? (filteredRows[0]?.weeksCount ?? 0);
  const daysWithoutTkb = stats?.totals.daysWithoutTimetable ?? 0;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#0f172a]">Phê duyệt bảng kê &amp; Thống kê tiết dạy</h1>
        <p className="text-sm text-[#334155]">
          Duyệt bảng kê theo đúng tuyến TTCM / PHT / Hiệu trưởng và tổng hợp thừa thiếu tiết toàn trường · Năm học:{' '}
          <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <button
          type="button"
          onClick={() => setTab('queue')}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 ${
            tab === 'queue' ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]' : 'bg-white text-[#1e293b] border-[#94a3b8]'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>Hàng đợi phê duyệt ({pendingCount} chờ duyệt)</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('stats')}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 ${
            tab === 'stats' ? 'bg-[#0f766e] text-white border-[#0f766e]' : 'bg-white text-[#1e293b] border-[#94a3b8]'
          }`}
        >
          <BarChart3 className="w-4 h-4" />
          <span>Thống kê tiết dạy ({stats?.totals.teacherCount ?? 0} GV)</span>
        </button>
        {tab === 'queue' && selectedYearId && (
          <a
            href={`/api/statements/years/${selectedYearId}/approvals/export-excel`}
            className="ds-btn-secondary ml-auto"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Excel tình hình nộp / duyệt</span>
          </a>
        )}
      </div>

      {notice && (
        <div
          role="status"
          className={`flex items-start gap-2.5 p-3.5 rounded border text-sm font-medium ${
            notice.type === 'success'
              ? 'bg-[#ecfdf5] border-[#065f46] text-[#065f46]'
              : 'bg-[#fff1f2] border-[#9f1239] text-[#9f1239]'
          }`}
        >
          {notice.type === 'success' ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* TAB 1: HÀNG ĐỢI DUYỆT */}
      {tab === 'queue' && (
        <div className="ds-card overflow-x-auto">
          <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-sm">
              Danh sách bảng kê đã gửi ({filteredQueue.length}
              {queueSearch.trim() ? ` / ${queue.length}` : ''})
            </span>
            <div className="relative w-60">
              <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={queueSearch}
                onChange={(e) => setQueueSearch(e.target.value)}
                placeholder="Tìm nhanh GV, tổ, kỳ kê khai..."
                className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
              />
            </div>
          </div>
          <div className="divide-y divide-[#cbd5e1]">
            {filteredQueue.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#475569]">
                Không có bảng kê nào phù hợp.
              </div>
            ) : (
              filteredQueue.map((item) => (
                <div key={item.id} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-[#0f172a]">{item.teacher.fullName}</span>
                      {item.teacher.subjectGroup && (
                        <span className="text-xs px-2 py-0.5 rounded bg-[#f1f5f9] text-[#334155]">
                          {item.teacher.subjectGroup.name}
                        </span>
                      )}
                      <span className="text-xs font-semibold text-[#1e3a8a]">· {item.periodLabel}</span>
                    </div>
                    <div className="text-sm text-[#334155]">
                      Tổng thực hiện: <strong>{item.taughtPeriods}</strong> · ĐM chuẩn: <strong>{item.quotaPeriods}</strong> · Chênh lệch:{' '}
                      <strong className={item.balancePeriods >= 0 ? 'text-[#065f46]' : 'text-[#9f1239]'}>
                        {item.balancePeriods > 0 ? `+${item.balancePeriods}` : item.balancePeriods} tiết
                      </strong>
                    </div>
                    {item.reviewNote && (
                      <div className="text-xs italic text-[#64748b]">Ghi chú duyệt: "{item.reviewNote}"</div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setViewingItem(item)}
                      className="ds-btn-secondary text-xs px-3 py-1.5 min-h-[38px]"
                    >
                      <Eye className="w-4 h-4" />
                      <span>Xem chi tiết</span>
                    </button>
                    {item.status === 'SUBMITTED' && canApprove ? (
                      <>
                        <input
                          value={reviewNotes[item.id] ?? ''}
                          onChange={(e) => setReviewNotes((prev) => ({ ...prev, [item.id]: e.target.value }))}
                          placeholder="Ghi chú duyệt (tùy chọn)"
                          className="ds-input w-52 text-xs min-h-[38px]"
                        />
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleReview(item.id, 'APPROVED')}
                          className="ds-btn-primary text-xs px-3 py-1.5 min-h-[38px]"
                        >
                          <CheckCircle2 className="w-4 h-4" />
                          <span>Phê duyệt</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => openRejectModal(item)}
                          className="ds-btn-danger text-xs px-3 py-1.5 min-h-[38px]"
                        >
                          <XCircle className="w-4 h-4" />
                          <span>Trả lại</span>
                        </button>
                      </>
                    ) : (
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded ${
                          item.status === 'APPROVED'
                            ? 'bg-[#dcfce7] text-[#065f46]'
                            : item.status === 'REJECTED'
                              ? 'bg-[#fee2e2] text-[#9f1239]'
                              : 'bg-[#fef3c7] text-[#78350f]'
                        }`}
                      >
                        {item.status === 'APPROVED'
                          ? `Đã duyệt (${item.approver?.fullName ?? ''})`
                          : item.status === 'REJECTED'
                            ? 'Đã trả lại'
                            : 'Chờ duyệt'}
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* TAB 2: THỐNG KÊ */}
      {tab === 'stats' && (
        <div className="space-y-4 print-a4-landscape">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3 print:hidden">
            {/* Hàng 1: Khối lọc Thời gian (3 ô tuần rộng rãi, 2 ô ngày vừa khít) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-[1.35fr_1.35fr_1.35fr_0.95fr_0.95fr] gap-3 items-end">
              <div className="w-full min-w-0">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Chọn nhanh 1 tuần</label>
                <SearchableSelect
                  options={weeks.map((w) => ({
                    value: w.id,
                    label: `Tuần ${w.displayCode ?? String(w.weekNumber).padStart(2, '0')} (${shortDayMonth(w.startDate)} → ${shortDayMonth(w.endDate)})${w.isHoliday ? ' [Nghỉ]' : ''}${w.isNoQuota ? ' [ĐM 0]' : ''}`,
                    sublabel: `HK${w.semester}`,
                  }))}
                  value={selectedWeekId}
                  onChange={handleSelectWeek}
                  emptyOptionLabel="-- Chọn 1 tuần --"
                  searchPlaceholder="Gõ số tuần hoặc ngày..."
                />
              </div>
              <div className="w-full min-w-0">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Từ tuần</label>
                <SearchableSelect
                  options={weeks.map((w) => ({
                    value: w.id,
                    label: `Tuần ${w.displayCode ?? String(w.weekNumber).padStart(2, '0')} (${shortDayMonth(w.startDate)} → ${shortDayMonth(w.endDate)})${w.isHoliday ? ' [Nghỉ]' : ''}${w.isNoQuota ? ' [ĐM 0]' : ''}`,
                    sublabel: `HK${w.semester}`,
                  }))}
                  value={fromWeekId}
                  onChange={handleSelectFromWeek}
                  emptyOptionLabel="-- Từ tuần --"
                  searchPlaceholder="Gõ số tuần..."
                />
              </div>
              <div className="w-full min-w-0">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Đến tuần</label>
                <SearchableSelect
                  options={weeks.map((w) => ({
                    value: w.id,
                    label: `Tuần ${w.displayCode ?? String(w.weekNumber).padStart(2, '0')} (${shortDayMonth(w.startDate)} → ${shortDayMonth(w.endDate)})${w.isHoliday ? ' [Nghỉ]' : ''}${w.isNoQuota ? ' [ĐM 0]' : ''}`,
                    sublabel: `HK${w.semester}`,
                  }))}
                  value={toWeekId}
                  onChange={handleSelectToWeek}
                  emptyOptionLabel="-- Đến tuần --"
                  searchPlaceholder="Gõ số tuần..."
                />
              </div>
              <div className="w-full min-w-0">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Từ ngày</label>
                <DateInputVi
                  value={fromDate}
                  onChange={handleManualFromDate}
                  className="border border-slate-400 border-l-[3px] border-l-blue-600 rounded-lg bg-white h-10 w-full"
                />
              </div>
              <div className="w-full min-w-0">
                <label className="block text-xs font-semibold text-slate-600 mb-1">Đến ngày</label>
                <DateInputVi
                  value={toDate}
                  onChange={handleManualToDate}
                  className="border border-slate-400 border-l-[3px] border-l-blue-600 rounded-lg bg-white h-10 w-full"
                />
              </div>
            </div>

            {/* Hàng 2: Khối lọc Tổ/GV & Cụm nút Xuất */}
            <div className="pt-3 border-t border-slate-100 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 flex-1 min-w-0">
                <select
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className="ds-input w-full sm:w-64 lg:w-72 shrink-0 h-10 text-xs py-1.5"
                >
                  <option value="">Tất cả tổ chuyên môn ({stats?.rows.length ?? 0} GV)</option>
                  {groupOptions.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
                <div className="relative w-full sm:w-60 lg:flex-1 lg:min-w-[220px] lg:max-w-[280px]">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={teacherSearch}
                    onChange={(e) => setTeacherSearch(e.target.value)}
                    placeholder="Tìm nhanh tên giáo viên..."
                    style={{ paddingLeft: '1.85rem' }}
                    className="ds-input w-full h-10 text-xs py-1.5"
                  />
                </div>
                <span className="inline-flex items-center gap-1.5 h-10 px-3 rounded-lg bg-amber-50 border border-amber-300 text-amber-900 font-bold text-sm whitespace-nowrap w-fit">
                  <Calendar className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>{shortDayMonth(fromDate)}–{shortDayMonth(toDate)} ({weeksCount} tuần)</span>
                </span>
              </div>

              {selectedYearId && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={`/api/statements/years/${selectedYearId}/statistics/export?fromDate=${fromDate}&toDate=${toDate}${groupFilter ? `&groupName=${encodeURIComponent(groupFilter)}` : ''}`}
                    className="ds-btn-primary h-10 px-3 text-sm whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    <span>Excel kỳ này</span>
                  </a>
                  <a
                    href={`/api/statements/years/${selectedYearId}/export-annual-matrix`}
                    className="ds-btn-secondary h-10 px-3 text-sm whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    <Download className="w-4 h-4" />
                    <span>Ma trận 35 tuần</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="ds-btn-secondary h-10 px-3 text-sm whitespace-nowrap inline-flex items-center gap-1.5"
                  >
                    <Printer className="w-4 h-4" />
                    <span>In / PDF</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          {stats && daysWithoutTkb > 0 && (
            <div className="flex items-start gap-2.5 p-3.5 rounded border border-[#b45309] bg-[#fffbeb] text-[#78350f] text-xs sm:text-sm">
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
              <div>
                Trong khoảng <strong>{formatDateVi(fromDate)} – {formatDateVi(toDate)}</strong> có{' '}
                <strong>{daysWithoutTkb} ngày</strong> nằm trước ngày áp dụng TKB hiện tại
                {stats.totals.timetableEffectiveDate
                  ? ` (${formatDateVi(stats.totals.timetableEffectiveDate)} · ${stats.totals.timetableVersionName ?? 'TKB'})`
                  : ''}
                , nên cột <strong>Đứng lớp</strong> chỉ tính các ngày đã có TKB trong khi <strong>ĐM chuẩn</strong> tính đủ{' '}
                <strong>{weeksCount} tuần</strong>. Hãy chọn ngày bắt đầu từ ngày áp dụng TKB (hoặc cập nhật lại ngày hiệu lực TKB).
              </div>
            </div>
          )}

          {stats && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
                <div className="ds-card p-3.5 bg-blue-50 border-blue-200">
                  <div className="text-[11px] font-bold text-[#1e3a8a] leading-tight">TỔNG DẠY &amp; KIÊM NHIỆM</div>
                  <div className="text-2xl font-extrabold text-[#1e3a8a] mt-1">{filteredTotals.taught}</div>
                  <div className="text-[11px] text-[#334155] mt-0.5">
                    Định mức chuẩn: {filteredTotals.quota} ({filteredRows.length} GV)
                  </div>
                </div>
                <div className="ds-card p-3.5">
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">TIẾT DẠY</div>
                  <div className="text-2xl font-bold text-[#1e3a8a] mt-1">{filteredTotals.teaching}</div>
                  <div className="text-[11px] text-[#64748b] mt-0.5">Đứng lớp + Bù + Thay</div>
                </div>
                <div className="ds-card p-3.5">
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">KIÊM NHIỆM</div>
                  <div className="text-2xl font-bold text-purple-700 mt-1">{filteredTotals.duty}</div>
                </div>
                <div className="ds-card p-3.5">
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">GDĐP</div>
                  <div className="text-2xl font-bold text-teal-700 mt-1">{filteredTotals.gddp}</div>
                </div>
                <div className="ds-card p-3.5">
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">HĐTN-HN</div>
                  <div className="text-2xl font-bold text-indigo-700 mt-1">{filteredTotals.hdtn}</div>
                </div>
                <div className="ds-card p-3.5">
                  <div className="text-[11px] font-bold text-[#475569] leading-tight">CÂN ĐỐI</div>
                  <div
                    className={`text-2xl font-bold mt-1 ${
                      filteredTotals.netBalance > 0
                        ? 'text-emerald-600'
                        : filteredTotals.netBalance < 0
                          ? 'text-rose-600'
                          : 'text-[#334155]'
                    }`}
                  >
                    {filteredTotals.netBalance > 0 ? `+${filteredTotals.netBalance}` : filteredTotals.netBalance}
                  </div>
                  <div className="text-[11px] text-[#64748b] mt-0.5">
                    {filteredTotals.netBalance > 0
                      ? 'Dư so với định mức'
                      : filteredTotals.netBalance < 0
                        ? 'Thiếu so với định mức'
                        : 'Đủ định mức'}
                  </div>
                </div>
              </div>

              <div className="ds-card overflow-x-auto">
                <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-sm">
                    Bảng tổng hợp tiết dạy theo giáo viên ({filteredRows.length})
                  </span>
                  <span className="text-[11px] text-[#cbd5e1]">
                    Tổng thực hiện = Đứng lớp + Dạy bù + Dạy thay + GDĐP/HĐTN + Kiêm nhiệm · Thừa/Thiếu = Tổng thực hiện − ĐM chuẩn
                  </span>
                </div>
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#f1f5f9] border-b border-[#94a3b8] text-xs text-[#0f172a]">
                    <tr>
                      <th className="px-3 py-2.5">Giáo viên / Tổ</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">ĐM chuẩn</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap" title="Số tiết phân công TKB trừ số tiết nghỉ dạy / nghỉ lễ">
                        Đứng lớp
                      </th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Dạy bù</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">Dạy thay</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap">GDĐP/HĐTN</th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap" title="Cộng vào tổng số tiết thực hiện theo Cột 7 mẫu Đam San">
                        Kiêm nhiệm (+)
                      </th>
                      <th className="px-2.5 py-2.5 text-right whitespace-nowrap bg-[#eff6ff] text-[#1e3a8a]">
                        Tổng thực hiện
                      </th>
                      <th className="px-3 py-2.5 text-right whitespace-nowrap">Thừa / Thiếu</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#cbd5e1]">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="px-4 py-8 text-center text-sm text-[#475569]">
                          Không có giáo viên nào khớp bộ lọc đang chọn.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((r) => {
                        const specialTotal = Number((r.breakdown.gddpPeriods + r.breakdown.hdtnPeriods).toFixed(2));
                        return (
                          <tr key={r.teacher.id} className="hover:bg-[#f8fafc]">
                            <td className="px-3 py-2">
                              <div className="font-semibold text-[#0f172a]">{r.teacher.fullName}</div>
                              <div className="text-[11px] text-[#64748b]">{r.teacher.subjectGroupName ?? 'Chưa xếp tổ'}</div>
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono">
                              <div className="font-semibold text-[#0f172a]">{r.quotaPeriods}</div>
                              <div className="text-[10px] text-[#64748b] font-sans">
                                {(() => {
                                  const stds = Array.from(
                                    new Set(
                                      (r.weeklyRows ?? [])
                                        .filter((wr) => !wr.isHoliday && wr.standardPeriods > 0)
                                        .map((wr) => wr.standardPeriods),
                                    ),
                                  ).sort((a, b) => a - b);
                                  if (stds.length > 1) {
                                    return `${stds[0]}–${stds[stds.length - 1]}t · ${r.weeksCount} tuần`;
                                  }
                                  return `${stds[0] ?? r.standardPeriodsPerWeek}×${r.weeksCount}t`;
                                })()}
                              </div>
                            </td>
                            <td
                              className="px-2.5 py-2 text-right font-mono"
                              title={
                                r.breakdown.absenceDeducted > 0
                                  ? `Đã trừ ${r.breakdown.absenceDeducted} tiết nghỉ dạy / ngoại lệ`
                                  : undefined
                              }
                            >
                              <div>{r.breakdown.mainPeriods}</div>
                              {r.breakdown.absenceDeducted > 0 && (
                                <div className="text-[10px] text-[#9f1239] font-sans">
                                  (nghỉ -{r.breakdown.absenceDeducted})
                                </div>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono text-[#334155]">
                              {r.breakdown.makeupPeriods > 0 ? `+${r.breakdown.makeupPeriods}` : '—'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono text-[#334155]">
                              {r.breakdown.substitutionPeriods > 0 ? `+${r.breakdown.substitutionPeriods}` : '—'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono text-[#0f766e]">
                              {specialTotal > 0 ? `+${specialTotal}` : '—'}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono text-[#065f46]">
                              {r.breakdown.dutyPeriodsTotal > 0 ? (
                                <>
                                  <div className="font-semibold">+{r.breakdown.dutyPeriodsTotal}</div>
                                  <div className="text-[10px] text-[#64748b] font-sans">
                                    +{r.totalReducedPerWeek}/tuần
                                  </div>
                                </>
                              ) : (
                                <span className="text-[#94a3b8]">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono font-bold text-[#1e3a8a] bg-[#f8fafc]">
                              {r.taughtPeriods}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono font-bold ${
                                r.balancePeriods >= 0 ? 'text-[#065f46]' : 'text-[#9f1239]'
                              }`}
                            >
                              {r.balancePeriods > 0 ? `+${r.balancePeriods}` : r.balancePeriods}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  {filteredRows.length > 0 && (
                    <tfoot className="bg-[#f1f5f9] border-t-2 border-[#64748b] font-bold text-xs">
                      <tr>
                        <td className="px-3 py-2.5 uppercase text-[#0f172a]">Tổng cộng ({filteredRows.length} GV)</td>
                        <td className="px-2.5 py-2.5 text-right font-mono">{filteredTotals.quota}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono">{filteredTotals.main}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono">{filteredTotals.makeup}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono">{filteredTotals.sub}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#0f766e]">{filteredTotals.special}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#065f46]">+{filteredTotals.duty}</td>
                        <td className="px-2.5 py-2.5 text-right font-mono text-[#1e3a8a]">{filteredTotals.taught}</td>
                        <td
                          className={`px-3 py-2.5 text-right font-mono ${
                            filteredTotals.netBalance >= 0 ? 'text-[#065f46]' : 'text-[#9f1239]'
                          }`}
                        >
                          {filteredTotals.netBalance > 0 ? `+${filteredTotals.netBalance}` : filteredTotals.netBalance}
                        </td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {/* MODAL XEM CHI TIẾT BẢNG KÊ (BẢN CHỤP SNAPSHOT 8 CỘT) & PHÊ DUYỆT TRỰC TIẾP */}
      {viewingItem && (() => {
        const snap = viewingItem.snapshotData ?? null;
        const rows = snap?.weeklyRows ?? [];
        const canApproveThis =
          viewingItem.status === 'SUBMITTED' && canApprove && viewingItem.teacher.id !== user?.id;
        const roleCode = snap?.teacher?.role ?? viewingItem.teacher.role ?? 'TEACHER';
        return (
          <div
            className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-3 sm:p-5"
            onClick={() => setViewingItem(null)}
          >
            <div
              className="bg-white rounded-lg shadow-2xl border border-[#94a3b8] w-full max-w-5xl max-h-[90vh] flex flex-col overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header Modal */}
              <div className="bg-[#1e3a8a] text-white px-5 py-3.5 flex items-start justify-between gap-3 shrink-0">
                <div>
                  <h2 className="text-base font-bold">
                    Chi tiết bảng kê tiết dạy — {viewingItem.teacher.fullName}
                  </h2>
                  <p className="text-xs text-white/85 mt-0.5">
                    {ROLE_VI[roleCode] ?? roleCode}
                    {viewingItem.teacher.subjectGroup ? ` · ${viewingItem.teacher.subjectGroup.name}` : ''} · Kỳ:{' '}
                    <strong>{viewingItem.periodLabel}</strong> ({formatDateVi(viewingItem.fromDate)} →{' '}
                    {formatDateVi(viewingItem.toDate)})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingItem(null)}
                  className="p-1.5 rounded hover:bg-white/15 text-white"
                  title="Đóng"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Nội dung cuộn */}
              <div className="p-4 sm:p-5 overflow-y-auto space-y-4">
                {/* 4 thẻ KPI tóm tắt */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="p-3 rounded border border-[#cbd5e1] bg-[#f8fafc]">
                    <div className="text-[11px] font-semibold text-[#475569]">Định mức chuẩn / kỳ</div>
                    <div className="text-lg font-bold text-[#0f172a]">{viewingItem.quotaPeriods} tiết</div>
                    {snap?.standardPeriodsPerWeek !== undefined && (
                      <div className="text-[11px] text-[#64748b]">{snap.standardPeriodsPerWeek} tiết/tuần</div>
                    )}
                  </div>
                  <div className="p-3 rounded border border-[#cbd5e1] bg-[#f8fafc]">
                    <div className="text-[11px] font-semibold text-[#475569]">Tổng tiết thực hiện</div>
                    <div className="text-lg font-bold text-[#1e3a8a]">{viewingItem.taughtPeriods} tiết</div>
                    {snap?.breakdown && (
                      <div className="text-[11px] text-[#64748b]">
                        Chính khóa: {snap.breakdown.mainPeriods} · Bù: {snap.breakdown.makeupPeriods} · Thay: {snap.breakdown.substitutionPeriods}
                      </div>
                    )}
                  </div>
                  <div className="p-3 rounded border border-[#cbd5e1] bg-[#f8fafc]">
                    <div className="text-[11px] font-semibold text-[#475569]">Chênh lệch thừa / thiếu</div>
                    <div
                      className={`text-lg font-bold ${
                        viewingItem.balancePeriods >= 0 ? 'text-[#065f46]' : 'text-[#9f1239]'
                      }`}
                    >
                      {viewingItem.balancePeriods > 0 ? `+${viewingItem.balancePeriods}` : viewingItem.balancePeriods} tiết
                    </div>
                  </div>
                  <div className="p-3 rounded border border-[#cbd5e1] bg-[#f8fafc]">
                    <div className="text-[11px] font-semibold text-[#475569]">Kiêm nhiệm &amp; GDĐP/HĐTN</div>
                    <div className="text-lg font-bold text-[#0f766e]">
                      {snap?.breakdown
                        ? Number(
                            (
                              snap.breakdown.dutyPeriodsTotal +
                              snap.breakdown.gddpPeriods +
                              snap.breakdown.hdtnPeriods
                            ).toFixed(2),
                          )
                        : 0}{' '}
                      tiết
                    </div>
                    {snap?.dutyReductions && snap.dutyReductions.length > 0 && (
                      <div className="text-[11px] text-[#64748b] truncate" title={snap.dutyReductions.map((d) => `${d.dutyName} (${d.reducedPeriodsPerWeek}t/tuần)`).join(', ')}>
                        {snap.dutyReductions.map((d) => `${d.dutyName} (${d.reducedPeriodsPerWeek}t)`).join(', ')}
                      </div>
                    )}
                  </div>
                </div>

                {/* Bảng 8 cột chuẩn Đam San */}
                {rows.length > 0 ? (
                  <div className="border border-[#94a3b8] rounded overflow-x-auto">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-[#f1f5f9] text-[#0f172a] border-b border-[#94a3b8]">
                          <th className="p-2 border-r border-[#cbd5e1] text-left">Tuần &amp; Lớp giảng dạy (1)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">ĐM chuẩn (2)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">Phân công (3)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">Không dạy (4)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">Dạy bù (5)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">Dạy thay (6)</th>
                          <th className="p-2 border-r border-[#cbd5e1] text-center">Kiêm nhiệm / GDĐP (7)</th>
                          <th className="p-2 text-center font-bold">Tổng (8)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#cbd5e1]">
                        {rows.map((r, idx) => (
                          <tr key={idx} className={r.isHoliday ? 'bg-[#fef2f2]' : 'bg-white'}>
                            <td className="p-2 border-r border-[#cbd5e1]">
                              <div className="font-bold text-[#0f172a]">
                                {r.weekLabel} ({shortDayMonth(r.startDate)} – {shortDayMonth(r.endDate)})
                              </div>
                              <div className="text-[11px] text-[#475569]">
                                {r.classesTaught ? `Lớp: ${r.classesTaught}` : r.isHoliday ? 'Tuần nghỉ lễ/Tết' : 'Không có tiết phân công'}
                              </div>
                            </td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center font-medium">{r.standardPeriods}</td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center font-medium">{r.assignedPeriods}</td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center">
                              <div className={r.notTaughtPeriods > 0 ? 'font-bold text-[#9f1239]' : 'text-[#64748b]'}>
                                {r.notTaughtPeriods}
                              </div>
                              {r.notTaughtDetails.length > 0 && (
                                <div className="text-[10px] text-[#9f1239] text-left mt-0.5">
                                  {r.notTaughtDetails.join('; ')}
                                </div>
                              )}
                            </td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center">
                              <div className={r.makeupPeriods > 0 ? 'font-bold text-[#0f766e]' : 'text-[#64748b]'}>
                                {r.makeupPeriods}
                              </div>
                              {r.makeupDetails.length > 0 && (
                                <div className="text-[10px] text-[#0f766e] text-left mt-0.5">
                                  {r.makeupDetails.join('; ')}
                                </div>
                              )}
                            </td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center">
                              <div className={r.substitutionPeriods > 0 ? 'font-bold text-[#1e3a8a]' : 'text-[#64748b]'}>
                                {r.substitutionPeriods}
                              </div>
                              {r.substitutionDetails.length > 0 && (
                                <div className="text-[10px] text-[#1e3a8a] text-left mt-0.5">
                                  {r.substitutionDetails.join('; ')}
                                </div>
                              )}
                            </td>
                            <td className="p-2 border-r border-[#cbd5e1] text-center">
                              <div className="font-medium">
                                {Number((r.dutyPeriods + r.specialActivityPeriods).toFixed(2))}
                              </div>
                              {r.dutyDetails.length > 0 && (
                                <div className="text-[10px] text-[#475569] text-left mt-0.5">
                                  {r.dutyDetails.join('; ')}
                                </div>
                              )}
                            </td>
                            <td className="p-2 text-center font-bold text-[#1e3a8a]">{r.totalPeriods}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="bg-[#eff6ff] font-bold text-[#0f172a] border-t-2 border-[#1e3a8a]">
                          <td className="p-2 border-r border-[#cbd5e1]">TỔNG CỘNG CẢ KỲ</td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center">{viewingItem.quotaPeriods}</td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center">
                            {Number(rows.reduce((acc, r) => acc + r.assignedPeriods, 0).toFixed(2))}
                          </td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center text-[#9f1239]">
                            {Number(rows.reduce((acc, r) => acc + r.notTaughtPeriods, 0).toFixed(2))}
                          </td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center text-[#0f766e]">
                            {Number(rows.reduce((acc, r) => acc + r.makeupPeriods, 0).toFixed(2))}
                          </td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center text-[#1e3a8a]">
                            {Number(rows.reduce((acc, r) => acc + r.substitutionPeriods, 0).toFixed(2))}
                          </td>
                          <td className="p-2 border-r border-[#cbd5e1] text-center">
                            {Number(rows.reduce((acc, r) => acc + r.dutyPeriods + r.specialActivityPeriods, 0).toFixed(2))}
                          </td>
                          <td className="p-2 text-center text-[#1e3a8a]">{viewingItem.taughtPeriods}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ) : (
                  <div className="p-4 rounded border border-[#cbd5e1] bg-[#f8fafc] text-xs text-[#475569]">
                    Bảng kê này chưa có dữ liệu chi tiết từng tuần trong bản chụp.
                  </div>
                )}

                {viewingItem.reviewNote && (
                  <div className="p-3 rounded border border-[#cbd5e1] bg-[#f8fafc] text-xs text-[#334155]">
                    <strong>Ghi chú duyệt trước đó:</strong> {viewingItem.reviewNote}
                  </div>
                )}
              </div>

              {/* Chân Modal: Duyệt / Trả lại trực tiếp hoặc Đóng */}
              <div className="bg-[#f8fafc] border-t border-[#cbd5e1] px-5 py-3 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setViewingItem(null)}
                  className="ds-btn-secondary text-xs px-3 py-1.5 min-h-[38px]"
                >
                  Đóng
                </button>
                {canApproveThis && (
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={reviewNotes[viewingItem.id] ?? ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [viewingItem.id]: e.target.value }))
                      }
                      placeholder="Ghi chú duyệt / lý do trả lại..."
                      className="ds-input w-64 text-xs min-h-[38px]"
                    />
                    <button
                      type="button"
                      disabled={busyId === viewingItem.id}
                      onClick={() => void handleReview(viewingItem.id, 'APPROVED')}
                      className="ds-btn-primary text-xs px-3.5 py-1.5 min-h-[38px]"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Phê duyệt &amp; Khóa</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyId === viewingItem.id}
                      onClick={() => openRejectModal(viewingItem)}
                      className="ds-btn-danger text-xs px-3.5 py-1.5 min-h-[38px]"
                    >
                      <XCircle className="w-4 h-4" />
                      <span>Trả lại chỉnh sửa</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL XÁC NHẬN TRẢ LẠI BẢNG KÊ (BẮT BUỘC LÝ DO) */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4"
          onClick={() => {
            if (busyId !== rejectTarget.id) setRejectTarget(null);
          }}
        >
          <div
            className="bg-white rounded-lg shadow-xl max-w-md w-full overflow-hidden border border-[#cbd5e1]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-[#9f1239] text-white px-4 py-3 flex items-center justify-between">
              <div className="font-bold text-sm">Trả lại bảng kê chỉnh sửa</div>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-sm">
              <div className="p-2.5 rounded bg-[#f8fafc] border border-[#cbd5e1] text-xs space-y-0.5">
                <div className="font-bold text-[#0f172a]">{rejectTarget.teacher.fullName}</div>
                <div className="text-[#475569]">Kỳ bảng kê: {rejectTarget.periodLabel}</div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#0f172a] mb-1">
                  Lý do trả lại <span className="text-[#9f1239]">*</span>
                </label>
                <textarea
                  autoFocus
                  rows={3}
                  maxLength={400}
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="Nhập rõ nội dung cần giáo viên kiểm tra và chỉnh sửa..."
                  className="ds-input w-full text-sm resize-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-[#475569]">Chọn nhanh lý do thường gặp:</div>
                <div className="flex flex-wrap gap-1.5">
                  {QUICK_REJECT_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() =>
                        setRejectReason((prev) =>
                          prev.trim()
                            ? prev.includes(reason)
                              ? prev
                              : `${prev.trim()}; ${reason}`
                            : reason,
                        )
                      }
                      className="text-[11px] px-2 py-1 rounded border border-[#cbd5e1] bg-[#f8fafc] hover:bg-[#eff6ff] hover:border-[#1e3a8a] text-[#334155]"
                    >
                      + {reason}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e2e8f0]">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="ds-btn-secondary text-xs px-3 py-1.5 min-h-[36px]"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={!rejectReason.trim() || busyId === rejectTarget.id}
                  onClick={() => void handleReview(rejectTarget.id, 'REJECTED', rejectReason)}
                  className="ds-btn-danger text-xs px-3.5 py-1.5 min-h-[36px] disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <XCircle className="w-4 h-4" />
                  <span>{busyId === rejectTarget.id ? 'Đang xử lý...' : 'Xác nhận trả lại'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
