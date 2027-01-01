import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { DateInputVi } from '../components/DateInputVi';
import { todayVnIso } from '../lib/date';
import {
  Plus,
  CheckCircle2,
  AlertCircle,
  Trash2,
  Award,
  Search,
  X,
  Users,
  CheckCheck,
  BookOpen,
  UserCheck,
  Download,
  Upload,
  CalendarCheck,
  Edit3,
  FileSpreadsheet,
  Save,
} from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';

interface ActivityItem {
  id: string;
  programmeType: 'GDDP' | 'HDTN_HN';
  title: string;
  date: string;
  periodsCount: number;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED';
  confirmedAt: string | null;
  note: string | null;
  class: { id: string; name: string; gradeLevel?: number } | null;
  teacher: { id: string; fullName: string };
}

interface ClassWithHomeroom {
  id: string;
  name: string;
  gradeLevel: number;
  homeroomTeacherId: string | null;
  homeroomTeacherName: string | null;
}

interface PpctTopicItem {
  id: string;
  gradeLevel: number;
  lessonNumber: number;
  title: string;
  note: string | null;
}

interface SpecialCoefficients {
  gddpClassCoef: number;
  gddpGroupCoef: number;
  hdtnClassCoef: number;
  hdtnGroupCoef: number;
}

interface ProgrammePlanItem {
  id: string;
  programmeType: 'GDDP' | 'HDTN_HN';
  gradeLevel: number | null;
  ppctText: string;
  rawPeriods: number;
  weekFrom: number;
  weekTo: number;
  scope: 'CLASS' | 'GRADE' | 'SCHOOL';
  title: string;
  teacherNamesRaw: string;
  teacherIds: string[];
  useHomeroomTeachers: boolean;
  unmatchedNames: string[];
  coefficient: number;
  periodsPerTeacher: number;
  defaultDate?: string | null;
  weekDateRange?: string | null;
  isConfirmed: boolean;
  confirmedDate: string | null;
  confirmedCount: number;
  confirmedTotalPeriods: number;
}

interface TeacherPlannedSummary {
  teacherId: string;
  fullName: string;
  gddpPlanned: number;
  hdtnPlanned: number;
  totalPlanned: number;
  itemCount: number;
}

type ActivityScope = 'CLASS' | 'GRADE' | 'SCHOOL';
type PageMode = 'plan' | 'manual';

const DEFAULT_COEFS: SpecialCoefficients = {
  gddpClassCoef: 1.0,
  gddpGroupCoef: 1.5,
  hdtnClassCoef: 1.0,
  hdtnGroupCoef: 1.5,
};

function cleanActivityNote(note: string | null | undefined): string {
  if (!note) return '';
  return note.replace(/\s*\[META:scope=(?:CLASS|GROUP);raw=[0-9]+(?:\.[0-9]+)?\]\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

function getCoef(coefs: SpecialCoefficients, prog: 'GDDP' | 'HDTN_HN', scope: ActivityScope): number {
  if (prog === 'GDDP') return scope === 'CLASS' ? coefs.gddpClassCoef : coefs.gddpGroupCoef;
  return scope === 'CLASS' ? coefs.hdtnClassCoef : coefs.hdtnGroupCoef;
}

const SCOPE_LABELS: Record<ActivityScope, string> = {
  CLASS: 'Theo lớp',
  GRADE: 'Theo khối',
  SCHOOL: 'Toàn trường',
};

function formatDateVi(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function SpecialActivitiesPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const [pageMode, setPageMode] = useState<PageMode>('plan');

  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [classes, setClasses] = useState<ClassWithHomeroom[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; fullName: string }[]>([]);
  const [ppctTopics, setPpctTopics] = useState<{ GDDP: PpctTopicItem[]; HDTN_HN: PpctTopicItem[] }>({
    GDDP: [],
    HDTN_HN: [],
  });
  const [coefficients, setCoefficients] = useState<SpecialCoefficients>(DEFAULT_COEFS);
  const [canManage, setCanManage] = useState(false);
  const [canManageGddp, setCanManageGddp] = useState(false);
  const [canManageHdtn, setCanManageHdtn] = useState(false);

  // State cho Tab Kế hoạch PPCT & Xác nhận hàng tuần
  const [planProg, setPlanProg] = useState<'GDDP' | 'HDTN_HN'>('GDDP');
  const [plans, setPlans] = useState<{ GDDP: ProgrammePlanItem[]; HDTN_HN: ProgrammePlanItem[] }>({
    GDDP: [],
    HDTN_HN: [],
  });
  const [teacherSummary, setTeacherSummary] = useState<TeacherPlannedSummary[]>([]);
  const [planWeekFilter, setPlanWeekFilter] = useState<string>('ALL');
  const [planGradeFilter, setPlanGradeFilter] = useState<string>('ALL');
  const [planStatusFilter, setPlanStatusFilter] = useState<'ALL' | 'PENDING' | 'CONFIRMED'>('ALL');
  const [importing, setImporting] = useState(false);
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [showTeacherSummary, setShowTeacherSummary] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sửa nhanh 1 dòng kế hoạch inline
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editScope, setEditScope] = useState<ActivityScope>('GRADE');
  const [editUseGvcn, setEditUseGvcn] = useState(false);
  const [editTeacherIds, setEditTeacherIds] = useState<string[]>([]);
  const [editTeacherSearch, setEditTeacherSearch] = useState('');

  // Modal xác nhận đã thực hiện 1 cú bấm
  const [confirmModalItem, setConfirmModalItem] = useState<ProgrammePlanItem | null>(null);
  const [confirmDate, setConfirmDate] = useState(() => todayVnIso());
  const [confirmRawPeriods, setConfirmRawPeriods] = useState(1);
  const [confirmTeacherIds, setConfirmTeacherIds] = useState<string[]>([]);
  const [confirmClassIds, setConfirmClassIds] = useState<string[]>([]);
  const [confirmNote, setConfirmNote] = useState('');
  const [confirmSearch, setConfirmSearch] = useState('');
  const [confirming, setConfirming] = useState(false);

  // State cho Tab Giao buổi lẻ & Danh sách (giữ nguyên tính năng cũ)
  const [programmeType, setProgrammeType] = useState<'GDDP' | 'HDTN_HN'>('GDDP');
  const [scope, setScope] = useState<ActivityScope>('GRADE');
  const [gradeFilter, setGradeFilter] = useState<string>('10');
  const [selectedPpctId, setSelectedPpctId] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(() => todayVnIso());
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [rawPeriods, setRawPeriods] = useState(2);
  const [note, setNote] = useState('');

  const [listProgFilter, setListProgFilter] = useState<'ALL' | 'GDDP' | 'HDTN_HN'>('ALL');
  const [listSearch, setListSearch] = useState('');

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const [res, planRes] = await Promise.all([
        apiRequest<{
          activities: ActivityItem[];
          classes: ClassWithHomeroom[];
          teachers: { id: string; fullName: string }[];
          ppctTopics?: { GDDP: PpctTopicItem[]; HDTN_HN: PpctTopicItem[] };
          coefficients?: SpecialCoefficients;
          canManage: boolean;
          canManageGddp?: boolean;
          canManageHdtn?: boolean;
        }>(`/api/activities/years/${selectedYearId}`),
        apiRequest<{
          plans: { GDDP: ProgrammePlanItem[]; HDTN_HN: ProgrammePlanItem[] };
          teacherSummary: TeacherPlannedSummary[];
          coefficients?: SpecialCoefficients;
        }>(`/api/activities/years/${selectedYearId}/programme-plan`),
      ]);
      setActivities(res.activities);
      setClasses(res.classes);
      setTeachers(res.teachers);
      setPpctTopics(res.ppctTopics ?? { GDDP: [], HDTN_HN: [] });
      setCoefficients(res.coefficients ?? planRes.coefficients ?? DEFAULT_COEFS);
      setPlans(planRes.plans ?? { GDDP: [], HDTN_HN: [] });
      setTeacherSummary(planRes.teacherSummary ?? []);
      setCanManage(res.canManage);
      const allowGddp = res.canManageGddp ?? res.canManage;
      const allowHdtn = res.canManageHdtn ?? res.canManage;
      setCanManageGddp(allowGddp);
      setCanManageHdtn(allowHdtn);
      if (!allowGddp && allowHdtn) {
        setProgrammeType('HDTN_HN');
        setPlanProg('HDTN_HN');
      } else if (allowGddp && !allowHdtn) {
        setProgrammeType('GDDP');
        setPlanProg('GDDP');
        setScope('GRADE');
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được dữ liệu hoạt động đặc thù.',
      });
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const teacherNameById = useMemo(
    () => new Map(teachers.map((t) => [t.id, t.fullName])),
    [teachers],
  );

  // Hệ số động theo cấu hình năm học
  const factor = getCoef(coefficients, programmeType, scope);
  const convertedPeriodsPerTeacher = useMemo(
    () => Number(((Number.isFinite(rawPeriods) ? rawPeriods : 1) * factor).toFixed(2)),
    [rawPeriods, factor],
  );

  const canManageCurrentPlan = planProg === 'GDDP' ? canManageGddp : canManageHdtn;
  const currentPlanItems = planProg === 'GDDP' ? plans.GDDP : plans.HDTN_HN;

  const availableWeeks = useMemo(() => {
    const set = new Set<number>();
    for (const it of currentPlanItems) {
      for (let w = it.weekFrom; w <= it.weekTo; w += 1) set.add(w);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [currentPlanItems]);

  const filteredPlanItems = useMemo(() => {
    return currentPlanItems.filter((it) => {
      if (planWeekFilter !== 'ALL') {
        const w = Number(planWeekFilter);
        if (w < it.weekFrom || w > it.weekTo) return false;
      }
      if (planGradeFilter !== 'ALL') {
        if (planGradeFilter === 'SCHOOL') {
          if (it.scope !== 'SCHOOL') return false;
        } else if (it.gradeLevel !== Number(planGradeFilter)) {
          return false;
        }
      }
      if (planStatusFilter === 'CONFIRMED' && !it.isConfirmed) return false;
      if (planStatusFilter === 'PENDING' && it.isConfirmed) return false;
      return true;
    });
  }, [currentPlanItems, planWeekFilter, planGradeFilter, planStatusFilter]);

  const handleImportPlan = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !selectedYearId) return;

    setImporting(true);
    setNotice(null);
    setImportWarnings([]);
    try {
      const formData = new FormData();
      formData.append('programmeType', planProg);
      formData.append('file', file);

      const resp = await fetch(`/api/activities/years/${selectedYearId}/programme-plan/import`, {
        method: 'POST',
        credentials: 'include',
        body: formData,
      });
      const json = (await resp.json()) as {
        error?: string;
        importedCount?: number;
        warnings?: string[];
        unmatchedTeachers?: string[];
      };
      if (!resp.ok) {
        throw new Error(json.error ?? 'Nhập file kế hoạch không thành công.');
      }
      setImportWarnings(json.warnings ?? []);
      setNotice({
        type: 'success',
        text: `Đã nhập ${json.importedCount ?? 0} dòng kế hoạch ${planProg === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'}${
          (json.unmatchedTeachers?.length ?? 0) > 0
            ? ` (có ${json.unmatchedTeachers!.length} tên GV chưa khớp — vui lòng kiểm tra cảnh báo bên dưới).`
            : '.'
        }`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không nhập được file Excel.',
      });
    } finally {
      setImporting(false);
    }
  };

  const startEditPlanRow = (item: ProgrammePlanItem) => {
    setEditingItemId(item.id);
    setEditScope(item.scope);
    setEditUseGvcn(item.useHomeroomTeachers || item.scope === 'CLASS');
    setEditTeacherIds([...item.teacherIds]);
    setEditTeacherSearch('');
  };

  const saveEditPlanRow = async (item: ProgrammePlanItem) => {
    if (!selectedYearId) return;
    setSaving(true);
    setNotice(null);
    try {
      const updatedList = currentPlanItems.map((it) => {
        if (it.id !== item.id) return it;
        const useGvcn = editScope === 'CLASS' ? true : editUseGvcn;
        return {
          ...it,
          scope: editScope,
          useHomeroomTeachers: useGvcn,
          teacherIds: useGvcn ? [] : editTeacherIds,
          unmatchedNames: [],
        };
      });
      await apiRequest(`/api/activities/years/${selectedYearId}/programme-plan`, {
        method: 'PUT',
        body: JSON.stringify({
          programmeType: planProg,
          items: updatedList,
        }),
      });
      setEditingItemId(null);
      setNotice({ type: 'success', text: 'Đã cập nhật phân công dòng kế hoạch.' });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không lưu được thay đổi.',
      });
    } finally {
      setSaving(false);
    }
  };

  const openConfirmModal = (item: ProgrammePlanItem) => {
    setConfirmModalItem(item);
    setConfirmDate(item.defaultDate ?? item.confirmedDate ?? todayVnIso());
    setConfirmRawPeriods(item.rawPeriods);
    setConfirmTeacherIds([...item.teacherIds]);
    const defaultClassIds =
      item.scope === 'CLASS' || item.useHomeroomTeachers
        ? classes
            .filter((c) => (!item.gradeLevel || c.gradeLevel === item.gradeLevel) && c.homeroomTeacherId)
            .map((c) => c.id)
        : [];
    setConfirmClassIds(defaultClassIds);
    setConfirmNote('');
    setConfirmSearch('');
  };

  const handleConfirmPlanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId || !confirmModalItem) return;
    setConfirming(true);
    setNotice(null);
    try {
      const isClassMode = confirmModalItem.scope === 'CLASS' || confirmModalItem.useHomeroomTeachers;
      const res = await apiRequest<{ count: number; periodsPerTeacher: number; coefficient: number }>(
        `/api/activities/years/${selectedYearId}/programme-plan/${confirmModalItem.id}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({
            date: confirmDate,
            rawPeriods: Number(confirmRawPeriods),
            teacherIds: isClassMode ? undefined : confirmTeacherIds,
            classIds: isClassMode ? confirmClassIds : undefined,
            note: confirmNote,
            force: confirmModalItem.isConfirmed,
          }),
        },
      );
      setConfirmModalItem(null);
      setNotice({
        type: 'success',
        text: `Đã xác nhận "${confirmModalItem.title}" cho ${res.count} ${
          isClassMode ? 'lớp (GVCN)' : 'GV'
        } — mỗi GV được cộng ${res.periodsPerTeacher} tiết (${confirmRawPeriods} × ${res.coefficient}).`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không xác nhận được dòng kế hoạch.',
      });
    } finally {
      setConfirming(false);
    }
  };

  // --- Logic form giao buổi lẻ (giữ nguyên) ---
  const currentProgramTopics = useMemo(
    () => (programmeType === 'GDDP' ? ppctTopics.GDDP : ppctTopics.HDTN_HN),
    [ppctTopics, programmeType],
  );

  const filteredPpctTopics = useMemo(() => {
    if (gradeFilter === 'ALL') return currentProgramTopics;
    const g = Number(gradeFilter);
    return currentProgramTopics.filter((item) => item.gradeLevel === g);
  }, [currentProgramTopics, gradeFilter]);

  const selectedPpct = useMemo(
    () => currentProgramTopics.find((t) => t.id === selectedPpctId) ?? null,
    [currentProgramTopics, selectedPpctId],
  );

  const syncGradeFilterFromClasses = useCallback(
    (nextIds: string[]) => {
      if (nextIds.length === 0) return;
      const grades = Array.from(
        new Set(
          nextIds
            .map((cid) => classes.find((c) => c.id === cid)?.gradeLevel)
            .filter((g): g is number => typeof g === 'number'),
        ),
      );
      if (grades.length === 1) setGradeFilter(String(grades[0]));
      else if (grades.length > 1) setGradeFilter('ALL');
    },
    [classes],
  );

  const handleProgrammeChange = (nextProg: 'GDDP' | 'HDTN_HN') => {
    setProgrammeType(nextProg);
    setSelectedPpctId('');
    if (nextProg === 'GDDP' && scope === 'CLASS') {
      setScope('GRADE');
      setSelectedClassIds([]);
    }
  };

  const handleScopeChange = (nextScope: ActivityScope) => {
    setScope(nextScope);
    if (nextScope !== 'CLASS') {
      setSelectedClassIds([]);
    } else {
      setSelectedTeacherIds([]);
      setRawPeriods(1);
    }
    if (nextScope === 'SCHOOL') setGradeFilter('ALL');
  };

  const toggleClass = (cid: string) => {
    setSelectedClassIds((prev) => {
      const next = prev.includes(cid) ? prev.filter((x) => x !== cid) : [...prev, cid];
      syncGradeFilterFromClasses(next);
      return next;
    });
  };

  const toggleGradeClasses = (grade: number) => {
    const gradeClassIds = classes.filter((c) => c.gradeLevel === grade).map((c) => c.id);
    if (gradeClassIds.length === 0) return;
    setSelectedClassIds((prev) => {
      const allSelected = gradeClassIds.every((id) => prev.includes(id));
      const next = allSelected
        ? prev.filter((id) => !gradeClassIds.includes(id))
        : Array.from(new Set([...prev, ...gradeClassIds]));
      syncGradeFilterFromClasses(next);
      return next;
    });
  };

  const selectAllClasses = () => {
    setSelectedClassIds(classes.map((c) => c.id));
    setGradeFilter('ALL');
  };

  const handleSelectPpct = (lessonId: string) => {
    setSelectedPpctId(lessonId);
    const found = currentProgramTopics.find((t) => t.id === lessonId);
    if (found) setTitle(`Tiết ${found.lessonNumber} (Khối ${found.gradeLevel}): ${found.title}`);
  };

  const toggleTeacher = (id: string) => {
    setSelectedTeacherIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    if (!q) return teachers;
    return teachers.filter((t) => matchesVi(q, t.fullName));
  }, [teachers, teacherSearch]);

  const selectedTeachers = useMemo(
    () => teachers.filter((t) => selectedTeacherIds.includes(t.id)),
    [teachers, selectedTeacherIds],
  );

  const selectedClassObjects = useMemo(
    () => classes.filter((c) => selectedClassIds.includes(c.id)),
    [classes, selectedClassIds],
  );

  const classesMissingHomeroom = useMemo(
    () => selectedClassObjects.filter((c) => !c.homeroomTeacherId),
    [selectedClassObjects],
  );

  const canSubmit = useMemo(() => {
    if (!selectedYearId || saving || rawPeriods <= 0) return false;
    if (scope === 'CLASS') return selectedClassIds.length > 0 && classesMissingHomeroom.length === 0;
    return selectedTeacherIds.length > 0;
  }, [selectedYearId, saving, rawPeriods, scope, selectedClassIds.length, classesMissingHomeroom.length, selectedTeacherIds.length]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;

    if (scope === 'CLASS') {
      if (selectedClassIds.length === 0) {
        setNotice({ type: 'error', text: 'Vui lòng chọn ít nhất 1 lớp khi tổ chức hoạt động theo lớp.' });
        return;
      }
      if (classesMissingHomeroom.length > 0) {
        setNotice({
          type: 'error',
          text: `Các lớp chưa có GVCN: ${classesMissingHomeroom.map((c) => c.name).join(', ')}. Vui lòng gán GVCN ở mục Phân công trước.`,
        });
        return;
      }
    } else if (selectedTeacherIds.length === 0) {
      setNotice({ type: 'error', text: 'Vui lòng chọn ít nhất 1 giáo viên tham gia thực hiện.' });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      const scopeLabel = scope === 'GRADE' && gradeFilter !== 'ALL' ? `Khối ${gradeFilter}` : SCOPE_LABELS[scope];
      const scopeTag = `[${scopeLabel}]`;
      const finalNote = note.trim() ? `${scopeTag} ${note.trim()}` : scopeTag;

      const res = await apiRequest<{ count: number; periodsPerTeacher: number; coefficient?: number }>(
        `/api/activities/years/${selectedYearId}`,
        {
          method: 'POST',
          body: JSON.stringify({
            programmeType,
            scope,
            title,
            date,
            classIds: scope === 'CLASS' ? selectedClassIds : undefined,
            ppctLessonId: selectedPpctId || null,
            teacherIds: scope === 'CLASS' ? undefined : selectedTeacherIds,
            rawPeriods,
            periodsCount: convertedPeriodsPerTeacher,
            note: finalNote,
          }),
        },
      );
      setTitle('');
      setSelectedPpctId('');
      setNote('');
      setSelectedTeacherIds([]);
      setSelectedClassIds([]);
      setTeacherSearch('');
      setNotice({
        type: 'success',
        text:
          scope === 'CLASS'
            ? `Đã giao hoạt động theo lớp cho GVCN của ${res.count} lớp (${rawPeriods} tiết × ${res.coefficient ?? factor} = ${res.periodsPerTeacher} tiết/GVCN).`
            : `Đã giao hoạt động cho ${res.count} giáo viên tham gia (${rawPeriods} tiết × ${res.coefficient ?? factor} = ${res.periodsPerTeacher} tiết quy đổi/mỗi GV).`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tạo được hoạt động.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirm = async (id: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/activities/${id}/confirm`, { method: 'POST' });
      setNotice({ type: 'success', text: 'Đã xác nhận hoàn thành hoạt động và ghi nhận tiết quy đổi.' });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không xác nhận được hoạt động.',
      });
    }
  };

  const handleBatchConfirmAll = async () => {
    const pendingIds = filteredActivities.filter((a) => a.status === 'PENDING').map((a) => a.id);
    if (pendingIds.length === 0) return;
    if (!window.confirm(`Xác nhận hoàn thành toàn bộ ${pendingIds.length} lượt hoạt động đang chờ duyệt?`)) return;
    setNotice(null);
    try {
      const res = await apiRequest<{ confirmedCount: number }>('/api/activities/batch-confirm', {
        method: 'POST',
        body: JSON.stringify({ ids: pendingIds }),
      });
      setNotice({
        type: 'success',
        text: `Đã xác nhận đồng loạt ${res.confirmedCount} lượt hoạt động và ghi nhận tiết quy đổi.`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không xác nhận hàng loạt được.',
      });
    }
  };

  const handleDelete = async (id: string) => {
    setNotice(null);
    try {
      await apiRequest(`/api/activities/${id}`, { method: 'DELETE' });
      setNotice({ type: 'success', text: 'Đã xóa hoạt động.' });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không xóa được hoạt động.',
      });
    }
  };

  const filteredActivities = useMemo(() => {
    const q = listSearch.trim().toLowerCase();
    return activities.filter((act) => {
      if (listProgFilter !== 'ALL' && act.programmeType !== listProgFilter) return false;
      if (!q) return true;
      return matchesVi(q, act.title, act.teacher.fullName, act.class?.name, act.note);
    });
  }, [activities, listProgFilter, listSearch]);

  const confirmedTotal = Number(
    filteredActivities
      .filter((a) => a.status === 'CONFIRMED')
      .reduce((sum, a) => sum + a.periodsCount, 0)
      .toFixed(2),
  );
  const pendingCount = filteredActivities.filter((a) => a.status === 'PENDING').length;

  const confirmModalCoef = confirmModalItem
    ? getCoef(coefficients, confirmModalItem.programmeType, confirmModalItem.scope)
    : 1;
  const confirmModalConverted = Number(((Number(confirmRawPeriods) || 0) * confirmModalCoef).toFixed(2));
  const confirmModalIsClass = confirmModalItem
    ? confirmModalItem.scope === 'CLASS' || confirmModalItem.useHomeroomTeachers
    : false;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Giáo dục địa phương (GDĐP) &amp; HĐTN-HN</h1>
          <p className="text-sm text-[#334155]">
            Hệ số năm <strong className="text-[#1e3a8a]">{selectedYear?.name ?? ''}</strong>: Theo lớp (GDĐP ×{coefficients.gddpClassCoef} · HĐTN ×{coefficients.hdtnClassCoef}) | Khối/Toàn trường (GDĐP ×{coefficients.gddpGroupCoef} · HĐTN ×{coefficients.hdtnGroupCoef})
          </p>
        </div>
        {selectedYearId && (
          <a href={`/api/activities/years/${selectedYearId}/export-excel`} className="ds-btn-secondary">
            <Download className="w-4 h-4" />
            <span>Xuất Excel GDĐP / HĐTN</span>
          </a>
        )}
      </div>

      {/* Thanh chuyển chế độ chính */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setPageMode('plan')}
          className={[
            'min-h-[42px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 transition-colors',
            pageMode === 'plan'
              ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
              : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f1f5f9]',
          ].join(' ')}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>Kế hoạch PPCT &amp; Xác nhận hàng tuần ({plans.GDDP.length + plans.HDTN_HN.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setPageMode('manual')}
          className={[
            'min-h-[42px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-2 transition-colors',
            pageMode === 'manual'
              ? 'bg-[#0f766e] text-white border-[#0f766e]'
              : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f1f5f9]',
          ].join(' ')}
        >
          <Award className="w-4 h-4" />
          <span>Giao buổi lẻ &amp; Danh sách ({activities.length})</span>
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

      {/* ================================================================= */}
      {/* TAB 1: KẾ HOẠCH PPCT ĐẦU NĂM & XÁC NHẬN HÀNG TUẦN 1 CÚ BẤM        */}
      {/* ================================================================= */}
      {pageMode === 'plan' && (
        <div className="space-y-4">
          <div className="ds-card p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPlanProg('GDDP');
                    setImportWarnings([]);
                    setEditingItemId(null);
                  }}
                  className={`px-3.5 py-2 rounded text-sm font-bold border ${
                    planProg === 'GDDP'
                      ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                      : 'bg-white text-[#1e293b] border-[#cbd5e1] hover:bg-[#f1f5f9]'
                  }`}
                >
                  GDĐP ({plans.GDDP.length})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPlanProg('HDTN_HN');
                    setImportWarnings([]);
                    setEditingItemId(null);
                  }}
                  className={`px-3.5 py-2 rounded text-sm font-bold border ${
                    planProg === 'HDTN_HN'
                      ? 'bg-[#0f766e] text-white border-[#0f766e]'
                      : 'bg-white text-[#1e293b] border-[#cbd5e1] hover:bg-[#f1f5f9]'
                  }`}
                >
                  HĐTN-HN ({plans.HDTN_HN.length})
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={`/api/activities/templates/${planProg === 'GDDP' ? 'gddp' : 'hdtn'}`}
                  className="ds-btn-secondary text-xs"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Tải mẫu Excel ({planProg === 'GDDP' ? '5 cột' : '7 cột'})</span>
                </a>
                {canManageCurrentPlan && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".xlsx,.xls"
                      className="hidden"
                      onChange={(e) => void handleImportPlan(e)}
                    />
                    <button
                      type="button"
                      disabled={importing || !selectedYearId}
                      onClick={() => fileInputRef.current?.click()}
                      className="ds-btn-primary text-xs"
                    >
                      <Upload className="w-4 h-4" />
                      <span>{importing ? 'Đang nhập...' : `Nhập file PPCT ${planProg === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} (.xlsx)`}</span>
                    </button>
                  </>
                )}
                {teacherSummary.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTeacherSummary((v) => !v)}
                    className="ds-btn-secondary text-xs"
                  >
                    <Users className="w-4 h-4" />
                    <span>{showTeacherSummary ? 'Ẩn tổng hợp GV' : `Dự kiến theo GV (${teacherSummary.length})`}</span>
                  </button>
                )}
              </div>
            </div>

            {importWarnings.length > 0 && (
              <div className="p-3 rounded bg-[#fffbeb] border border-[#f59e0b] text-xs text-[#78350f] space-y-1">
                <div className="font-bold">Cảnh báo khi nhập file Excel ({importWarnings.length}):</div>
                <ul className="list-disc pl-5 max-h-28 overflow-y-auto space-y-0.5">
                  {importWarnings.map((w, idx) => (
                    <li key={idx}>{w}</li>
                  ))}
                </ul>
              </div>
            )}

            {/* Bộ lọc kế hoạch */}
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#e2e8f0]">
              <select
                value={planWeekFilter}
                onChange={(e) => setPlanWeekFilter(e.target.value)}
                className="ds-input text-xs py-1.5 min-h-[36px] w-auto"
              >
                <option value="ALL">Tất cả tuần học</option>
                {availableWeeks.map((w) => (
                  <option key={w} value={String(w)}>
                    Tuần {w}
                  </option>
                ))}
              </select>
              <select
                value={planGradeFilter}
                onChange={(e) => setPlanGradeFilter(e.target.value)}
                className="ds-input text-xs py-1.5 min-h-[36px] w-auto"
              >
                <option value="ALL">Tất cả khối</option>
                <option value="10">Khối 10</option>
                <option value="11">Khối 11</option>
                <option value="12">Khối 12</option>
                <option value="SCHOOL">Toàn trường</option>
              </select>
              <select
                value={planStatusFilter}
                onChange={(e) => setPlanStatusFilter(e.target.value as 'ALL' | 'PENDING' | 'CONFIRMED')}
                className="ds-input text-xs py-1.5 min-h-[36px] w-auto"
              >
                <option value="ALL">Mọi trạng thái</option>
                <option value="PENDING">Chưa xác nhận</option>
                <option value="CONFIRMED">Đã xác nhận</option>
              </select>
              <span className="text-xs text-[#475569] ml-auto">
                Hiển thị <strong>{filteredPlanItems.length}</strong> / {currentPlanItems.length} dòng · Đã xác nhận:{' '}
                <strong className="text-[#065f46]">{currentPlanItems.filter((i) => i.isConfirmed).length}</strong>
              </span>
            </div>
          </div>

          {showTeacherSummary && teacherSummary.length > 0 && (
            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-2 text-xs font-bold">
                Tổng hợp số tiết dự kiến phân công theo Giáo viên (đã nhân hệ số quy đổi)
              </div>
              <div className="p-3 flex flex-wrap gap-2 max-h-48 overflow-y-auto">
                {teacherSummary.map((ts) => (
                  <div
                    key={ts.teacherId}
                    className="px-2.5 py-1.5 rounded border border-[#cbd5e1] bg-[#f8fafc] text-xs"
                  >
                    <span className="font-semibold text-[#0f172a]">{ts.fullName}:</span>{' '}
                    <span className="font-mono font-bold text-[#0f766e]">{ts.totalPlanned} tiết</span>
                    <span className="text-[11px] text-[#64748b] ml-1">
                      (GDĐP {ts.gddpPlanned} · HĐTN {ts.hdtnPlanned})
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Bảng kế hoạch PPCT */}
          <div className="ds-card overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead className="bg-[#1e293b] text-white">
                <tr>
                  <th className="px-3 py-2.5 whitespace-nowrap">Tuần</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Khối / Quy mô</th>
                  <th className="px-3 py-2.5 whitespace-nowrap">Tiết PPCT / Số tiết</th>
                  <th className="px-3 py-2.5 min-w-[220px]">Nội dung / Chủ đề</th>
                  <th className="px-3 py-2.5 min-w-[210px]">Giáo viên phụ trách</th>
                  <th className="px-3 py-2.5 whitespace-nowrap text-center">Trạng thái</th>
                  <th className="px-3 py-2.5 whitespace-nowrap text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cbd5e1]">
                {filteredPlanItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-sm text-[#475569]">
                      Chưa có dòng kế hoạch {planProg === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} nào phù hợp. Hãy tải mẫu Excel và nhập file PPCT đầu năm.
                    </td>
                  </tr>
                ) : (
                  filteredPlanItems.map((item) => {
                    const isEditing = editingItemId === item.id;
                    const assignedNames = item.teacherIds
                      .map((id) => teacherNameById.get(id))
                      .filter((n): n is string => Boolean(n));
                    return (
                      <tr key={item.id} className="hover:bg-[#f8fafc] align-top">
                        <td className="px-3 py-2.5 font-mono font-bold whitespace-nowrap">
                          {item.weekFrom === item.weekTo ? `T${item.weekFrom}` : `T${item.weekFrom}–${item.weekTo}`}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {isEditing ? (
                            <select
                              value={editScope}
                              onChange={(e) => {
                                const sc = e.target.value as ActivityScope;
                                setEditScope(sc);
                                if (sc === 'CLASS') setEditUseGvcn(true);
                              }}
                              className="ds-input text-xs py-1 min-h-[30px]"
                            >
                              <option value="CLASS">Theo lớp (GVCN)</option>
                              <option value="GRADE">Theo khối</option>
                              <option value="SCHOOL">Toàn trường</option>
                            </select>
                          ) : (
                            <div className="space-y-0.5">
                              <span
                                className={`inline-block px-2 py-0.5 rounded font-semibold ${
                                  item.scope === 'CLASS'
                                    ? 'bg-[#ecfdf5] text-[#065f46]'
                                    : item.scope === 'SCHOOL'
                                      ? 'bg-[#fef3c7] text-[#92400e]'
                                      : 'bg-[#eff6ff] text-[#1e3a8a]'
                                }`}
                              >
                                {SCOPE_LABELS[item.scope]}
                                {item.gradeLevel ? ` · K${item.gradeLevel}` : ''}
                              </span>
                              <div className="text-[11px] text-[#64748b] font-mono">×{item.coefficient}</div>
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono font-bold text-[#0f172a]">{item.ppctText || `${item.rawPeriods} tiết`}</div>
                          <div className="text-[11px] text-[#0f766e] font-semibold">
                            {item.rawPeriods} tiết → {item.periodsPerTeacher} tiết/GV
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-medium text-[#0f172a]">{item.title}</td>
                        <td className="px-3 py-2.5">
                          {isEditing ? (
                            <div className="space-y-1.5 min-w-[200px]">
                              {editScope !== 'CLASS' && (
                                <label className="flex items-center gap-1.5 text-[11px] font-semibold">
                                  <input
                                    type="checkbox"
                                    checked={editUseGvcn}
                                    onChange={(e) => setEditUseGvcn(e.target.checked)}
                                  />
                                  <span>Dùng GVCN các lớp</span>
                                </label>
                              )}
                              {!editUseGvcn && (
                                <>
                                  <input
                                    type="search"
                                    value={editTeacherSearch}
                                    onChange={(e) => setEditTeacherSearch(e.target.value)}
                                    placeholder="Lọc tên GV..."
                                    className="ds-input text-[11px] py-1 min-h-[28px]"
                                  />
                                  <div className="max-h-28 overflow-y-auto border border-[#cbd5e1] rounded bg-white divide-y divide-[#f1f5f9]">
                                    {teachers
                                      .filter((t) => matchesVi(editTeacherSearch, t.fullName))
                                      .map((t) => {
                                        const checked = editTeacherIds.includes(t.id);
                                        return (
                                          <label key={t.id} className="flex items-center gap-1.5 px-2 py-1 cursor-pointer hover:bg-[#f8fafc]">
                                            <input
                                              type="checkbox"
                                              checked={checked}
                                              onChange={() =>
                                                setEditTeacherIds((prev) =>
                                                  prev.includes(t.id)
                                                    ? prev.filter((x) => x !== t.id)
                                                    : [...prev, t.id],
                                                )
                                              }
                                            />
                                            <span>{t.fullName}</span>
                                          </label>
                                        );
                                      })}
                                  </div>
                                </>
                              )}
                            </div>
                          ) : item.scope === 'CLASS' || item.useHomeroomTeachers ? (
                            <span className="font-semibold text-[#065f46]">
                              GVCN {item.gradeLevel ? `khối ${item.gradeLevel}` : 'các lớp'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              {assignedNames.length > 0 ? (
                                <div className="text-[#0f172a]">{assignedNames.join(', ')}</div>
                              ) : (
                                <span className="text-[#9f1239] italic">Chưa gán giáo viên</span>
                              )}
                              {item.unmatchedNames.length > 0 && (
                                <div className="text-[11px] text-[#b45309] font-semibold">
                                  Chưa khớp: {item.unmatchedNames.join(', ')}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-center whitespace-nowrap">
                          {item.isConfirmed ? (
                            <div className="inline-flex flex-col items-center">
                              <span className="px-2 py-0.5 rounded bg-[#ecfdf5] text-[#065f46] border border-[#065f46] font-semibold">
                                Đã xác nhận
                              </span>
                              {item.confirmedDate && (
                                <span className="text-[10px] text-[#64748b] mt-0.5 font-mono">
                                  {formatDateVi(item.confirmedDate)} ({item.confirmedCount} lượt)
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-[#fffbeb] text-[#78350f] border border-[#f59e0b] font-semibold">
                              Chưa xác nhận
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          {canManageCurrentPlan ? (
                            isEditing ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => void saveEditPlanRow(item)}
                                  className="px-2.5 py-1 rounded bg-[#065f46] text-white font-semibold inline-flex items-center gap-1"
                                >
                                  <Save className="w-3.5 h-3.5" />
                                  <span>Lưu</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingItemId(null)}
                                  className="px-2 py-1 rounded border border-[#94a3b8] bg-white text-[#334155]"
                                >
                                  Hủy
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditPlanRow(item)}
                                  title="Sửa nhanh GV / quy mô"
                                  className="p-1.5 rounded border border-[#cbd5e1] bg-white text-[#334155] hover:bg-[#f1f5f9]"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openConfirmModal(item)}
                                  className={`px-2.5 py-1.5 rounded font-semibold inline-flex items-center gap-1 ${
                                    item.isConfirmed
                                      ? 'bg-[#e2e8f0] text-[#1e293b] hover:bg-[#cbd5e1]'
                                      : 'bg-[#065f46] text-white hover:bg-[#064e3b]'
                                  }`}
                                >
                                  <CalendarCheck className="w-3.5 h-3.5" />
                                  <span>{item.isConfirmed ? 'Xác nhận lại' : 'Xác nhận đã thực hiện'}</span>
                                </button>
                              </div>
                            )
                          ) : (
                            <span className="text-[11px] text-[#64748b]">Chỉ xem</span>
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
      )}

      {/* ================================================================= */}
      {/* TAB 2: GIAO BUỔI LẺ & DANH SÁCH (GIỮ NGUYÊN CHỨC NĂNG HIỆN CÓ)    */}
      {/* ================================================================= */}
      {pageMode === 'manual' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {canManage && (
            <form onSubmit={handleCreate} className="lg:col-span-5 ds-card overflow-hidden h-fit">
              <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm">
                Giao hoạt động GDĐP / HĐTN-HN mới
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Chương trình</label>
                    <select
                      value={programmeType}
                      onChange={(e) => handleProgrammeChange(e.target.value as 'GDDP' | 'HDTN_HN')}
                      className="ds-input"
                    >
                      {canManageGddp && <option value="GDDP">Giáo dục địa phương</option>}
                      {canManageHdtn && <option value="HDTN_HN">HĐTN - Hướng nghiệp</option>}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Ngày thực hiện</label>
                    <DateInputVi value={date} onChange={setDate} required />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Phạm vi tổ chức</label>
                    <select
                      value={scope}
                      onChange={(e) => handleScopeChange(e.target.value as ActivityScope)}
                      className="ds-input"
                    >
                      {programmeType === 'HDTN_HN' && (
                        <option value="CLASS">Theo lớp (GVCN · ×{coefficients.hdtnClassCoef})</option>
                      )}
                      <option value="GRADE">
                        Theo khối (×{programmeType === 'GDDP' ? coefficients.gddpGroupCoef : coefficients.hdtnGroupCoef} / GV)
                      </option>
                      <option value="SCHOOL">
                        Toàn trường (×{programmeType === 'GDDP' ? coefficients.gddpGroupCoef : coefficients.hdtnGroupCoef} / GV)
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Khối lớp (lọc PPCT)</label>
                    <select
                      value={gradeFilter}
                      onChange={(e) => {
                        setGradeFilter(e.target.value);
                        setSelectedPpctId('');
                      }}
                      className="ds-input"
                    >
                      <option value="10">Khối 10</option>
                      <option value="11">Khối 11</option>
                      <option value="12">Khối 12</option>
                      <option value="ALL">Tất cả các khối (10–12)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5 p-3 rounded bg-[#f8fafc] border border-[#cbd5e1]">
                  <label className="text-xs font-bold text-[#1e3a8a] flex items-center gap-1.5">
                    <BookOpen className="w-3.5 h-3.5" />
                    <span>
                      Chọn chủ đề theo PPCT / Kế hoạch ({programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} · {filteredPpctTopics.length} tiết)
                    </span>
                  </label>
                  {currentProgramTopics.length === 0 ? (
                    <p className="text-[11px] text-[#78350f] bg-[#fffbeb] border border-[#f59e0b] rounded px-2.5 py-1.5">
                      Chưa nạp PPCT cho môn <strong>{programmeType === 'GDDP' ? 'Giáo dục địa phương' : 'HĐTN - Hướng nghiệp'}</strong> (có thể nhập tên chủ đề thủ công bên dưới).
                    </p>
                  ) : (
                    <>
                      <SearchableSelect
                        options={filteredPpctTopics.map((item) => ({
                          value: item.id,
                          label: `Tiết ${item.lessonNumber}: ${item.title}`,
                        }))}
                        value={selectedPpctId}
                        emptyOptionLabel="-- Chọn tiết / chủ đề từ PPCT đã nạp --"
                        searchPlaceholder="Gõ số tiết hoặc tên chủ đề PPCT..."
                        onChange={(val) => handleSelectPpct(val)}
                      />
                      {selectedPpct && (
                        <div className="text-[11px] text-[#065f46] font-semibold">
                          ✓ Đã liên kết PPCT: Khối {selectedPpct.gradeLevel} · Tiết {selectedPpct.lessonNumber}
                        </div>
                      )}
                    </>
                  )}
                  <div>
                    <label className="block text-xs font-semibold mb-1 mt-1">Tên chủ đề / Hoạt động *</label>
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                      placeholder="Tự điền khi chọn chủ đề PPCT hoặc nhập bổ sung..."
                      className="ds-input"
                    />
                  </div>
                </div>

                {scope === 'CLASS' ? (
                  <div className="space-y-2 p-3 rounded bg-[#f8fafc] border border-[#cbd5e1]">
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <label className="text-xs font-bold text-[#0f172a] flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5 text-[#0f766e]" />
                        <span>Chọn các lớp áp dụng * ({selectedClassIds.length}/{classes.length} lớp)</span>
                      </label>
                      <div className="flex flex-wrap gap-1">
                        {[10, 11, 12].map((g) => {
                          const gradeCls = classes.filter((c) => c.gradeLevel === g);
                          if (gradeCls.length === 0) return null;
                          const allChecked = gradeCls.every((c) => selectedClassIds.includes(c.id));
                          return (
                            <button
                              key={g}
                              type="button"
                              onClick={() => toggleGradeClasses(g)}
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded border ${
                                allChecked
                                  ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                                  : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#eff6ff]'
                              }`}
                            >
                              Khối {g}
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          onClick={selectAllClasses}
                          className="text-[11px] font-semibold px-2 py-0.5 rounded border bg-white text-[#0f766e] border-[#0f766e] hover:bg-[#f0fdfa]"
                        >
                          Tất cả
                        </button>
                        {selectedClassIds.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setSelectedClassIds([])}
                            className="text-[11px] font-semibold px-1.5 py-0.5 text-[#9f1239] hover:underline"
                          >
                            Bỏ chọn
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5">
                      {classes.map((c) => {
                        const active = selectedClassIds.includes(c.id);
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => toggleClass(c.id)}
                            title={c.homeroomTeacherName ? `GVCN: ${c.homeroomTeacherName}` : 'Chưa gán GVCN'}
                            className={`text-xs font-semibold py-1.5 px-1 rounded border transition-colors ${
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
                    {selectedClassObjects.length > 0 && (
                      <div className="max-h-36 overflow-y-auto rounded border border-[#cbd5e1] bg-white divide-y divide-[#e2e8f0] text-xs">
                        {selectedClassObjects.map((c) => (
                          <div key={c.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                            <span className="font-bold text-[#1e3a8a]">Lớp {c.name}</span>
                            {c.homeroomTeacherName ? (
                              <span className="text-[#065f46] font-medium">
                                GVCN: {c.homeroomTeacherName} (+{convertedPeriodsPerTeacher} tiết)
                              </span>
                            ) : (
                              <span className="text-[#9f1239] font-semibold">Chưa gán GVCN</span>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#0f766e]" />
                        <span>Giáo viên tham gia thực hiện * ({selectedTeacherIds.length} đã chọn)</span>
                      </label>
                      {selectedTeacherIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedTeacherIds([])}
                          className="text-xs text-[#9f1239] hover:underline"
                        >
                          Bỏ chọn hết
                        </button>
                      )}
                    </div>
                    {selectedTeachers.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 p-2 rounded bg-[#eff6ff] border border-[#bfdbfe]">
                        {selectedTeachers.map((t) => (
                          <span
                            key={t.id}
                            className="inline-flex items-center gap-1 text-xs font-semibold bg-[#1e3a8a] text-white px-2 py-0.5 rounded"
                          >
                            <span>{t.fullName}</span>
                            <button
                              type="button"
                              onClick={() => toggleTeacher(t.id)}
                              aria-label={`Bỏ chọn ${t.fullName}`}
                              className="hover:text-[#fecdd3]"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="search"
                        value={teacherSearch}
                        onChange={(e) => setTeacherSearch(e.target.value)}
                        placeholder="Tìm nhanh tên giáo viên để tích chọn..."
                        style={{ paddingLeft: '2rem' }}
                        className="ds-input text-xs py-1.5"
                      />
                    </div>
                    <div className="max-h-40 overflow-y-auto border border-[#cbd5e1] rounded bg-white divide-y divide-[#e2e8f0]">
                      {filteredTeachers.map((t) => {
                        const checked = selectedTeacherIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className={[
                              'flex items-center gap-2.5 px-3 py-2 text-xs cursor-pointer transition-colors',
                              checked ? 'bg-[#eff6ff] font-semibold text-[#1e3a8a]' : 'hover:bg-[#f8fafc] text-[#0f172a]',
                            ].join(' ')}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleTeacher(t.id)}
                              className="w-4 h-4 accent-[#2563eb]"
                            />
                            <span>{t.fullName}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Số tiết thực dạy *</label>
                    <input
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="10"
                      value={rawPeriods}
                      onChange={(e) => setRawPeriods(Math.max(0.5, Number(e.target.value) || 0.5))}
                      className="ds-input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Quy đổi mỗi GV (×{factor})</label>
                    <div className="ds-input bg-[#f0fdfa] border-[#0f766e] font-mono font-bold text-[#0f766e] flex items-center justify-between">
                      <span>{convertedPeriodsPerTeacher} tiết</span>
                      <span className="text-[11px] font-normal text-[#475569]">
                        ({rawPeriods} × {factor})
                      </span>
                    </div>
                  </div>
                </div>

                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ghi chú thêm (nếu có)"
                  className="ds-input"
                />

                <button type="submit" disabled={!canSubmit} className="ds-btn-primary w-full">
                  <Plus className="w-4 h-4" />
                  <span>
                    {saving
                      ? 'Đang lưu...'
                      : scope === 'CLASS'
                        ? selectedClassIds.length > 0
                          ? `Giao cho GVCN của ${selectedClassIds.length} lớp (${convertedPeriodsPerTeacher} tiết/GVCN)`
                          : 'Chọn lớp để giao cho GVCN'
                        : selectedTeacherIds.length > 0
                          ? `Giao cho ${selectedTeacherIds.length} GV (${convertedPeriodsPerTeacher} tiết/mỗi GV)`
                          : 'Chọn giáo viên tham gia'}
                  </span>
                </button>
              </div>
            </form>
          )}

          <div className={`${canManage ? 'lg:col-span-7' : 'lg:col-span-12'} ds-card overflow-hidden`}>
            <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <Award className="w-4 h-4" />
                <span>Danh sách hoạt động ({filteredActivities.length})</span>
              </div>
              <div className="flex items-center gap-2">
                {canManage && pendingCount > 1 && (
                  <button
                    type="button"
                    onClick={() => void handleBatchConfirmAll()}
                    className="text-xs font-semibold bg-[#2563eb] hover:bg-[#1d4ed8] text-white px-2.5 py-1 rounded inline-flex items-center gap-1"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Xác nhận tất cả ({pendingCount})</span>
                  </button>
                )}
                <span className="text-xs font-semibold bg-[#0f766e] px-2.5 py-1 rounded">
                  Đã xác nhận: {confirmedTotal} tiết
                </span>
              </div>
            </div>

            {activities.length > 0 && (
              <div className="px-4 py-2.5 bg-[#f8fafc] border-b border-[#cbd5e1] flex flex-wrap items-center gap-2">
                {(['ALL', 'GDDP', 'HDTN_HN'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setListProgFilter(tab)}
                    className={`text-xs font-semibold px-2.5 py-1 rounded border ${
                      listProgFilter === tab
                        ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                        : 'bg-white text-[#334155] border-[#cbd5e1] hover:bg-[#f1f5f9]'
                    }`}
                  >
                    {tab === 'ALL' ? 'Tất cả' : tab === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'}
                  </button>
                ))}
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={listSearch}
                    onChange={(e) => setListSearch(e.target.value)}
                    placeholder="Lọc theo chủ đề, lớp, giáo viên..."
                    style={{ paddingLeft: '1.85rem' }}
                    className="ds-input text-xs py-1 min-h-[32px]"
                  />
                </div>
              </div>
            )}

            <div className="divide-y divide-[#cbd5e1]">
              {filteredActivities.length === 0 ? (
                <div className="p-8 text-center text-sm text-[#475569]">
                  Chưa có hoạt động GDĐP hoặc HĐTN-HN nào phù hợp trong năm học này.
                </div>
              ) : (
                filteredActivities.map((act) => (
                  <div key={act.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded ${
                            act.programmeType === 'GDDP'
                              ? 'bg-[#eff6ff] text-[#1e3a8a]'
                              : 'bg-[#ecfdf5] text-[#065f46]'
                          }`}
                        >
                          {act.programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'}
                        </span>
                        <span className="font-bold text-sm text-[#0f172a]">{act.title}</span>
                        <span className="text-xs font-mono font-bold text-[#0f766e]">+{act.periodsCount} tiết</span>
                      </div>
                      <div className="text-xs text-[#475569]">
                        Ngày {formatDateVi(act.date)} · GV: <strong>{act.teacher.fullName}</strong>
                        {act.class ? ` · Lớp ${act.class.name} (GVCN)` : ' · Theo khối / Toàn trường'}
                      </div>
                      {cleanActivityNote(act.note) && <div className="text-xs text-[#64748b] italic">{cleanActivityNote(act.note)}</div>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {act.status === 'CONFIRMED' ? (
                        <span className="text-xs font-semibold px-2.5 py-1 rounded bg-[#ecfdf5] text-[#065f46] border border-[#065f46]">
                          Đã xác nhận
                        </span>
                      ) : canManage ? (
                        <button
                          type="button"
                          onClick={() => void handleConfirm(act.id)}
                          className="text-xs font-semibold px-3 py-1.5 rounded bg-[#065f46] text-white hover:bg-[#064e3b]"
                        >
                          Xác nhận
                        </button>
                      ) : (
                        <span className="text-xs font-semibold px-2.5 py-1 rounded bg-[#fffbeb] text-[#78350f] border border-[#78350f]">
                          Chờ xác nhận
                        </span>
                      )}
                      {canManage && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(act.id)}
                          title="Xóa hoạt động"
                          className="text-[#9f1239] p-1.5 hover:bg-[#fff1f2] rounded"
                        >
                          <Trash2 className="w-4 h-4" />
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

      {/* ================================================================= */}
      {/* MODAL XÁC NHẬN ĐÃ THỰC HIỆN 1 CÚ BẤM                              */}
      {/* ================================================================= */}
      {confirmModalItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmPlanSubmit}
            className="bg-white rounded-lg shadow-xl max-w-lg w-full overflow-hidden border border-[#cbd5e1]"
          >
            <div className="bg-[#065f46] text-white px-4 py-3 flex items-center justify-between">
              <div className="font-bold text-sm">Xác nhận đã thực hiện</div>
              <button
                type="button"
                onClick={() => setConfirmModalItem(null)}
                className="text-white/80 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-sm">
              <div className="p-2.5 rounded bg-[#f8fafc] border border-[#cbd5e1] text-xs space-y-1">
                <div className="font-bold text-[#0f172a]">{confirmModalItem.title}</div>
                <div className="text-[#475569]">
                  {confirmModalItem.programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} ·{' '}
                  {SCOPE_LABELS[confirmModalItem.scope]}
                  {confirmModalItem.gradeLevel ? ` · Khối ${confirmModalItem.gradeLevel}` : ''} · Tuần{' '}
                  {confirmModalItem.weekFrom === confirmModalItem.weekTo
                    ? confirmModalItem.weekFrom
                    : `${confirmModalItem.weekFrom}–${confirmModalItem.weekTo}`}
                </div>
              </div>

              {confirmModalItem.isConfirmed && (
                <div className="p-2 rounded bg-[#fffbeb] border border-[#f59e0b] text-xs text-[#78350f]">
                  Dòng này đã được xác nhận trước đó ({confirmModalItem.confirmedCount} lượt). Khi bấm <strong>Xác nhận lại</strong>, hệ thống sẽ <strong>thay thế</strong> bản ghi cũ (không bị nhân đôi số tiết).
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Ngày thực hiện *</label>
                  <DateInputVi value={confirmDate} onChange={setConfirmDate} required />
                  {confirmModalItem.defaultDate && (
                    <div className="text-[10px] text-[#0f766e] mt-0.5">
                      Mặc định theo Tuần {confirmModalItem.weekFrom}:{' '}
                      {confirmModalItem.defaultDate.split('-').reverse().join('/')}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Số tiết thực dạy *</label>
                  <input
                    type="number"
                    step="0.5"
                    min="0.5"
                    max="20"
                    value={confirmRawPeriods}
                    onChange={(e) => setConfirmRawPeriods(Math.max(0.5, Number(e.target.value) || 0.5))}
                    className="ds-input"
                  />
                </div>
              </div>

              <div className="p-2.5 rounded bg-[#f0fdfa] border border-[#0f766e] text-xs flex items-center justify-between">
                <span className="font-semibold text-[#0f766e]">Tiết quy đổi cộng cho mỗi GV:</span>
                <span className="font-mono font-bold text-sm text-[#065f46]">
                  {confirmModalConverted} tiết ({confirmRawPeriods} × {confirmModalCoef})
                </span>
              </div>

              {confirmModalIsClass ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">
                    Các lớp tính tiết cho GVCN ({confirmClassIds.length} lớp đã chọn):
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 max-h-36 overflow-y-auto p-2 border border-[#cbd5e1] rounded">
                    {classes.map((c) => {
                      const active = confirmClassIds.includes(c.id);
                      const disabled = !c.homeroomTeacherId;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          disabled={disabled}
                          title={c.homeroomTeacherName ? `GVCN: ${c.homeroomTeacherName}` : 'Chưa gán GVCN'}
                          onClick={() =>
                            setConfirmClassIds((prev) =>
                              prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id],
                            )
                          }
                          className={`text-xs font-semibold py-1 px-1 rounded border ${
                            disabled
                              ? 'bg-[#f1f5f9] text-[#94a3b8] border-[#e2e8f0] cursor-not-allowed'
                              : active
                                ? 'bg-[#2563eb] text-white border-[#1d4ed8]'
                                : 'bg-white text-[#1e293b] border-[#cbd5e1]'
                          }`}
                        >
                          {c.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold">
                    Giáo viên thực tế tham gia ({confirmTeacherIds.length} GV):
                  </div>
                  <input
                    type="search"
                    value={confirmSearch}
                    onChange={(e) => setConfirmSearch(e.target.value)}
                    placeholder="Tìm thêm / bớt GV..."
                    className="ds-input text-xs py-1 min-h-[32px]"
                  />
                  <div className="max-h-36 overflow-y-auto border border-[#cbd5e1] rounded divide-y divide-[#f1f5f9]">
                    {teachers
                      .filter((t) => matchesVi(confirmSearch, t.fullName))
                      .map((t) => {
                        const checked = confirmTeacherIds.includes(t.id);
                        return (
                          <label
                            key={t.id}
                            className={`flex items-center gap-2 px-2.5 py-1.5 text-xs cursor-pointer ${
                              checked ? 'bg-[#eff6ff] font-semibold text-[#1e3a8a]' : 'hover:bg-[#f8fafc]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setConfirmTeacherIds((prev) =>
                                  prev.includes(t.id) ? prev.filter((x) => x !== t.id) : [...prev, t.id],
                                )
                              }
                            />
                            <span>{t.fullName}</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}

              <input
                value={confirmNote}
                onChange={(e) => setConfirmNote(e.target.value)}
                placeholder="Ghi chú buổi thực tế (tùy chọn)"
                className="ds-input text-xs"
              />

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#e2e8f0]">
                <button
                  type="button"
                  onClick={() => setConfirmModalItem(null)}
                  className="ds-btn-secondary text-xs"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={
                    confirming ||
                    (confirmModalIsClass ? confirmClassIds.length === 0 : confirmTeacherIds.length === 0)
                  }
                  className="ds-btn-primary text-xs bg-[#065f46] hover:bg-[#064e3b]"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{confirming ? 'Đang xác nhận...' : 'Xác nhận & tính tiết ngay'}</span>
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
