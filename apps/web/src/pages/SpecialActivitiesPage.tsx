import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { DateInputVi } from '../components/DateInputVi';
import { Plus, CheckCircle2, AlertCircle, Trash2, Award, Search, X, Users, CheckCheck, BookOpen, UserCheck , Download } from 'lucide-react';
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

type ActivityScope = 'CLASS' | 'GRADE' | 'SCHOOL';

const SCOPE_META: Record<ActivityScope, { label: string; factor: number; tag: string }> = {
  CLASS: { label: 'Theo lớp — GVCN thực hiện (hệ số ×1,0)', factor: 1.0, tag: 'Theo lớp (GVCN)' },
  GRADE: { label: 'Theo khối — GV tham gia (hệ số ×1,5)', factor: 1.5, tag: 'Theo khối' },
  SCHOOL: { label: 'Toàn trường — GV tham gia (hệ số ×1,5)', factor: 1.5, tag: 'Toàn trường' },
};

function formatDateVi(iso: string): string {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
}

export function SpecialActivitiesPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [classes, setClasses] = useState<ClassWithHomeroom[]>([]);
  const [teachers, setTeachers] = useState<{ id: string; fullName: string }[]>([]);
  const [ppctTopics, setPpctTopics] = useState<{ GDDP: PpctTopicItem[]; HDTN_HN: PpctTopicItem[] }>({
    GDDP: [],
    HDTN_HN: [],
  });
  const [canManage, setCanManage] = useState(false);
  const [canManageGddp, setCanManageGddp] = useState(false);
  const [canManageHdtn, setCanManageHdtn] = useState(false);

  // Theo đặc tả Mục 11.2: GDĐP tổ chức theo Khối / Toàn trường (hệ số 1,5)
  // Theo đặc tả Bảng T38: HĐTN-HN có Theo lớp (tự gán GVCN, ×1,0) | Theo khối (×1,5) | Toàn trường (×1,5)
  const [programmeType, setProgrammeType] = useState<'GDDP' | 'HDTN_HN'>('GDDP');
  const [scope, setScope] = useState<ActivityScope>('GRADE');
  const [gradeFilter, setGradeFilter] = useState<string>('10');
  const [selectedPpctId, setSelectedPpctId] = useState('');
  const [title, setTitle] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [teacherSearch, setTeacherSearch] = useState('');
  const [rawPeriods, setRawPeriods] = useState(2);
  const [note, setNote] = useState('');

  // Bộ lọc danh sách bên phải
  const [listProgFilter, setListProgFilter] = useState<'ALL' | 'GDDP' | 'HDTN_HN'>('ALL');
  const [listSearch, setListSearch] = useState('');

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const res = await apiRequest<{
        activities: ActivityItem[];
        classes: ClassWithHomeroom[];
        teachers: { id: string; fullName: string }[];
        ppctTopics?: { GDDP: PpctTopicItem[]; HDTN_HN: PpctTopicItem[] };
        canManage: boolean;
        canManageGddp?: boolean;
        canManageHdtn?: boolean;
      }>(`/api/activities/years/${selectedYearId}`);
      setActivities(res.activities);
      setClasses(res.classes);
      setTeachers(res.teachers);
      setPpctTopics(res.ppctTopics ?? { GDDP: [], HDTN_HN: [] });
      setCanManage(res.canManage);
      const allowGddp = res.canManageGddp ?? res.canManage;
      const allowHdtn = res.canManageHdtn ?? res.canManage;
      setCanManageGddp(allowGddp);
      setCanManageHdtn(allowHdtn);
      if (!allowGddp && allowHdtn) {
        setProgrammeType('HDTN_HN');
      } else if (allowGddp && !allowHdtn) {
        setProgrammeType('GDDP');
        setScope('GRADE');
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được danh sách hoạt động đặc thù.',
      });
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Hệ số chuẩn theo đặc tả (Bảng T38): Theo lớp = 1,0 | Theo khối / Toàn trường = 1,5
  const factor = SCOPE_META[scope].factor;
  const convertedPeriodsPerTeacher = useMemo(
    () => Number(((Number.isFinite(rawPeriods) ? rawPeriods : 1) * factor).toFixed(2)),
    [rawPeriods, factor],
  );

  // Danh sách chủ đề PPCT theo chương trình & khối đang chọn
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
      if (grades.length === 1) {
        setGradeFilter(String(grades[0]));
      } else if (grades.length > 1) {
        setGradeFilter('ALL');
      }
    },
    [classes],
  );

  const handleProgrammeChange = (nextProg: 'GDDP' | 'HDTN_HN') => {
    setProgrammeType(nextProg);
    setSelectedPpctId('');
    // GDĐP tổ chức chủ yếu theo khối / toàn trường (Mục 11.2)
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
    if (found) {
      setTitle(`Tiết ${found.lessonNumber} (Khối ${found.gradeLevel}): ${found.title}`);
    }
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
    if (scope === 'CLASS') {
      return selectedClassIds.length > 0 && classesMissingHomeroom.length === 0;
    }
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
      const scopeLabel =
        scope === 'GRADE' && gradeFilter !== 'ALL' ? `Khối ${gradeFilter}` : SCOPE_META[scope].tag;
      const scopeTag = `[${scopeLabel} · ${rawPeriods} tiết × ${factor} = ${convertedPeriodsPerTeacher} tiết/GV]`;
      const finalNote = note.trim() ? `${scopeTag} ${note.trim()}` : scopeTag;

      const res = await apiRequest<{ count: number; periodsPerTeacher: number }>(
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
            ? `Đã giao hoạt động theo lớp cho GVCN của ${res.count} lớp (${rawPeriods} tiết × 1,0 = ${res.periodsPerTeacher} tiết/GVCN).`
            : `Đã giao hoạt động cho ${res.count} giáo viên tham gia (${rawPeriods} tiết × 1,5 = ${res.periodsPerTeacher} tiết quy đổi/mỗi GV).`,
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
      return (
        matchesVi(q, act.title, act.teacher.fullName, act.class?.name, act.note)
      );
    });
  }, [activities, listProgFilter, listSearch]);

  const confirmedTotal = Number(
    filteredActivities
      .filter((a) => a.status === 'CONFIRMED')
      .reduce((sum, a) => sum + a.periodsCount, 0)
      .toFixed(2),
  );
  const pendingCount = filteredActivities.filter((a) => a.status === 'PENDING').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Giáo dục địa phương (GDĐP) &amp; HĐTN-HN</h1>
          <p className="text-sm text-[#334155]">
            Theo lớp: tự động gán <strong>GVCN (×1,0)</strong> · Theo khối / Toàn trường: nhiều GV cùng tham gia, mỗi GV tính <strong>Số tiết thực dạy × 1,5</strong> · Năm học:{' '}
            <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
          </p>
        </div>
        {selectedYearId && (
          <a
            href={`/api/activities/years/${selectedYearId}/export-excel`}
            className="ds-btn-secondary"
          >
            <Download className="w-4 h-4" />
            <span>Xuất Excel GDĐP / HĐTN</span>
          </a>
        )}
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
                      <option value="CLASS">Theo lớp (GVCN · ×1,0)</option>
                    )}
                    <option value="GRADE">Theo khối (×1,5 / GV)</option>
                    <option value="SCHOOL">Toàn trường (×1,5 / GV)</option>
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

              {/* Liên kết trực tiếp chủ đề từ PPCT / Kế hoạch của GDĐP hoặc HĐTN-HN */}
              <div className="space-y-1.5 p-3 rounded bg-[#f8fafc] border border-[#cbd5e1]">
                <label className="text-xs font-bold text-[#1e3a8a] flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>
                    Chọn chủ đề theo PPCT / Kế hoạch ({programmeType === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} · {filteredPpctTopics.length} tiết)
                  </span>
                </label>

                {currentProgramTopics.length === 0 ? (
                  <p className="text-[11px] text-[#78350f] bg-[#fffbeb] border border-[#f59e0b] rounded px-2.5 py-1.5">
                    Chưa nạp PPCT cho môn <strong>{programmeType === 'GDDP' ? 'Giáo dục địa phương' : 'HĐTN - Hướng nghiệp'}</strong>. Hãy nạp ở mục <strong>TKB &amp; PPCT → Phân phối chương trình</strong> (hoặc nhập tên chủ đề thủ công bên dưới).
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

              {/* NHÁNH A: THEO LỚP (TỰ ĐỘNG GÁN GVCN, HỆ SỐ 1,0) */}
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

                  <p className="text-[11px] text-[#0f766e] bg-[#f0fdfa] border border-[#99f6e4] rounded px-2.5 py-1">
                    Theo đặc tả: hoạt động <strong>Theo lớp</strong> luôn tự động gán đúng <strong>GVCN của từng lớp</strong> (hệ số <strong>×1,0</strong>), không chọn người khác.
                  </p>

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
                /* NHÁNH B: THEO KHỐI / TOÀN TRƯỜNG (NHIỀU GV CÙNG THAM GIA, MỖI GV = SỐ TIẾT THỰC DẠY × 1,5) */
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

                  {programmeType === 'GDDP' && selectedTeacherIds.length < 2 && (
                    <p className="text-[11px] text-[#0f766e] bg-[#f0fdfa] border border-[#99f6e4] rounded px-2.5 py-1">
                      GDĐP theo khối: chọn các giáo viên cùng phụ trách (VD 2 GV). Mỗi GV được tính <strong>Số tiết thực dạy × 1,5</strong>.
                    </p>
                  )}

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
                    {filteredTeachers.length === 0 ? (
                      <div className="p-3 text-xs text-[#64748b] text-center">Không tìm thấy giáo viên phù hợp.</div>
                    ) : (
                      filteredTeachers.map((t) => {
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
                      })
                    )}
                  </div>
                </div>
              )}

              {/* Số tiết thực dạy & công thức quy đổi tự động (readonly theo đặc tả) */}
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
                  <label className="block text-xs font-semibold mb-1">
                    Quy đổi mỗi GV (×{factor})
                  </label>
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

              <button
                type="submit"
                disabled={!canSubmit}
                className="ds-btn-primary w-full"
              >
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
                    {act.note && <div className="text-xs text-[#64748b] italic">{act.note}</div>}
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
    </div>
  );
}
