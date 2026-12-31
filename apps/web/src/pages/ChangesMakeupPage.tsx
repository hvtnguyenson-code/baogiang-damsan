import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DateInputVi } from '../components/DateInputVi';
import { SearchableSelect } from '../components/SearchableSelect';
import { Plus, Search, XCircle, CheckCircle2, AlertCircle, Users, CalendarOff, ArrowLeftRight, ShieldCheck , Download } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';

type ChangeType = 'ABSENCE' | 'SUBSTITUTION' | 'SUPERVISION' | 'MAKEUP';
type ExceptionScope = 'SCHOOL' | 'GRADE' | 'CLASSES';
type SessionMode = 'FULL_DAY' | 'MORNING' | 'AFTERNOON' | 'CUSTOM_PERIODS';
type CoordinationScope = 'SCHOOL' | 'GROUP' | 'PERSONAL';

interface DebtItem {
  teacherId: string;
  teacherName: string;
  classId: string;
  className: string;
  debtCount: number;
  makeupCount: number;
  remainingDebt: number;
}

interface ScheduleChangeItem {
  id: string;
  changeType: ChangeType | 'SCHOOL_EXCEPTION';
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  date: string;
  shift: 'MORNING' | 'AFTERNOON';
  periodNumber: number;
  consumesPpct: boolean;
  reason: string | null;
  class: { id: string; name: string; gradeLevel?: number } | null;
  originalTeacher: { id: string; fullName: string; subjectGroupId?: string | null; subjectGroup?: { name: string } | null } | null;
  substituteTeacher: { id: string; fullName: string; subjectGroupId?: string | null; subjectGroup?: { name: string } | null } | null;
}

interface ExceptionGroup {
  key: string;
  ids: string[];
  reason: string;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  fromDate: string;
  toDate: string;
  dayCount: number;
  scopeType: 'SCHOOL' | 'CLASSES';
  scopeLabel: string;
  classNames: string[];
  sessionLabel: string;
  slotCount: number;
  createdAt: string;
}

interface ClassOption {
  id: string;
  name: string;
  gradeLevel: number;
}

interface TeacherOption {
  id: string;
  fullName: string;
  subjectGroupId?: string | null;
  subjectGroup: { name: string } | null;
}

interface FreeTeacher extends TeacherOption {
  isBusy: boolean;
  sameGroup: boolean;
  crossGroup?: boolean;
}

const CHANGE_LABELS: Record<ChangeType, string> = {
  ABSENCE: 'Nghỉ dạy (không chạy PPCT · ghi nợ dạy bù)',
  SUBSTITUTION: 'Dạy thay cùng môn (tính tiết + chạy PPCT)',
  SUPERVISION: 'Quản lớp khác môn/khác tổ (không chạy PPCT · tạo nợ cho GV vắng)',
  MAKEUP: 'Dạy bù (trả nợ tiết + chạy PPCT)',
};

const QUICK_REASONS = [
  'Nghỉ lễ theo quy định',
  'Hội thao / Văn nghệ toàn trường',
  'Thi thử / Khảo sát chất lượng',
  'Họp chuyên môn / Hội nghị',
];

function formatDateVi(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

function countSchoolDays(fromIso: string, toIso: string): number {
  if (!fromIso || !toIso || fromIso > toIso) return 0;
  const start = new Date(fromIso);
  const end = new Date(toIso);
  const diff = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  if (diff <= 0 || diff > 60) return 0;
  let count = 0;
  for (let i = 0; i < diff; i += 1) {
    const cur = new Date(start.getTime() + i * 86_400_000);
    if (cur.getUTCDay() !== 0) count += 1;
  }
  return count;
}

export function ChangesMakeupPage({ mode = 'personal' }: { mode?: 'personal' | 'coordinator' }) {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const [searchParams] = useSearchParams();
  const initialTypeParam = searchParams.get('type')?.toUpperCase();
  const [activeTab, setActiveTab] = useState<'changes' | 'exceptions'>('changes');

  const [changes, setChanges] = useState<ScheduleChangeItem[]>([]);
  const [exceptionGroups, setExceptionGroups] = useState<ExceptionGroup[]>([]);
  const [debts, setDebts] = useState<DebtItem[]>([]);
  const [totalRemainingDebt, setTotalRemainingDebt] = useState(0);
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [myClassIds, setMyClassIds] = useState<string[]>([]);
  const [teachers, setTeachers] = useState<TeacherOption[]>([]);
  const [isManager, setIsManager] = useState(false);
  const [coordinationScope, setCoordinationScope] = useState<CoordinationScope>(
    mode === 'coordinator' ? 'GROUP' : 'PERSONAL',
  );
  const [canManageExceptions, setCanManageExceptions] = useState(false);
  const [userSubjectGroupName, setUserSubjectGroupName] = useState<string | null>(null);

  // State Tab 1: Dạy thay / Dạy bù / Nghỉ dạy
  const [changeType, setChangeType] = useState<ChangeType>(
    initialTypeParam === 'MAKEUP'
      ? 'MAKEUP'
      : initialTypeParam === 'ABSENCE'
        ? 'ABSENCE'
        : mode === 'coordinator'
          ? 'SUBSTITUTION'
          : 'MAKEUP',
  );
  const [makeupCheck, setMakeupCheck] = useState<{
    ok: boolean;
    slotLabel: string;
    teacherConflict: string | null;
    classConflict: string | null;
  } | null>(null);
  const [checkingMakeup, setCheckingMakeup] = useState(false);
  const [daySlots, setDaySlots] = useState<
    { shift: 'MORNING' | 'AFTERNOON'; periodNumber: number; classId: string; className: string; subjectName: string }[]
  >([]);
  const [loadingDaySlots, setLoadingDaySlots] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [shift, setShift] = useState<'MORNING' | 'AFTERNOON'>('MORNING');
  const [periodNumber, setPeriodNumber] = useState(1);
  const [classId, setClassId] = useState('');
  const [originalTeacherId, setOriginalTeacherId] = useState('');
  const [substituteTeacherId, setSubstituteTeacherId] = useState('');
  const [reason, setReason] = useState('');
  const [freeTeachers, setFreeTeachers] = useState<FreeTeacher[] | null>(null);
  const [noSameGroupFree, setNoSameGroupFree] = useState(false);
  const [checkingFree, setCheckingFree] = useState(false);
  const [changeSearch, setChangeSearch] = useState('');
  const [freeSearch, setFreeSearch] = useState('');
  const [exceptionSearch, setExceptionSearch] = useState('');

  // State Tab 2: Khai báo lịch nghỉ / Ngoại lệ đặc biệt
  const todayIso = new Date().toISOString().slice(0, 10);
  const [exScope, setExScope] = useState<ExceptionScope>('SCHOOL');
  const [exGrades, setExGrades] = useState<number[]>([10]);
  const [exClassIds, setExClassIds] = useState<string[]>([]);
  const [exFromDate, setExFromDate] = useState(todayIso);
  const [exToDate, setExToDate] = useState(todayIso);
  const [exSessionMode, setExSessionMode] = useState<SessionMode>('FULL_DAY');
  const [exCustomShift, setExCustomShift] = useState<'MORNING' | 'AFTERNOON'>('MORNING');
  const [exCustomPeriods, setExCustomPeriods] = useState<number[]>([1, 2]);
  const [exReason, setExReason] = useState('');

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const [res, debtRes] = await Promise.all([
        apiRequest<{
          changes: ScheduleChangeItem[];
          exceptionGroups?: ExceptionGroup[];
          classes: ClassOption[];
          myClassIds?: string[];
          teachers: TeacherOption[];
          isManager: boolean;
          coordinationScope?: CoordinationScope;
          canManageExceptions?: boolean;
          userSubjectGroupName?: string | null;
        }>(`/api/changes/years/${selectedYearId}`),
        apiRequest<{ debts: DebtItem[]; totalRemainingDebt: number }>(`/api/changes/years/${selectedYearId}/debts`),
      ]);
      setChanges(res.changes);
      setExceptionGroups(res.exceptionGroups ?? []);
      setDebts(debtRes.debts);
      setTotalRemainingDebt(debtRes.totalRemainingDebt);
      setClasses(res.classes);
      setMyClassIds(res.myClassIds ?? []);
      setTeachers(res.teachers);
      setIsManager(res.isManager);
      const nextScope = res.coordinationScope ?? (res.isManager ? 'SCHOOL' : 'PERSONAL');
      setCoordinationScope(nextScope);
      setCanManageExceptions(Boolean(res.canManageExceptions));
      setUserSubjectGroupName(res.userSubjectGroupName ?? null);
      if (nextScope === 'PERSONAL') {
        setChangeType((prev) => (prev === 'SUBSTITUTION' || prev === 'SUPERVISION' ? 'ABSENCE' : prev));
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được danh sách biến động lịch dạy.',
      });
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    setMakeupCheck(null);
  }, [date, shift, periodNumber, classId, originalTeacherId, changeType]);

  useEffect(() => {
    if (!selectedYearId || changeType === 'MAKEUP' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      setDaySlots([]);
      return;
    }
    let cancelled = false;
    setLoadingDaySlots(true);
    const params = new URLSearchParams({ date });
    if (isManager && originalTeacherId) {
      params.set('teacherId', originalTeacherId);
    }
    apiRequest<{
      slots: { shift: 'MORNING' | 'AFTERNOON'; periodNumber: number; classId: string; className: string; subjectName: string }[];
    }>(`/api/changes/years/${selectedYearId}/teacher-day-slots?${params.toString()}`)
      .then((res) => {
        if (!cancelled) setDaySlots(res.slots ?? []);
      })
      .catch(() => {
        if (!cancelled) setDaySlots([]);
      })
      .finally(() => {
        if (!cancelled) setLoadingDaySlots(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedYearId, date, originalTeacherId, changeType, isManager]);

  const handleCheckMakeupSlot = async () => {
    if (!selectedYearId) return;
    if (!classId) {
      setNotice({ type: 'error', text: 'Vui lòng chọn lớp học trước khi kiểm tra trống lịch dạy bù.' });
      return;
    }
    setCheckingMakeup(true);
    setNotice(null);
    try {
      const params = new URLSearchParams({
        date,
        shift,
        periodNumber: String(periodNumber),
        classId,
      });
      if (isManager && originalTeacherId) {
        params.set('teacherId', originalTeacherId);
      }
      const res = await apiRequest<{
        ok: boolean;
        slotLabel: string;
        teacherConflict: string | null;
        classConflict: string | null;
      }>(`/api/changes/years/${selectedYearId}/check-makeup-slot?${params.toString()}`);
      setMakeupCheck(res);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không kiểm tra được lịch trống dạy bù.',
      });
    } finally {
      setCheckingMakeup(false);
    }
  };

  const handleFindFreeTeachers = async () => {
    if (!selectedYearId) return;
    setCheckingFree(true);
    setNotice(null);
    try {
      const params = new URLSearchParams({
        date,
        shift,
        periodNumber: String(periodNumber),
      });
      if (originalTeacherId) {
        params.set('originalTeacherId', originalTeacherId);
      }
      const res = await apiRequest<{ freeTeachers: FreeTeacher[]; noSameGroupFree?: boolean }>(
        `/api/changes/years/${selectedYearId}/free-teachers?${params.toString()}`,
      );
      setFreeTeachers(res.freeTeachers);
      setNoSameGroupFree(Boolean(res.noSameGroupFree));
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không kiểm tra được danh sách giáo viên rảnh tiết.',
      });
    } finally {
      setCheckingFree(false);
    }
  };

  const handleSubmitChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    setSaving(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ isCrossGroupAssignment?: boolean }>(`/api/changes/years/${selectedYearId}`, {
        method: 'POST',
        body: JSON.stringify({
          changeType,
          date,
          shift,
          periodNumber,
          classId: classId || null,
          originalTeacherId: originalTeacherId || null,
          substituteTeacherId: substituteTeacherId || null,
          reason: reason.trim() || undefined,
        }),
      });
      setNotice({
        type: 'success',
        text: res.isCrossGroupAssignment
          ? 'Đã lưu lệnh điều phối khác tổ (PHT can thiệp), gửi thông báo cho GV nhận lớp và cập nhật tiến độ PPCT.'
          : 'Đã lưu biến động lịch dạy và tự động cập nhật tiến độ PPCT.',
      });
      setReason('');
      setFreeTeachers(null);
      setNoSameGroupFree(false);
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không lưu được biến động lịch dạy.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelChange = async (id: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/changes/${id}/cancel`, { method: 'POST' });
      setNotice({ type: 'success', text: 'Đã hủy bản ghi biến động.' });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không hủy được bản ghi.',
      });
    }
  };

  const toggleExGrade = (g: number) => {
    setExGrades((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g].sort((a, b) => a - b)));
  };

  const toggleExClass = (cid: string) => {
    setExClassIds((prev) => (prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid]));
  };

  const toggleExGradeClasses = (g: number) => {
    const ids = classes.filter((c) => c.gradeLevel === g).map((c) => c.id);
    if (ids.length === 0) return;
    setExClassIds((prev) => {
      const allIn = ids.every((id) => prev.includes(id));
      return allIn ? prev.filter((id) => !ids.includes(id)) : Array.from(new Set([...prev, ...ids]));
    });
  };

  const toggleExPeriod = (p: number) => {
    setExCustomPeriods((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : [...prev, p].sort((a, b) => a - b)));
  };

  const handleSubmitException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    if (exFromDate > exToDate) {
      setNotice({ type: 'error', text: 'Ngày kết thúc phải lớn hơn hoặc bằng ngày bắt đầu.' });
      return;
    }
    if (exScope === 'GRADE' && exGrades.length === 0) {
      setNotice({ type: 'error', text: 'Vui lòng chọn ít nhất 1 khối lớp.' });
      return;
    }
    if (exScope === 'CLASSES' && exClassIds.length === 0) {
      setNotice({ type: 'error', text: 'Vui lòng chọn ít nhất 1 lớp.' });
      return;
    }
    if (exSessionMode === 'CUSTOM_PERIODS' && exCustomPeriods.length === 0) {
      setNotice({ type: 'error', text: 'Vui lòng chọn ít nhất 1 tiết cụ thể.' });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ createdCount: number; dayCount: number; scopeSummary: string }>(
        `/api/changes/years/${selectedYearId}/exceptions`,
        {
          method: 'POST',
          body: JSON.stringify({
            scope: exScope,
            gradeLevels: exScope === 'GRADE' ? exGrades : undefined,
            classIds: exScope === 'CLASSES' ? exClassIds : undefined,
            fromDate: exFromDate,
            toDate: exToDate,
            sessionMode: exSessionMode,
            shift: exSessionMode === 'CUSTOM_PERIODS' ? exCustomShift : undefined,
            periods: exSessionMode === 'CUSTOM_PERIODS' ? exCustomPeriods : undefined,
            reason: exReason.trim(),
          }),
        },
      );
      setNotice({
        type: 'success',
        text: `Đã khai báo lịch nghỉ đặc biệt (${res.scopeSummary}, ${res.dayCount} ngày học, ${res.createdCount} khung tiết). TKB báo giảng và bảng kê đã tự động trừ tiết & giữ nguyên tiến độ PPCT.`,
      });
      setExReason('');
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không lưu được lịch nghỉ đặc biệt.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelExceptionGroup = async (group: ExceptionGroup) => {
    if (!selectedYearId) return;
    if (!window.confirm(`Hủy toàn bộ đợt nghỉ "${group.reason}" (${group.scopeLabel}, ${group.dayCount} ngày học)?`)) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ cancelledCount: number }>(
        `/api/changes/years/${selectedYearId}/exceptions/cancel-batch`,
        {
          method: 'POST',
          body: JSON.stringify({ ids: group.ids }),
        },
      );
      setNotice({ type: 'success', text: `Đã hủy đợt lịch nghỉ (${res.cancelledCount} khung tiết).` });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không hủy được đợt lịch nghỉ.',
      });
    }
  };

  const needsSubstitute = isManager && (changeType === 'SUBSTITUTION' || changeType === 'SUPERVISION');
  const activeExceptionCount = useMemo(
    () => exceptionGroups.filter((g) => g.status === 'CONFIRMED').length,
    [exceptionGroups],
  );
  const previewSchoolDays = useMemo(() => countSchoolDays(exFromDate, exToDate), [exFromDate, exToDate]);
  const classOptions = useMemo(() => {
    const mySet = new Set(myClassIds);
    const sorted = [...classes].sort((a, b) => {
      const aMine = mySet.has(a.id) ? 0 : 1;
      const bMine = mySet.has(b.id) ? 0 : 1;
      return aMine - bMine || a.gradeLevel - b.gradeLevel || a.name.localeCompare(b.name, 'vi');
    });
    return sorted.map((c) => ({
      value: c.id,
      label: `Lớp ${c.name}`,
      sublabel: mySet.has(c.id) ? `Lớp đang dạy · Khối ${c.gradeLevel}` : `Khối ${c.gradeLevel}`,
    }));
  }, [classes, myClassIds]);
  const teacherOptions = useMemo(
    () => teachers.map((t) => ({ value: t.id, label: t.fullName, sublabel: t.subjectGroup?.name ?? undefined })),
    [teachers],
  );
  const subTeacherOptions = useMemo(
    () =>
      teachers
        .filter((t) => t.id !== originalTeacherId)
        .map((t) => ({ value: t.id, label: t.fullName, sublabel: t.subjectGroup?.name ?? undefined })),
    [teachers, originalTeacherId],
  );
  const filteredChanges = useMemo(
    () =>
      changes.filter((ch) =>
        matchesVi(
          changeSearch,
          formatDateVi(ch.date),
          ch.class?.name,
          ch.originalTeacher?.fullName,
          ch.substituteTeacher?.fullName,
          ch.reason,
          ch.changeType === 'SCHOOL_EXCEPTION' ? 'Nghi hoc' : CHANGE_LABELS[ch.changeType],
        ),
      ),
    [changes, changeSearch],
  );
  const filteredFreeTeachers = useMemo(
    () =>
      freeTeachers
        ? freeTeachers.filter((ft) => matchesVi(freeSearch, ft.fullName, ft.subjectGroup?.name))
        : null,
    [freeTeachers, freeSearch],
  );
  const filteredExceptionGroups = useMemo(
    () =>
      exceptionGroups.filter((g) =>
        matchesVi(exceptionSearch, g.reason, g.scopeLabel, g.classNames.join(' '), formatDateVi(g.fromDate), formatDateVi(g.toDate)),
      ),
    [exceptionGroups, exceptionSearch],
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">
            {isManager ? 'Điều phối phân công dạy thay & lịch nghỉ đặc biệt' : 'Dạy bù / Nghỉ dạy cá nhân & Lịch nghỉ trường'}
          </h1>
          <p className="text-sm text-[#334155]">
            Quản lý biến động tiết dạy, công nợ dạy bù và lịch nghỉ đặc biệt · Năm học:{' '}
            <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
          </p>
        </div>
        {selectedYearId && (
          <a
            href={`/api/changes/years/${selectedYearId}/export-excel`}
            className="ds-btn-secondary"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Excel biến động &amp; công nợ</span>
          </a>
        )}
      </div>

      {/* Thẻ hiển thị rõ phạm vi thẩm quyền điều phối */}
      <div
        className={`flex items-start gap-2.5 px-3.5 py-2.5 rounded border text-xs font-medium ${
          coordinationScope === 'SCHOOL'
            ? 'bg-[#eff6ff] border-[#1e3a8a] text-[#1e3a8a]'
            : coordinationScope === 'GROUP'
              ? 'bg-[#f0fdfa] border-[#0f766e] text-[#0f766e]'
              : 'bg-[#f8fafc] border-[#94a3b8] text-[#334155]'
        }`}
      >
        <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
        <div>
          {coordinationScope === 'SCHOOL' && (
            <span>
              <strong>Phạm vi điều phối Toàn trường (PHT / BGH):</strong> Bạn có quyền phân công dạy thay cùng tổ hoặc{' '}
              <strong>can thiệp phân công giáo viên khác tổ</strong> (dạy thay / quản lớp) khi tổ chuyên môn không còn giáo viên rảnh.
            </span>
          )}
          {coordinationScope === 'GROUP' && (
            <span>
              <strong>
                Phạm vi điều phối Nội bộ tổ{userSubjectGroupName ? ` (${userSubjectGroupName})` : ''} (Tổ trưởng):
              </strong>{' '}
              Chỉ phân công giáo viên thuộc tổ mình. Nếu toàn tổ đều bận tiết, báo <strong>Phó Hiệu trưởng chuyên môn</strong> để điều phối GV khác tổ.
            </span>
          )}
          {coordinationScope === 'PERSONAL' && (
            <span>
              <strong>Chế độ cá nhân:</strong> Khai báo nghỉ dạy và xếp lịch dạy bù trả nợ tiết của bản thân. Phân công dạy thay/quản lớp do Tổ trưởng hoặc PHT thực hiện.
            </span>
          )}
        </div>
      </div>

      {/* Thanh chuyển tab nghiệp vụ */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setActiveTab('changes')}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 ${
            activeTab === 'changes'
              ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
              : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f8fafc]'
          }`}
        >
          <ArrowLeftRight className="w-4 h-4" />
          <span>{isManager ? 'Điều phối Dạy thay / Dạy bù / Nghỉ dạy' : 'Dạy bù / Nghỉ dạy cá nhân'} ({changes.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('exceptions')}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 ${
            activeTab === 'exceptions'
              ? 'bg-[#9f1239] text-white border-[#9f1239]'
              : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#fff1f2]'
          }`}
        >
          <CalendarOff className="w-4 h-4" />
          <span>Nghỉ học / Lịch đặc biệt ({activeExceptionCount} đợt đang áp dụng)</span>
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className={[
            'flex items-start gap-2.5 p-3.5 rounded border text-sm font-medium',
            notice.type === 'success'
              ? 'bg-[#ecfdf5] border-[#065f46] text-[#065f46]'
              : 'bg-[#fff1f2] border-[#9f1239] text-[#9f1239]',
          ].join(' ')}
        >
          {notice.type === 'success' ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <AlertCircle className="w-5 h-5 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* TAB 1: DẠY THAY / DẠY BÙ / NGHỈ DẠY */}
      {activeTab === 'changes' && (
        <>
          {debts.length > 0 && (
            <div className="ds-card overflow-hidden">
              <div className="bg-[#9f1239] text-white px-4 py-2.5 font-bold text-sm flex items-center justify-between">
                <span>Sổ công nợ tiết cần dạy bù (Treo nợ không khóa PPCT)</span>
                <span className="text-xs bg-white/20 px-2 py-0.5 rounded">
                  Còn nợ: {totalRemainingDebt} tiết
                </span>
              </div>
              <div className="p-3 flex flex-wrap gap-2">
                {debts.map((d) => (
                  <div
                    key={`${d.teacherId}-${d.classId}`}
                    className={`flex items-center gap-3 px-3 py-2 rounded border text-xs ${
                      d.remainingDebt > 0
                        ? 'bg-[#fff1f2] border-[#fda4af] text-[#881337]'
                        : 'bg-[#ecfdf5] border-[#6ee7b7] text-[#065f46]'
                    }`}
                  >
                    <div>
                      <div className="font-bold">
                        {d.teacherName} · Lớp {d.className}
                      </div>
                      <div>
                        Phát sinh: {d.debtCount} · Đã bù: {d.makeupCount} ·{' '}
                        <strong>{d.remainingDebt > 0 ? `Còn nợ ${d.remainingDebt} tiết` : 'Đã bù đủ'}</strong>
                      </div>
                    </div>
                    {d.remainingDebt > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setChangeType('MAKEUP');
                          setClassId(d.classId);
                          setOriginalTeacherId(d.teacherId);
                          setReason(`Dạy bù tiết nợ lớp ${d.className}`);
                        }}
                        className="px-2.5 py-1 rounded bg-[#1e3a8a] text-white font-semibold hover:bg-[#1e40af]"
                      >
                        Xếp lịch bù
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-4">
              <form onSubmit={handleSubmitChange} className="ds-card overflow-hidden">
                <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
                  {isManager ? 'Lập lệnh phân công dạy thay / khai báo biến động' : 'Khai báo nghỉ dạy / xếp lịch dạy bù'}
                </div>
                <div className="p-4 space-y-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">Chọn nghiệp vụ khai báo</label>
                    <div className={`grid gap-2 ${isManager ? 'grid-cols-2' : 'grid-cols-2'}`}>
                      <button
                        type="button"
                        onClick={() => setChangeType('MAKEUP')}
                        className={`min-h-[42px] px-3 py-2 rounded border text-xs font-bold text-left transition-colors ${
                          changeType === 'MAKEUP'
                            ? 'bg-[#0f766e] text-white border-[#0f766e]'
                            : 'bg-white text-[#0f172a] border-[#94a3b8] hover:bg-[#f0fdfa]'
                        }`}
                      >
                        <div>Khai báo Dạy bù</div>
                        <div className={`text-[11px] font-normal ${changeType === 'MAKEUP' ? 'text-white/85' : 'text-[#475569]'}`}>
                          Trả nợ tiết + chạy PPCT
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => setChangeType('ABSENCE')}
                        className={`min-h-[42px] px-3 py-2 rounded border text-xs font-bold text-left transition-colors ${
                          changeType === 'ABSENCE'
                            ? 'bg-[#9f1239] text-white border-[#9f1239]'
                            : 'bg-white text-[#0f172a] border-[#94a3b8] hover:bg-[#fff1f2]'
                        }`}
                      >
                        <div>Khai báo Nghỉ dạy</div>
                        <div className={`text-[11px] font-normal ${changeType === 'ABSENCE' ? 'text-white/85' : 'text-[#475569]'}`}>
                          Ghi nợ dạy bù · giữ PPCT
                        </div>
                      </button>
                      {isManager && (
                        <>
                          <button
                            type="button"
                            onClick={() => setChangeType('SUBSTITUTION')}
                            className={`min-h-[42px] px-3 py-2 rounded border text-xs font-bold text-left transition-colors ${
                              changeType === 'SUBSTITUTION'
                                ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                                : 'bg-white text-[#0f172a] border-[#94a3b8] hover:bg-[#eff6ff]'
                            }`}
                          >
                            <div>Phân công Dạy thay</div>
                            <div className={`text-[11px] font-normal ${changeType === 'SUBSTITUTION' ? 'text-white/85' : 'text-[#475569]'}`}>
                              Cùng môn · chạy PPCT
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setChangeType('SUPERVISION')}
                            className={`min-h-[42px] px-3 py-2 rounded border text-xs font-bold text-left transition-colors ${
                              changeType === 'SUPERVISION'
                                ? 'bg-[#b45309] text-white border-[#b45309]'
                                : 'bg-white text-[#0f172a] border-[#94a3b8] hover:bg-[#fffbeb]'
                            }`}
                          >
                            <div>Phân công Quản lớp</div>
                            <div className={`text-[11px] font-normal ${changeType === 'SUPERVISION' ? 'text-white/85' : 'text-[#475569]'}`}>
                              Khác môn · không chạy PPCT
                            </div>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Ngày</label>
                      <DateInputVi value={date} onChange={setDate} required />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Buổi</label>
                      <select value={shift} onChange={(e) => setShift(e.target.value as 'MORNING' | 'AFTERNOON')} className="ds-input">
                        <option value="MORNING">Sáng</option>
                        <option value="AFTERNOON">Chiều</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Tiết</label>
                      <select value={periodNumber} onChange={(e) => setPeriodNumber(Number(e.target.value))} className="ds-input">
                        {[1, 2, 3, 4, 5].map((p) => (
                          <option key={p} value={p}>Tiết {p}</option>
                        ))}
                        {shift === 'AFTERNOON' && (
                          <>
                            <option value={6}>Tối Tiết 1 (19:00)</option>
                            <option value={7}>Tối Tiết 2 (19:50)</option>
                            <option value={8}>Tối Tiết 3 (20:45)</option>
                          </>
                        )}
                      </select>
                    </div>
                  </div>

                  {changeType !== 'MAKEUP' && (
                    <div className="rounded border border-[#cbd5e1] bg-[#f8fafc] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#1e3a8a]">
                          Chọn nhanh đúng tiết trên TKB{' '}
                          {(() => {
                            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return '';
                            const wd = new Date(date).getUTCDay();
                            return wd === 0 ? 'Chủ nhật' : `Thứ ${wd + 1}`;
                          })()}{' '}
                          ({formatDateVi(date)})
                        </span>
                        {loadingDaySlots && <span className="text-[11px] text-[#64748b]">Đang tải TKB...</span>}
                      </div>
                      {daySlots.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {daySlots.map((s) => {
                            const active = shift === s.shift && periodNumber === s.periodNumber && classId === s.classId;
                            return (
                              <button
                                key={`${s.shift}-${s.periodNumber}-${s.classId}`}
                                type="button"
                                onClick={() => {
                                  setShift(s.shift);
                                  setPeriodNumber(s.periodNumber);
                                  setClassId(s.classId);
                                }}
                                className={`px-2.5 py-1 rounded text-xs font-semibold border transition-colors ${
                                  active
                                    ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                                    : 'bg-white text-[#0f172a] border-[#94a3b8] hover:bg-[#eff6ff]'
                                }`}
                              >
                                {s.shift === 'MORNING' ? 'Sáng' : 'Chiều'} T{s.periodNumber} · {s.className} ({s.subjectName})
                              </button>
                            );
                          })}
                        </div>
                      ) : !loadingDaySlots ? (
                        <div className="text-[11px] text-[#64748b]">
                          Không có tiết TKB chính khóa trong ngày này (vẫn có thể tự chọn buổi/tiết/lớp bên dưới).
                        </div>
                      ) : null}
                    </div>
                  )}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-xs font-semibold">Lớp học *</label>
                      {changeType === 'MAKEUP' && (
                        <button
                          type="button"
                          onClick={() => void handleCheckMakeupSlot()}
                          disabled={checkingMakeup}
                          className="text-xs font-bold text-[#0f766e] hover:underline inline-flex items-center gap-1"
                        >
                          <Search className="w-3.5 h-3.5" />
                          <span>{checkingMakeup ? 'Đang kiểm tra...' : 'Kiểm tra trống lịch GV & Lớp'}</span>
                        </button>
                      )}
                    </div>
                    <SearchableSelect
                      options={classOptions}
                      value={classId}
                      onChange={setClassId}
                      placeholder="-- Chọn lớp --"
                      searchPlaceholder="Gõ tên lớp..."
                      required
                    />
                    {changeType === 'MAKEUP' && makeupCheck && (
                      <div
                        className={`p-2.5 rounded border text-xs font-medium ${
                          makeupCheck.ok
                            ? 'bg-[#ecfdf5] border-[#065f46] text-[#065f46]'
                            : 'bg-[#fff1f2] border-[#9f1239] text-[#9f1239]'
                        }`}
                      >
                        {makeupCheck.ok ? (
                          <span>
                            Trống lịch cả Giáo viên và Lớp vào {formatDateVi(date)} ({makeupCheck.slotLabel}) — có thể xếp dạy bù.
                          </span>
                        ) : (
                          <div className="space-y-1">
                            {makeupCheck.teacherConflict && <div>• {makeupCheck.teacherConflict}</div>}
                            {makeupCheck.classConflict && <div>• {makeupCheck.classConflict}</div>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {isManager && (
                    <div>
                      <label className="block text-xs font-semibold mb-1">
                        Giáo viên vắng / có tiết gốc {coordinationScope === 'GROUP' ? '(trong tổ)' : '(toàn trường)'}
                      </label>
                      <SearchableSelect
                        options={teacherOptions}
                        value={originalTeacherId}
                        emptyOptionLabel="-- Mặc định người đang đăng nhập --"
                        searchPlaceholder="Gõ tên giáo viên hoặc tổ..."
                        onChange={(val) => {
                          setOriginalTeacherId(val);
                          setFreeTeachers(null);
                        }}
                      />
                    </div>
                  )}

                  {needsSubstitute && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-semibold">
                          Giáo viên dạy thay / quản lớp * {coordinationScope === 'GROUP' ? '(cùng tổ)' : '(toàn trường)'}
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleFindFreeTeachers()}
                          disabled={checkingFree}
                          className="text-xs font-bold text-[#0f766e] hover:underline inline-flex items-center gap-1"
                        >
                          <Search className="w-3.5 h-3.5" />
                          <span>{checkingFree ? 'Đang tìm...' : 'Tìm GV rảnh tiết này'}</span>
                        </button>
                      </div>
                      <SearchableSelect
                        options={subTeacherOptions}
                        value={substituteTeacherId}
                        onChange={setSubstituteTeacherId}
                        placeholder="-- Chọn giáo viên dạy thay / quản lớp --"
                        searchPlaceholder="Gõ tên giáo viên hoặc tổ..."
                        required
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold mb-1">Lý do / Ghi chú</label>
                    <input
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="VD: Đi công tác, nghỉ ốm, việc đột xuất, trả nợ tiết tuần 4..."
                      className="ds-input"
                    />
                  </div>

                  <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                    <Plus className="w-4 h-4" />
                    <span>
                      {saving
                        ? 'Đang kiểm tra & lưu...'
                        : changeType === 'MAKEUP'
                          ? 'Lưu lịch dạy bù'
                          : changeType === 'ABSENCE'
                            ? 'Lưu khai báo nghỉ dạy'
                            : changeType === 'SUBSTITUTION'
                              ? 'Lưu lệnh dạy thay'
                              : 'Lưu lệnh quản lớp'}
                    </span>
                  </button>
                </div>
              </form>

              {freeTeachers && (
                <div className="ds-card overflow-hidden">
                  <div className="bg-[#0f766e] text-white px-4 py-2.5 font-bold text-sm flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 shrink-0" />
                      <span>
                        Gợi ý GV rảnh {formatDateVi(date)} ({shift === 'MORNING' ? 'Sáng' : 'Chiều'} · T{periodNumber})
                      </span>
                    </div>
                  </div>
                  <div className="p-2 border-b border-[#cbd5e1] bg-[#f8fafc]">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={freeSearch}
                        onChange={(e) => setFreeSearch(e.target.value)}
                        placeholder="Tìm nhanh tên GV hoặc tổ..."
                        className="w-full text-xs text-[#0f172a] bg-white border border-[#94a3b8] rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                      />
                    </div>
                  </div>

                  {noSameGroupFree && (
                    <div
                      className={`px-3.5 py-2.5 text-xs font-medium border-b ${
                        coordinationScope === 'GROUP'
                          ? 'bg-[#fffbeb] border-[#f59e0b] text-[#92400e]'
                          : 'bg-[#eff6ff] border-[#93c5fd] text-[#1e3a8a]'
                      }`}
                    >
                      {coordinationScope === 'GROUP'
                        ? 'Tất cả giáo viên trong tổ đều đang có tiết vào khung giờ này. Vui lòng báo Phó Hiệu trưởng chuyên môn để điều phối giáo viên khác tổ dạy thay hoặc quản lớp.'
                        : 'Không còn giáo viên cùng tổ rảnh vào khung giờ này. Bạn có thể chọn giáo viên khác tổ bên dưới (khuyên chọn Quản lớp nếu khác chuyên môn).'}
                    </div>
                  )}

                  <div className="divide-y divide-[#cbd5e1] h-64 overflow-y-scroll">
                    {(filteredFreeTeachers ?? []).length === 0 ? (
                      <div className="p-4 text-center text-xs text-[#64748b]">
                        Không có giáo viên khả dụng trong phạm vi quản lý.
                      </div>
                    ) : (
                      (filteredFreeTeachers ?? []).map((ft) => (
                        <button
                          key={ft.id}
                          type="button"
                          disabled={ft.isBusy}
                          onClick={() => setSubstituteTeacherId(ft.id)}
                          className={[
                            'w-full px-4 py-2.5 flex items-center justify-between text-left text-sm',
                            ft.isBusy ? 'bg-[#f8fafc] text-[#94a3b8] cursor-not-allowed' : 'hover:bg-[#f0fdfa]',
                            substituteTeacherId === ft.id ? 'bg-[#ecfdf5]' : '',
                          ].join(' ')}
                        >
                          <div>
                            <div className="font-semibold">{ft.fullName}</div>
                            {ft.subjectGroup && <div className="text-xs text-[#475569]">{ft.subjectGroup.name}</div>}
                          </div>
                          <span
                            className={[
                              'text-xs font-bold px-2 py-0.5 rounded whitespace-nowrap',
                              ft.isBusy
                                ? 'bg-[#fee2e2] text-[#9f1239]'
                                : ft.sameGroup
                                  ? 'bg-[#0f766e] text-white'
                                  : ft.crossGroup
                                    ? 'bg-[#fef3c7] text-[#92400e] border border-[#f59e0b]'
                                    : 'bg-[#dcfce7] text-[#065f46]',
                            ].join(' ')}
                          >
                            {ft.isBusy
                              ? 'Đang có tiết'
                              : ft.sameGroup
                                ? 'Rảnh · Cùng tổ'
                                : ft.crossGroup
                                  ? 'Rảnh · Khác tổ (PHT)'
                                  : 'Rảnh tiết'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-7 ds-card overflow-x-auto">
              <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">
                  Danh sách biến động đã ghi nhận ({filteredChanges.length}
                  {changeSearch.trim() ? ` / ${changes.length}` : ''})
                </span>
                <div className="relative w-60">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={changeSearch}
                    onChange={(e) => setChangeSearch(e.target.value)}
                    placeholder="Tìm GV, lớp, lý do, ngày..."
                    className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                  />
                </div>
              </div>
              <table className="w-full text-sm text-left">
                <thead className="bg-[#f1f5f9] border-b border-[#94a3b8]">
                  <tr>
                    <th className="px-3 py-2">Ngày · Tiết</th>
                    <th className="px-3 py-2">Loại</th>
                    <th className="px-3 py-2">Lớp &amp; Giáo viên</th>
                    <th className="px-3 py-2">Trạng thái</th>
                    <th className="px-3 py-2 w-12"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#cbd5e1]">
                  {filteredChanges.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-[#475569]">
                        Không có biến động phù hợp với điều kiện tìm kiếm.
                      </td>
                    </tr>
                  ) : (
                    filteredChanges.map((ch) => {
                      const isCrossGroup = Boolean(
                        ch.originalTeacher?.subjectGroupId &&
                          ch.substituteTeacher?.subjectGroupId &&
                          ch.originalTeacher.subjectGroupId !== ch.substituteTeacher.subjectGroupId,
                      );
                      return (
                        <tr key={ch.id} className={ch.status === 'CANCELLED' ? 'opacity-55 bg-[#f8fafc]' : 'hover:bg-[#f8fafc]'}>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="font-bold">{formatDateVi(ch.date)}</div>
                            <div className="text-xs text-[#475569]">
                              {ch.shift === 'AFTERNOON' && ch.periodNumber >= 6
                                ? `Tối (19h–22h) · Tiết ${ch.periodNumber - 5}`
                                : `${ch.shift === 'MORNING' ? 'Sáng' : 'Chiều'} · Tiết ${ch.periodNumber}`}
                            </div>
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#0f172a]">
                              {ch.changeType === 'SCHOOL_EXCEPTION'
                                ? 'Nghỉ học / Ngoại lệ'
                                : CHANGE_LABELS[ch.changeType].split(' (')[0]}
                            </div>
                            <div className="text-xs text-[#475569]">
                              {ch.consumesPpct ? 'Có chạy PPCT' : 'Không chạy PPCT'}
                            </div>
                            {isCrossGroup && (
                              <span className="inline-block mt-1 text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#fef3c7] text-[#92400e] border border-[#f59e0b]">
                                Điều phối khác tổ
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2.5">
                            <div className="font-semibold text-[#1e3a8a]">
                              {ch.class ? `Lớp ${ch.class.name}` : 'Toàn trường'}
                            </div>
                            <div className="text-xs text-[#334155]">
                              {ch.originalTeacher ? `Gốc: ${ch.originalTeacher.fullName}` : ''}
                              {ch.substituteTeacher ? ` → Thay: ${ch.substituteTeacher.fullName}` : ''}
                            </div>
                            {ch.reason && <div className="text-xs text-[#64748b] italic">{ch.reason}</div>}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={[
                                'text-xs font-bold px-2 py-0.5 rounded',
                                ch.status === 'CONFIRMED'
                                  ? 'bg-[#dcfce7] text-[#065f46]'
                                  : 'bg-[#e2e8f0] text-[#475569]',
                              ].join(' ')}
                            >
                              {ch.status === 'CONFIRMED' ? 'Đang hiệu lực' : 'Đã hủy'}
                            </span>
                          </td>
                          <td className="px-3 py-2.5">
                            {ch.status === 'CONFIRMED' && (
                              <button
                                type="button"
                                title="Hủy biến động này"
                                onClick={() => void handleCancelChange(ch.id)}
                                className="text-[#9f1239] p-1 hover:bg-[#fff1f2] rounded"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* TAB 2: KHAI BÁO LỊCH NGHỈ HỌC / NGOẠI LỆ ĐẶC BIỆT */}
      {activeTab === 'exceptions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canManageExceptions && (
            <form onSubmit={handleSubmitException} className="lg:col-span-5 ds-card overflow-hidden h-fit">
              <div className="bg-[#9f1239] text-white px-4 py-3 font-bold text-sm flex items-center gap-2">
                <CalendarOff className="w-4 h-4" />
                <span>Khai báo Nghỉ học / Lịch đặc biệt</span>
              </div>
              <div className="p-4 space-y-3.5">
                {/* Phạm vi */}
                <div>
                  <label className="block text-xs font-semibold mb-1.5">1. Phạm vi áp dụng</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        ['SCHOOL', 'Toàn trường'],
                        ['GRADE', 'Theo khối'],
                        ['CLASSES', 'Chọn lớp'],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setExScope(val)}
                        className={`py-2 px-2 rounded text-xs font-bold border transition-colors ${
                          exScope === val
                            ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                            : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f8fafc]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {exScope === 'GRADE' && (
                  <div className="p-3 rounded bg-[#f8fafc] border border-[#cbd5e1] space-y-2">
                    <div className="text-xs font-semibold text-[#334155]">Chọn khối được nghỉ / áp dụng:</div>
                    <div className="grid grid-cols-3 gap-2">
                      {[10, 11, 12].map((g) => {
                        const cnt = classes.filter((c) => c.gradeLevel === g).length;
                        const active = exGrades.includes(g);
                        return (
                          <button
                            key={g}
                            type="button"
                            onClick={() => toggleExGrade(g)}
                            className={`py-2 px-2 rounded border text-xs font-bold ${
                              active
                                ? 'bg-[#2563eb] text-white border-[#1d4ed8]'
                                : 'bg-white text-[#1e293b] border-[#cbd5e1] hover:bg-[#eff6ff]'
                            }`}
                          >
                            Khối {g} ({cnt} lớp)
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {exScope === 'CLASSES' && (
                  <div className="p-3 rounded bg-[#f8fafc] border border-[#cbd5e1] space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-[#334155]">
                        Chọn lớp ({exClassIds.length}/{classes.length}):
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {[10, 11, 12].map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => toggleExGradeClasses(g)}
                            className="text-[11px] font-semibold px-2 py-0.5 rounded border bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#eff6ff]"
                          >
                            Khối {g}
                          </button>
                        ))}
                        {exClassIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExClassIds([])}
                            className="text-[11px] font-semibold text-[#9f1239] hover:underline px-1"
                          >
                            Bỏ chọn
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                      {classes.map((c) => {
                        const active = exClassIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleExClass(c.id)}
                            className={`text-xs font-semibold py-1.5 rounded border ${
                              active
                                ? 'bg-[#2563eb] text-white border-[#1d4ed8]'
                                : 'bg-white text-[#1e293b] border-[#cbd5e1] hover:bg-[#eff6ff]'
                            }`}
                          >
                            {c.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Khoảng ngày */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-semibold">2. Ngày hoặc dải ngày liên tục</label>
                    {exFromDate !== exToDate && (
                      <button
                        type="button"
                        onClick={() => setExToDate(exFromDate)}
                        className="text-[11px] font-semibold text-[#1e3a8a] hover:underline"
                      >
                        Đặt về 1 ngày
                      </button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <span className="block text-[11px] text-[#475569] mb-0.5">Từ ngày</span>
                      <DateInputVi
                        value={exFromDate}
                        onChange={(val) => {
                          setExFromDate(val);
                          if (val > exToDate) setExToDate(val);
                        }}
                        required
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] text-[#475569] mb-0.5">Đến ngày</span>
                      <DateInputVi value={exToDate} onChange={setExToDate} required />
                    </div>
                  </div>
                  <div className="text-[11px] text-[#475569]">
                    {exFromDate > exToDate ? (
                      <span className="text-[#9f1239] font-semibold">Ngày kết thúc phải ≥ ngày bắt đầu.</span>
                    ) : (
                      <span>
                        Áp dụng cho <strong>{previewSchoolDays} ngày học</strong> (tự động bỏ qua Chủ nhật).
                      </span>
                    )}
                  </div>
                </div>

                {/* Buổi / khung tiết */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold">3. Buổi / khung tiết nghỉ</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        ['FULL_DAY', 'Cả ngày (Sáng + Chiều)'],
                        ['MORNING', 'Chỉ buổi Sáng (T1–5)'],
                        ['AFTERNOON', 'Chỉ buổi Chiều (T1–5)'],
                        ['CUSTOM_PERIODS', 'Chọn tiết cụ thể'],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setExSessionMode(val)}
                        className={`py-2 px-2 rounded text-xs font-semibold border text-left ${
                          exSessionMode === val
                            ? 'bg-[#0f766e] text-white border-[#0f766e]'
                            : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f0fdfa]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {exSessionMode === 'CUSTOM_PERIODS' && (
                    <div className="p-2.5 rounded bg-[#f8fafc] border border-[#cbd5e1] space-y-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold">Buổi:</span>
                        {(['MORNING', 'AFTERNOON'] as const).map((sh) => (
                          <button
                            key={sh}
                            type="button"
                            onClick={() => setExCustomShift(sh)}
                            className={`text-xs font-semibold px-2.5 py-1 rounded border ${
                              exCustomShift === sh
                                ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                                : 'bg-white text-[#334155] border-[#94a3b8]'
                            }`}
                          >
                            {sh === 'MORNING' ? 'Buổi Sáng' : 'Buổi Chiều'}
                          </button>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[1, 2, 3, 4, 5].map((p) => {
                          const active = exCustomPeriods.includes(p);
                          return (
                            <button
                              key={p}
                              type="button"
                              onClick={() => toggleExPeriod(p)}
                              className={`text-xs font-bold px-3 py-1 rounded border ${
                                active
                                  ? 'bg-[#2563eb] text-white border-[#1d4ed8]'
                                  : 'bg-white text-[#1e293b] border-[#cbd5e1]'
                              }`}
                            >
                              Tiết {p}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>

                {/* Lý do */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold">4. Lý do nghỉ / Sự kiện đặc biệt *</label>
                  <input
                    value={exReason}
                    onChange={(e) => setExReason(e.target.value)}
                    required
                    placeholder="VD: Nghỉ lễ 30/4 - 01/5, Hội thao toàn trường, Khối 12 thi thử..."
                    className="ds-input"
                  />
                  <div className="flex flex-wrap gap-1">
                    {QUICK_REASONS.map((qr) => (
                      <button
                        key={qr}
                        type="button"
                        onClick={() => setExReason(qr)}
                        className="text-[11px] px-2 py-0.5 rounded bg-[#f1f5f9] text-[#334155] hover:bg-[#e2e8f0] border border-[#cbd5e1]"
                      >
                        + {qr}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] text-[#475569] bg-[#fffbeb] border border-[#f59e0b] rounded p-2.5">
                  Các tiết rơi vào lịch nghỉ đặc biệt sẽ tự động <strong>không trừ PPCT</strong> (giữ nguyên số thứ tự bài học) và tự động cập nhật sang cột <strong>Không dạy</strong> trong bảng kê giáo viên.
                </div>

                <button
                  type="submit"
                  disabled={saving || !selectedYearId || previewSchoolDays === 0}
                  className="ds-btn-primary w-full bg-[#9f1239] hover:bg-[#881337]"
                >
                  <CalendarOff className="w-4 h-4" />
                  <span>{saving ? 'Đang tạo lịch nghỉ...' : 'Lưu lịch nghỉ đặc biệt'}</span>
                </button>
              </div>
            </form>
          )}

          <div className={`${canManageExceptions ? 'lg:col-span-7' : 'lg:col-span-12'} ds-card overflow-hidden`}>
            <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-bold text-sm">
                  Danh sách đợt nghỉ học / lịch đặc biệt ({filteredExceptionGroups.length}
                  {exceptionSearch.trim() ? ` / ${exceptionGroups.length}` : ''})
                </span>
                <span className="text-xs bg-[#9f1239] px-2 py-0.5 rounded">
                  Đang áp dụng: {activeExceptionCount}
                </span>
              </div>
              <div className="relative w-56">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={exceptionSearch}
                  onChange={(e) => setExceptionSearch(e.target.value)}
                  placeholder="Tìm lý do, lớp, ngày..."
                  className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                />
              </div>
            </div>
            <div className="divide-y divide-[#cbd5e1]">
              {filteredExceptionGroups.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#475569]">
                  Không có đợt lịch nghỉ nào phù hợp.
                </div>
              ) : (
                filteredExceptionGroups.map((g) => (
                  <div
                    key={g.key}
                    className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      g.status === 'CANCELLED' ? 'opacity-55 bg-[#f8fafc]' : 'hover:bg-[#f8fafc]'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded ${
                            g.scopeType === 'SCHOOL'
                              ? 'bg-[#fee2e2] text-[#9f1239]'
                              : 'bg-[#eff6ff] text-[#1e3a8a]'
                          }`}
                        >
                          {g.scopeLabel}
                        </span>
                        <span className="font-bold text-sm text-[#0f172a]">{g.reason}</span>
                      </div>
                      <div className="text-xs text-[#334155]">
                        <strong>
                          {g.fromDate === g.toDate
                            ? formatDateVi(g.fromDate)
                            : `${formatDateVi(g.fromDate)} – ${formatDateVi(g.toDate)}`}
                        </strong>{' '}
                        ({g.dayCount} ngày học) · {g.sessionLabel}
                      </div>
                      {g.classNames.length > 4 && (
                        <div className="text-[11px] text-[#64748b]">
                          Các lớp: {g.classNames.join(', ')}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded ${
                          g.status === 'CONFIRMED'
                            ? 'bg-[#dcfce7] text-[#065f46]'
                            : 'bg-[#e2e8f0] text-[#475569]'
                        }`}
                      >
                        {g.status === 'CONFIRMED' ? 'Đang hiệu lực' : 'Đã hủy'}
                      </span>
                      {canManageExceptions && g.status === 'CONFIRMED' && (
                        <button
                          type="button"
                          onClick={() => void handleCancelExceptionGroup(g)}
                          title="Hủy cả đợt nghỉ này"
                          className="text-xs font-semibold text-[#9f1239] hover:bg-[#fff1f2] border border-[#fda4af] px-2.5 py-1 rounded inline-flex items-center gap-1"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Hủy đợt</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
