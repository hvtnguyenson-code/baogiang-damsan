import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { DateInputVi } from '../components/DateInputVi';
import { SearchableSelect } from '../components/SearchableSelect';
import { formatDateVi, todayVnIso } from '../lib/date';
import { Plus, Trash2, CheckCircle2, AlertCircle, Download, Upload, FileSpreadsheet, Search, X } from 'lucide-react';
import { apiRequest, apiUpload, ApiError } from '../lib/api';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';
import { ROLE_LABELS } from '../lib/roles';
import type { UserRole } from '../types';

type SubTab = 'groups' | 'teaching' | 'duties';

interface StaffItem {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  subjectGroupId: string | null;
  subjectGroup: { id: string; name: string } | null;
}

interface SubjectGroup {
  id: string;
  name: string;
  headTeacher: { id: string; fullName: string } | null;
}

interface Subject {
  id: string;
  name: string;
}

interface DutyCatalog {
  id: string;
  name: string;
  reducedPeriodsPerWeek: number;
  calculationMode?: 'FIXED_PERIODS' | 'PERCENT_OF_QUOTA';
  percentOfQuota?: number | null;
}

interface SchoolClass {
  id: string;
  name: string;
  gradeLevel: number;
  homeroomTeacherId: string | null;
}

interface TeachingAssignment {
  id: string;
  periodsPerWeek: number;
  effectiveFrom: string;
  teacher: { id: string; fullName: string };
  class: { id: string; name: string };
  subject: { id: string; name: string };
}

interface DutyAssignment {
  id: string;
  scopeNote: string | null;
  effectiveFrom: string;
  effectiveTo?: string | null;
  user: { id: string; fullName: string };
  duty: { id: string; code?: string; name: string; reducedPeriodsPerWeek: number; isCoordinatorRole?: boolean };
  calculationMode?: 'FIXED_PERIODS' | 'PERCENT_OF_QUOTA';
  percentOfQuota?: number | null;
  effectiveReducedPeriods?: number;
}

interface MatrixPreview {
  fileName: string;
  homeroomCount: number;
  teachingCount: number;
  warningCount: number;
  warnings: string[];
  previewTeachings: {
    className: string;
    subjectName: string;
    teacherName: string;
    periodsPerWeek: number;
  }[];
}

export function PhtAssignmentsPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const [tab, setTab] = useState<SubTab>('teaching');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [staff, setStaff] = useState<StaffItem[]>([]);
  const [groups, setGroups] = useState<SubjectGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [duties, setDuties] = useState<DutyCatalog[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [teachings, setTeachings] = useState<TeachingAssignment[]>([]);
  const [dutyAssignments, setDutyAssignments] = useState<DutyAssignment[]>([]);

  // Ma trận Excel phân công giảng dạy & GVCN
  const [matrixFile, setMatrixFile] = useState<File | null>(null);
  const [matrixPreview, setMatrixPreview] = useState<MatrixPreview | null>(null);
  const [matrixLoading, setMatrixLoading] = useState(false);

  // Form thêm phân công giảng dạy đơn lẻ
  const [teacherId, setTeacherId] = useState('');
  const [classId, setClassId] = useState('');
  const [subjectId, setSubjectId] = useState('');
  const [periodsPerWeek, setPeriodsPerWeek] = useState(2);
  const [effectiveFrom, setEffectiveFrom] = useState(
    selectedYear?.startDate ? selectedYear.startDate.slice(0, 10) : todayVnIso(),
  );

  useEffect(() => {
    if (selectedYear?.startDate) {
      setEffectiveFrom(selectedYear.startDate.slice(0, 10));
    }
  }, [selectedYear?.startDate]);

  // Form thêm kiêm nhiệm tính tiết
  const [dutyUserId, setDutyUserId] = useState('');
  const [dutyId, setDutyId] = useState('');
  const [dutyScope, setDutyScope] = useState('');
  const [endingDutyId, setEndingDutyId] = useState<string | null>(null);
  const [endingDutyDate, setEndingDutyDate] = useState(() => todayVnIso());
  const [dutySearch, setDutySearch] = useState('');
  const staffOptions = useMemo(
    () => staff.map((u) => ({ value: u.id, label: u.fullName, sublabel: u.subjectGroup?.name ?? undefined })),
    [staff],
  );
  const classOptions = useMemo(
    () => classes.map((c) => ({ value: c.id, label: c.name, sublabel: `Khối ${c.gradeLevel}` })),
    [classes],
  );
  const subjectOptions = useMemo(
    () => subjects.map((s) => ({ value: s.id, label: s.name })),
    [subjects],
  );
  const dutyOptions = useMemo(
    () =>
      duties.map((d) => ({
        value: d.id,
        label:
          d.calculationMode === 'PERCENT_OF_QUOTA'
            ? `${d.name} (${d.percentOfQuota ?? 0}% ĐM)`
            : `${d.name} (${d.reducedPeriodsPerWeek}t/tuần)`,
      })),
    [duties],
  );

  // Form chỉ định Đầu mối Điều phối GDĐP / HĐTN-HN (0 tiết/tuần)
  const [coordUserId, setCoordUserId] = useState('');
  const [coordProg, setCoordProg] = useState<'GDDP' | 'HDTN_HN'>('GDDP');
  const [coordScope, setCoordScope] = useState('');

  // Chế độ hiển thị & bộ lọc Ma trận phân công giảng dạy
  const [assignViewMode, setAssignViewMode] = useState<'subject_class' | 'teacher_class' | 'list'>('subject_class');
  const [assignGradeFilter, setAssignGradeFilter] = useState<'ALL' | '10' | '11' | '12'>('ALL');
  const [assignClassFilter, setAssignClassFilter] = useState('');
  const [assignSubjectFilter, setAssignSubjectFilter] = useState('');
  const [assignTeacherSearch, setAssignTeacherSearch] = useState('');

  const [saving, setSaving] = useState(false);

  const shortTeacherName = (fullName: string) => {
    const parts = fullName.trim().split(/\s+/);
    if (parts.length <= 2) return fullName;
    return parts.slice(-2).join(' ');
  };

  const filteredClassesForMatrix = useMemo(() => {
    return classes.filter((c) => {
      if (assignClassFilter && c.id !== assignClassFilter) return false;
      if (assignGradeFilter !== 'ALL' && String(c.gradeLevel) !== assignGradeFilter) return false;
      return true;
    });
  }, [classes, assignGradeFilter, assignClassFilter]);

  const filteredTeachings = useMemo(() => {
    const q = assignTeacherSearch.trim().toLowerCase();
    const allowedClassIds = new Set(filteredClassesForMatrix.map((c) => c.id));
    return teachings.filter((item) => {
      if (!allowedClassIds.has(item.class.id)) return false;
      if (assignSubjectFilter && item.subject.id !== assignSubjectFilter) return false;
      if (q && !item.teacher.fullName.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [teachings, filteredClassesForMatrix, assignSubjectFilter, assignTeacherSearch]);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, cRes] = await Promise.all([
        apiRequest<{ staff: StaffItem[] }>('/api/assignments/staff'),
        apiRequest<{ subjectGroups: SubjectGroup[]; subjects: Subject[]; duties: DutyCatalog[] }>('/api/setup/catalogs'),
      ]);
      setStaff(sRes.staff);
      setGroups(cRes.subjectGroups);
      setSubjects(cRes.subjects);
      setDuties(cRes.duties);

      if (selectedYearId) {
        const ov = await apiRequest<{
          teachingAssignments: TeachingAssignment[];
          classes: SchoolClass[];
          dutyAssignments: DutyAssignment[];
        }>(`/api/assignments/years/${selectedYearId}/overview`);
        setTeachings(ov.teachingAssignments);
        setClasses(ov.classes);
        setDutyAssignments(ov.dutyAssignments);
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được dữ liệu phân công.',
      });
    }
  }, [selectedYearId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const runAction = async (fn: () => Promise<void>, successText: string) => {
    setNotice(null);
    setSaving(true);
    try {
      await fn();
      setNotice({ type: 'success', text: successText });
      await loadAll();
    } catch (err) {
      setNotice({ type: 'error', text: err instanceof ApiError ? err.message : 'Thao tác không thành công.' });
    } finally {
      setSaving(false);
    }
  };

  const handleMatrixSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedYearId) return;
    setMatrixFile(file);
    setMatrixPreview(null);
    setNotice(null);
    setMatrixLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiUpload<MatrixPreview>(`/api/assignments/years/${selectedYearId}/matrix-preview`, fd);
      setMatrixPreview(res);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không đọc được tệp ma trận Excel.',
      });
    } finally {
      setMatrixLoading(false);
    }
  };

  const handleMatrixApply = async () => {
    if (!matrixFile || !selectedYearId) return;
    setNotice(null);
    setMatrixLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', matrixFile);
      fd.append('effectiveFrom', effectiveFrom);
      const res = await apiUpload<{ appliedHomerooms: number; appliedTeachings: number; warnings: string[] }>(
        `/api/assignments/years/${selectedYearId}/matrix-apply`,
        fd,
      );
      setNotice({
        type: 'success',
        text: `Đã áp dụng ma trận thành công: ${res.appliedTeachings} phân công giảng dạy và ${res.appliedHomerooms} GVCN.`,
      });
      setMatrixFile(null);
      setMatrixPreview(null);
      await loadAll();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không áp dụng được ma trận phân công.',
      });
    } finally {
      setMatrixLoading(false);
    }
  };

  const handleAddTeaching = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    void runAction(async () => {
      await apiRequest(`/api/assignments/years/${selectedYearId}/teaching`, {
        method: 'POST',
        body: JSON.stringify({ teacherId, classId, subjectId, periodsPerWeek, effectiveFrom }),
      });
    }, 'Đã lưu phân công giảng dạy.');
  };

  const handleAddDuty = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    void runAction(async () => {
      await apiRequest(`/api/assignments/years/${selectedYearId}/duties`, {
        method: 'POST',
        body: JSON.stringify({ userId: dutyUserId, dutyId, scopeNote: dutyScope, effectiveFrom }),
      });
      setDutyScope('');
    }, 'Đã lưu phân công kiêm nhiệm.');
  };

  const handleAddCoordinator = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId || !coordUserId) return;
    void runAction(async () => {
      await apiRequest(`/api/assignments/years/${selectedYearId}/coordinators`, {
        method: 'POST',
        body: JSON.stringify({
          userId: coordUserId,
          programme: coordProg,
          scopeNote: coordScope,
          effectiveFrom,
        }),
      });
      setCoordUserId('');
      setCoordScope('');
    }, `Đã chỉ định Đầu mối Điều phối ${coordProg === 'GDDP' ? 'GDĐP' : 'HĐTN-HN'} (0 tiết/tuần).`);
  };

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#0f172a]">Phân công chuyên môn</h1>
        <p className="text-sm text-[#334155]">
          Gom Tổ trưởng, thành viên tổ, phân công giảng dạy (hỗ trợ nhập nhanh bằng Excel ma trận), GVCN và kiêm nhiệm · Năm học:{' '}
          <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { id: 'teaching' as SubTab, label: `Giảng dạy & GVCN (${teachings.length})` },
          { id: 'groups' as SubTab, label: 'Tổ chuyên môn & Tổ trưởng' },
          { id: 'duties' as SubTab, label: `Kiêm nhiệm & Điều phối (${dutyAssignments.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setTab(t.id);
              setNotice(null);
            }}
            className={[
              'min-h-[44px] px-4 py-2 rounded font-semibold text-sm border transition-colors',
              tab === t.id
                ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                : 'bg-white text-[#1e293b] border-[#94a3b8] hover:bg-[#f1f5f9]',
            ].join(' ')}
          >
            {t.label}
          </button>
        ))}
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

      {/* TAB 1: TỔ TRƯỞNG & THÀNH VIÊN TỔ */}
      {tab === 'groups' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="ds-card overflow-hidden">
            <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
              Bổ nhiệm Tổ trưởng chuyên môn (mỗi tổ 1 TTCM)
            </div>
            <div className="divide-y divide-[#cbd5e1]">
              {groups.map((g) => (
                <div key={g.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="font-semibold text-sm">{g.name}</div>
                  <select
                    aria-label={`Chọn tổ trưởng cho ${g.name}`}
                    value={g.headTeacher?.id ?? ''}
                    disabled={saving}
                    onChange={(e) =>
                      void runAction(async () => {
                        await apiRequest(`/api/assignments/subject-groups/${g.id}/head`, {
                          method: 'POST',
                          body: JSON.stringify({ headTeacherId: e.target.value || null }),
                        });
                      }, `Đã cập nhật Tổ trưởng cho ${g.name}.`)
                    }
                    className="ds-input sm:w-64"
                  >
                    <option value="">-- Chưa bổ nhiệm --</option>
                    {staff.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.fullName} ({ROLE_LABELS[u.role]})
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>

          <div className="ds-card overflow-hidden">
            <div className="bg-[#0f766e] text-white px-4 py-2.5 font-bold text-sm flex flex-wrap items-center justify-between gap-2">
              <span>Phân tổ cho giáo viên ({staff.length} nhân sự)</span>
              <button
                type="button"
                disabled={saving || !selectedYearId}
                onClick={() =>
                  void runAction(async () => {
                    const res = await apiRequest<{ updatedCount: number }>(
                      `/api/assignments/years/${selectedYearId}/auto-assign-groups`,
                      { method: 'POST' },
                    );
                    if (res.updatedCount === 0) {
                      throw new Error('Chưa có môn học nào được gán vào Tổ chuyên môn (hãy gán môn vào tổ ở mục Thiết lập → Tổ & Môn trước).');
                    }
                  }, 'Đã tự động xếp tổ chuyên môn cho giáo viên theo môn giảng dạy.')
                }
                className="px-2.5 py-1 rounded bg-white text-[#0f766e] text-xs font-bold hover:bg-[#f0fdfa]"
              >
                Tự động xếp tổ theo môn dạy
              </button>
            </div>
            <div className="divide-y divide-[#cbd5e1] max-h-[460px] overflow-y-auto">
              {staff.map((u) => (
                <div key={u.id} className="px-4 py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{u.fullName}</div>
                    <div className="text-xs text-[#475569]">{ROLE_LABELS[u.role]}</div>
                  </div>
                  <select
                    aria-label={`Chọn tổ cho ${u.fullName}`}
                    value={u.subjectGroupId ?? ''}
                    disabled={saving}
                    onChange={(e) =>
                      void runAction(async () => {
                        await apiRequest(`/api/assignments/staff/${u.id}/group`, {
                          method: 'POST',
                          body: JSON.stringify({ subjectGroupId: e.target.value || null }),
                        });
                      }, `Đã xếp tổ cho ${u.fullName}.`)
                    }
                    className="ds-input w-52"
                  >
                    <option value="">-- Chưa xếp tổ --</option>
                    {groups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: GIẢNG DẠY & GVCN */}
      {tab === 'teaching' && (
        <div className="space-y-5">
          {/* KHỐI NHẬP MA TRẬN EXCEL (NHANH CHO TOÀN TRƯỜNG) */}
          <div className="ds-card overflow-hidden">
            <div className="bg-[#0f766e] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold text-sm">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Nhập hàng loạt bằng Excel Ma trận (Hàng = Giáo viên · Cột = Các lớp · Đánh dấu x)</span>
              </div>
              {selectedYearId && (
                <a
                  href={`/api/assignments/years/${selectedYearId}/matrix-template`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-white text-[#0f766e] font-bold text-xs hover:bg-[#f0fdfa]"
                >
                  <Download className="w-4 h-4" />
                  <span>Tải file Excel mẫu ma trận (đánh dấu x)</span>
                </a>
              )}
            </div>
            <div className="p-4 space-y-3">
              <p className="text-xs text-[#334155]">
                Hệ thống tự sinh bảng ma trận gồm đủ Giáo viên (theo hàng) và toàn bộ Lớp (theo cột). Giáo viên dạy lớp nào chỉ cần gõ chữ <code className="bg-[#f1f5f9] px-1 rounded">x</code> vào ô giao nhau — không cần nhập số tiết, hệ thống sẽ tự đồng bộ số tiết chuẩn khi tải TKB.
              </p>
              <div className="flex flex-wrap items-center gap-3">
                <label className="ds-btn-secondary cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>{matrixLoading ? 'Đang đọc tệp...' : 'Chọn tệp Excel ma trận (.xlsx)'}</span>
                  <input
                    type="file"
                    accept=".xlsx"
                    disabled={matrixLoading || !selectedYearId}
                    onChange={handleMatrixSelect}
                    className="hidden"
                  />
                </label>
                {matrixFile && <span className="text-sm font-semibold text-[#0f172a]">{matrixFile.name}</span>}
                {matrixPreview && (
                  <button
                    type="button"
                    disabled={matrixLoading}
                    onClick={handleMatrixApply}
                    className="ds-btn-primary"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Áp dụng ngay ({matrixPreview.teachingCount} giảng dạy · {matrixPreview.homeroomCount} GVCN)</span>
                  </button>
                )}
              </div>

              {matrixPreview && (
                <div className="border border-[#94a3b8] rounded p-3 bg-[#f8fafc] space-y-2">
                  <div className="flex flex-wrap gap-4 text-sm font-semibold">
                    <span className="text-[#065f46]">Hợp lệ: {matrixPreview.teachingCount} phân công giảng dạy</span>
                    <span className="text-[#1e3a8a]">GVCN: {matrixPreview.homeroomCount} lớp</span>
                    {matrixPreview.warningCount > 0 && (
                      <span className="text-[#9f1239]">Cảnh báo: {matrixPreview.warningCount}</span>
                    )}
                  </div>
                  {matrixPreview.warnings.length > 0 && (
                    <ul className="text-xs text-[#9f1239] list-disc pl-5 space-y-0.5 max-h-32 overflow-y-auto">
                      {matrixPreview.warnings.map((w, i) => (
                        <li key={i}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <form onSubmit={handleAddTeaching} className="lg:col-span-6 ds-card overflow-hidden">
              <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
                Thêm / chỉnh lẻ phân công giảng dạy
              </div>
              <div className="p-4 space-y-3">
                <SearchableSelect
                  options={staffOptions}
                  value={teacherId}
                  onChange={setTeacherId}
                  placeholder="-- Chọn giáo viên --"
                  searchPlaceholder="Gõ tên giáo viên hoặc tổ..."
                  required
                />
                <div className="grid grid-cols-2 gap-3">
                  <SearchableSelect
                    options={classOptions}
                    value={classId}
                    onChange={setClassId}
                    placeholder="-- Chọn lớp --"
                    searchPlaceholder="Gõ tên lớp (VD: 10A1)..."
                    required
                  />
                  <SearchableSelect
                    options={subjectOptions}
                    value={subjectId}
                    onChange={setSubjectId}
                    placeholder="-- Chọn môn --"
                    searchPlaceholder="Gõ tên môn học..."
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Số tiết/tuần</label>
                    <input type="number" min={1} max={20} value={periodsPerWeek} onChange={(e) => setPeriodsPerWeek(Number(e.target.value))} className="ds-input" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Hiệu lực từ (dd/mm/yyyy)</label>
                    <DateInputVi value={effectiveFrom} onChange={setEffectiveFrom} />
                  </div>
                </div>
                <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                  <Plus className="w-4 h-4" />
                  <span>Lưu phân công</span>
                </button>
              </div>
            </form>

            <div className="lg:col-span-6 ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-3 font-bold text-sm">
                Giáo viên chủ nhiệm ({classes.length} lớp)
              </div>
              <div className="divide-y divide-[#cbd5e1] max-h-[268px] overflow-y-auto">
                {classes.map((c) => (
                  <div key={c.id} className="px-4 py-2 flex items-center justify-between gap-2">
                    <span className="font-bold text-sm">{c.name}</span>
                    <SearchableSelect
                      ariaLabel={`Chọn GVCN lớp ${c.name}`}
                      options={staffOptions}
                      value={c.homeroomTeacherId ?? ''}
                      disabled={saving}
                      emptyOptionLabel="-- Chưa chọn GVCN --"
                      searchPlaceholder="Gõ tên GVCN..."
                      compact
                      className="w-64"
                      onChange={(val) =>
                        void runAction(async () => {
                          await apiRequest(`/api/assignments/classes/${c.id}/homeroom`, {
                            method: 'POST',
                            body: JSON.stringify({ homeroomTeacherId: val || null }),
                          });
                        }, `Đã cập nhật GVCN lớp ${c.name}.`)
                      }
                    />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* MA TRẬN PHÂN CÔNG GIẢNG DẠY TOÀN TRƯỜNG (LỌC KHỐI / LỚP / MÔN / GV) */}
          <div className="ds-card overflow-hidden">
            <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="font-bold text-sm">
                Ma trận phân công giảng dạy ({filteredTeachings.length}/{teachings.length} phân công)
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {[
                  { id: 'subject_class' as const, label: 'Ma trận Môn × Lớp' },
                  { id: 'teacher_class' as const, label: 'Ma trận GV × Lớp' },
                  { id: 'list' as const, label: 'Danh sách chi tiết' },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setAssignViewMode(m.id)}
                    className={[
                      'px-3 py-1 rounded text-xs font-semibold transition-colors',
                      assignViewMode === m.id
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-[#334155] text-[#e2e8f0] hover:bg-[#475569]',
                    ].join(' ')}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Thanh bộ lọc Khối / Lớp / Môn / Giáo viên */}
            <div className="px-4 py-3 bg-[#f8fafc] border-b border-[#cbd5e1] flex flex-wrap items-center gap-2.5">
              <div className="inline-flex rounded border border-[#cbd5e1] overflow-hidden bg-white">
                {(['ALL', '10', '11', '12'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => {
                      setAssignGradeFilter(g);
                      setAssignClassFilter('');
                    }}
                    className={[
                      'px-2.5 py-1.5 text-xs font-semibold transition-colors',
                      assignGradeFilter === g
                        ? 'bg-[#1e3a8a] text-white'
                        : 'text-[#334155] hover:bg-[#f1f5f9]',
                    ].join(' ')}
                  >
                    {g === 'ALL' ? 'Toàn trường' : `Khối ${g}`}
                  </button>
                ))}
              </div>

              <select
                aria-label="Lọc theo lớp"
                value={assignClassFilter}
                onChange={(e) => setAssignClassFilter(e.target.value)}
                className="ds-input w-36 py-1.5 text-xs"
              >
                <option value="">Tất cả lớp</option>
                {classes
                  .filter((c) => assignGradeFilter === 'ALL' || String(c.gradeLevel) === assignGradeFilter)
                  .map((c) => (
                    <option key={c.id} value={c.id}>Lớp {c.name}</option>
                  ))}
              </select>

              <select
                aria-label="Lọc theo môn học"
                value={assignSubjectFilter}
                onChange={(e) => setAssignSubjectFilter(e.target.value)}
                className="ds-input w-48 py-1.5 text-xs"
              >
                <option value="">Tất cả môn học</option>
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>

              <div className="relative flex-1 min-w-[180px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={assignTeacherSearch}
                  onChange={(e) => setAssignTeacherSearch(e.target.value)}
                  placeholder="Tìm theo tên giáo viên..."
                  style={{ paddingLeft: '2rem' }}
                  className="ds-input py-1.5 text-xs"
                />
              </div>

              {(assignGradeFilter !== 'ALL' || assignClassFilter || assignSubjectFilter || assignTeacherSearch) && (
                <button
                  type="button"
                  onClick={() => {
                    setAssignGradeFilter('ALL');
                    setAssignClassFilter('');
                    setAssignSubjectFilter('');
                    setAssignTeacherSearch('');
                  }}
                  className="text-xs font-semibold text-[#9f1239] hover:underline inline-flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Xóa lọc</span>
                </button>
              )}
            </div>

            {filteredTeachings.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#475569]">
                Không có phân công giảng dạy nào khớp với bộ lọc hiện tại.
              </div>
            ) : assignViewMode === 'subject_class' ? (() => {
              const subjIdsInUse = new Set(filteredTeachings.map((x) => x.subject.id));
              const matrixSubjects = subjects.filter((s) => subjIdsInUse.has(s.id));
              const cellMap = new Map<string, TeachingAssignment[]>();
              filteredTeachings.forEach((item) => {
                const k = `${item.subject.id}:${item.class.id}`;
                const arr = cellMap.get(k) ?? [];
                arr.push(item);
                cellMap.set(k, arr);
              });

              return (
                <div className="overflow-x-auto max-h-[600px]">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-[#f1f5f9] sticky top-0 z-20">
                      <tr>
                        <th className="sticky left-0 z-30 bg-[#e2e8f0] border border-[#cbd5e1] px-3 py-2 text-left font-bold text-[#0f172a] min-w-[165px]">
                          Môn học ({matrixSubjects.length})
                        </th>
                        {filteredClassesForMatrix.map((c) => {
                          const totalCls = filteredTeachings
                            .filter((x) => x.class.id === c.id)
                            .reduce((sum, x) => sum + x.periodsPerWeek, 0);
                          return (
                            <th key={c.id} className="border border-[#cbd5e1] px-2 py-2 text-center font-bold text-[#0f172a] min-w-[92px]">
                              <div>{c.name}</div>
                              <div className="text-[10px] font-mono font-normal text-[#475569]">{totalCls}t</div>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixSubjects.map((s) => (
                        <tr key={s.id} className="hover:bg-[#f8fafc]">
                          <td className="sticky left-0 z-10 bg-white border border-[#cbd5e1] px-3 py-2 font-semibold text-[#0f172a]">
                            {s.name}
                          </td>
                          {filteredClassesForMatrix.map((c) => {
                            const items = cellMap.get(`${s.id}:${c.id}`) ?? [];
                            return (
                              <td key={c.id} className="border border-[#e2e8f0] px-1.5 py-1.5 text-center align-middle">
                                {items.length === 0 ? (
                                  <span className="text-[#cbd5e1]">—</span>
                                ) : (
                                  <div className="space-y-1">
                                    {items.map((it) => (
                                      <div
                                        key={it.id}
                                        title={`${it.teacher.fullName} · ${s.name} · Lớp ${c.name} (${it.periodsPerWeek} tiết/tuần)`}
                                        className="group relative rounded bg-[#eff6ff] border border-[#bfdbfe] px-1.5 py-1 leading-tight"
                                      >
                                        <div className="font-semibold text-[#1e3a8a] truncate">
                                          {shortTeacherName(it.teacher.fullName)}
                                        </div>
                                        <div className="text-[10px] font-mono text-[#475569]">{it.periodsPerWeek}t</div>
                                        <button
                                          type="button"
                                          title={`Gỡ phân công ${it.teacher.fullName} dạy ${s.name} lớp ${c.name}`}
                                          onClick={() => {
                                            if (!window.confirm(`Gỡ phân công ${it.teacher.fullName} dạy ${s.name} lớp ${c.name}?`)) return;
                                            void runAction(async () => {
                                              await apiRequest(`/api/assignments/teaching/${it.id}`, { method: 'DELETE' });
                                            }, 'Đã gỡ phân công.');
                                          }}
                                          className="hidden group-hover:flex absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#9f1239] text-white items-center justify-center"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })() : assignViewMode === 'teacher_class' ? (() => {
              const teacherMap = new Map<string, { id: string; fullName: string; total: number }>();
              const cellMap = new Map<string, TeachingAssignment[]>();
              filteredTeachings.forEach((item) => {
                const cur = teacherMap.get(item.teacher.id) ?? {
                  id: item.teacher.id,
                  fullName: item.teacher.fullName,
                  total: 0,
                };
                cur.total += item.periodsPerWeek;
                teacherMap.set(item.teacher.id, cur);
                const k = `${item.teacher.id}:${item.class.id}`;
                const arr = cellMap.get(k) ?? [];
                arr.push(item);
                cellMap.set(k, arr);
              });
              const matrixTeachers = Array.from(teacherMap.values()).sort((a, b) =>
                a.fullName.localeCompare(b.fullName, 'vi'),
              );

              return (
                <div className="overflow-x-auto max-h-[600px]">
                  <table className="w-full text-xs border-collapse">
                    <thead className="bg-[#f1f5f9] sticky top-0 z-20">
                      <tr>
                        <th className="sticky left-0 z-30 bg-[#e2e8f0] border border-[#cbd5e1] px-3 py-2 text-left font-bold text-[#0f172a] min-w-[180px]">
                          Giáo viên ({matrixTeachers.length})
                        </th>
                        <th className="border border-[#cbd5e1] px-2 py-2 text-center font-bold text-[#0f766e] min-w-[58px]">
                          Tổng
                        </th>
                        {filteredClassesForMatrix.map((c) => (
                          <th key={c.id} className="border border-[#cbd5e1] px-2 py-2 text-center font-bold text-[#0f172a] min-w-[88px]">
                            {c.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {matrixTeachers.map((tr) => (
                        <tr key={tr.id} className="hover:bg-[#f8fafc]">
                          <td className="sticky left-0 z-10 bg-white border border-[#cbd5e1] px-3 py-2 font-semibold text-[#0f172a]">
                            {tr.fullName}
                          </td>
                          <td className="border border-[#e2e8f0] px-2 py-1.5 text-center font-mono font-bold text-[#0f766e] bg-[#f0fdfa]">
                            {tr.total}t
                          </td>
                          {filteredClassesForMatrix.map((c) => {
                            const items = cellMap.get(`${tr.id}:${c.id}`) ?? [];
                            return (
                              <td key={c.id} className="border border-[#e2e8f0] px-1.5 py-1.5 text-center align-middle">
                                {items.length === 0 ? (
                                  <span className="text-[#cbd5e1]">—</span>
                                ) : (
                                  <div className="space-y-1">
                                    {items.map((it) => (
                                      <div
                                        key={it.id}
                                        title={`${tr.fullName} · ${it.subject.name} · Lớp ${c.name} (${it.periodsPerWeek} tiết/tuần)`}
                                        className="group relative rounded bg-[#ecfdf5] border border-[#a7f3d0] px-1.5 py-1 leading-tight"
                                      >
                                        <div className="font-semibold text-[#065f46] truncate">{it.subject.name}</div>
                                        <div className="text-[10px] font-mono text-[#475569]">{it.periodsPerWeek}t</div>
                                        <button
                                          type="button"
                                          title={`Gỡ phân công ${it.subject.name} lớp ${c.name}`}
                                          onClick={() => {
                                            if (!window.confirm(`Gỡ phân công ${tr.fullName} dạy ${it.subject.name} lớp ${c.name}?`)) return;
                                            void runAction(async () => {
                                              await apiRequest(`/api/assignments/teaching/${it.id}`, { method: 'DELETE' });
                                            }, 'Đã gỡ phân công.');
                                          }}
                                          className="hidden group-hover:flex absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-[#9f1239] text-white items-center justify-center"
                                        >
                                          <X className="w-2.5 h-2.5" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })() : (
              <div className="overflow-x-auto max-h-[540px]">
                <table className="w-full text-sm text-left">
                  <thead className="bg-[#f1f5f9] border-b border-[#94a3b8] sticky top-0">
                    <tr>
                      <th className="px-3 py-2">Lớp</th>
                      <th className="px-3 py-2">Môn</th>
                      <th className="px-3 py-2">Giáo viên</th>
                      <th className="px-3 py-2">Tiết/tuần</th>
                      <th className="px-3 py-2 w-12"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#cbd5e1]">
                    {filteredTeachings.map((item) => (
                      <tr key={item.id} className="hover:bg-[#f8fafc]">
                        <td className="px-3 py-2 font-bold">{item.class.name}</td>
                        <td className="px-3 py-2">{item.subject.name}</td>
                        <td className="px-3 py-2 font-medium">{item.teacher.fullName}</td>
                        <td className="px-3 py-2 font-mono">{item.periodsPerWeek}</td>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() =>
                              void runAction(async () => {
                                await apiRequest(`/api/assignments/teaching/${item.id}`, { method: 'DELETE' });
                              }, 'Đã gỡ phân công.')
                            }
                            className="text-[#9f1239] hover:text-[#881337] p-1"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: KIÊM NHIỆM TÍNH TIẾT & ĐẦU MỐI ĐIỀU PHỐI GDĐP / HĐTN-HN */}
      {tab === 'duties' && (() => {
        const regularDuties = dutyAssignments.filter((da) => !da.duty.isCoordinatorRole);
        const coordinatorRoles = dutyAssignments.filter((da) => da.duty.isCoordinatorRole);
        return (
          <div className="space-y-5">
            {/* PHẦN A: ĐẦU MỐI ĐIỀU PHỐI GDĐP & HĐTN-HN (0 TIẾT/TUẦN — QUYỀN QUẢN LÝ & XÁC NHẬN) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleAddCoordinator} className="lg:col-span-5 ds-card overflow-hidden">
                <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm">
                  Chỉ định Đầu mối Điều phối GDĐP / HĐTN-HN (0 tiết/tuần)
                </div>
                <div className="p-4 space-y-3">
                  <p className="text-xs text-[#475569] bg-[#f0fdfa] border border-[#99f6e4] rounded px-3 py-2">
                    Đây là <strong>quyền đầu mối nghiệp vụ</strong> để giao nhiệm vụ và xác nhận hoạt động GDĐP / HĐTN-HN toàn trường — <strong>không cộng/giảm tiết kiêm nhiệm</strong>.
                  </p>
                  <select value={coordProg} onChange={(e) => setCoordProg(e.target.value as 'GDDP' | 'HDTN_HN')} className="ds-input">
                    <option value="GDDP">Đầu mối Điều phối Giáo dục địa phương (GDĐP)</option>
                    <option value="HDTN_HN">Đầu mối Điều phối HĐTN - Hướng nghiệp (HĐTN-HN)</option>
                  </select>
                  <SearchableSelect
                    options={staffOptions}
                    value={coordUserId}
                    onChange={setCoordUserId}
                    placeholder="-- Chọn giáo viên phụ trách đầu mối --"
                    searchPlaceholder="Gõ tên giáo viên..."
                    required
                  />
                  <input
                    value={coordScope}
                    onChange={(e) => setCoordScope(e.target.value)}
                    placeholder="Phạm vi (VD: Toàn trường / Khối 10-12)"
                    className="ds-input"
                  />
                  <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                    <Plus className="w-4 h-4" />
                    <span>Chỉ định đầu mối điều phối</span>
                  </button>
                </div>
              </form>

              <div className="lg:col-span-7 ds-card overflow-hidden">
                <div className="bg-[#134e4a] text-white px-4 py-3 font-bold text-sm">
                  Đầu mối Điều phối GDĐP &amp; HĐTN-HN đang hoạt động ({coordinatorRoles.length})
                </div>
                <div className="divide-y divide-[#cbd5e1]">
                  {coordinatorRoles.length === 0 ? (
                    <div className="p-6 text-center text-sm text-[#475569]">
                      Chưa chỉ định đầu mối điều phối GDĐP / HĐTN-HN (hiện chỉ BGH quản lý và xác nhận).
                    </div>
                  ) : (
                    coordinatorRoles.map((da) => (
                      <div key={da.id} className="px-4 py-3 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm flex items-center gap-2 flex-wrap">
                            <span>{da.user.fullName}</span>
                            <span className="text-xs px-2 py-0.5 rounded bg-[#ccfbf1] text-[#115e59] font-semibold">
                              {da.duty.name}
                            </span>
                          </div>
                          <div className="text-xs text-[#475569] mt-0.5">
                            Đầu mối quản lý &amp; xác nhận (0 tiết kiêm nhiệm)
                            {da.scopeNote ? ` · ${da.scopeNote}` : ''}
                          </div>
                        </div>
                        <button
                          type="button"
                          title="Gỡ quyền đầu mối"
                          onClick={() =>
                            void runAction(async () => {
                              await apiRequest(`/api/assignments/duties/${da.id}`, { method: 'DELETE' });
                            }, 'Đã gỡ quyền đầu mối điều phối.')
                          }
                          className="text-[#9f1239] p-2 hover:bg-[#fff1f2] rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* PHẦN B: PHÂN CÔNG KIÊM NHIỆM TÍNH TIẾT (GVCN, TTCM, TPCM, ...) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <form onSubmit={handleAddDuty} className="lg:col-span-5 ds-card overflow-hidden">
                <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
                  Giao nhiệm vụ kiêm nhiệm tính tiết
                </div>
                <div className="p-4 space-y-3">
                  <SearchableSelect
                    options={staffOptions}
                    value={dutyUserId}
                    onChange={setDutyUserId}
                    placeholder="-- Chọn giáo viên / nhân sự --"
                    searchPlaceholder="Gõ tên giáo viên..."
                    required
                  />
                  <SearchableSelect
                    options={dutyOptions}
                    value={dutyId}
                    onChange={setDutyId}
                    placeholder="-- Chọn chức danh kiêm nhiệm --"
                    searchPlaceholder="Gõ tên chức danh..."
                    required
                  />
                  <input
                    value={dutyScope}
                    onChange={(e) => setDutyScope(e.target.value)}
                    placeholder="Ghi chú (VD: Chủ nhiệm 10A1 / Thư ký Hội đồng)"
                    className="ds-input"
                  />
                  <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                    <Plus className="w-4 h-4" />
                    <span>Lưu kiêm nhiệm tính tiết</span>
                  </button>
                </div>
              </form>

              <div className="lg:col-span-7 ds-card overflow-hidden">
                <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-sm">
                    Danh sách kiêm nhiệm tính tiết ({regularDuties.filter((da) => matchesVi(dutySearch, da.user.fullName, da.duty.name, da.scopeNote)).length}
                    {dutySearch.trim() ? ` / ${regularDuties.length}` : ''})
                  </span>
                  <div className="relative w-56">
                    <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={dutySearch}
                      onChange={(e) => setDutySearch(e.target.value)}
                      placeholder="Tìm GV, chức danh, ghi chú..."
                      className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                    />
                  </div>
                </div>
                <div className="divide-y divide-[#cbd5e1]">
                  {regularDuties.filter((da) => matchesVi(dutySearch, da.user.fullName, da.duty.name, da.scopeNote)).length === 0 ? (
                    <div className="p-6 text-center text-sm text-[#475569]">Không có phân công kiêm nhiệm phù hợp.</div>
                  ) : (
                    regularDuties.filter((da) => matchesVi(dutySearch, da.user.fullName, da.duty.name, da.scopeNote)).map((da) => (
                      <div key={da.id} className="px-4 py-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-sm flex flex-wrap items-center gap-1.5">
                              <span>{da.user.fullName} — <span className="text-[#1e3a8a]">{da.duty.name}</span></span>
                              {da.effectiveTo && (
                                <span className="text-[11px] font-bold px-2 py-0.5 rounded bg-[#fef3c7] text-[#78350f]">
                                  Kết thúc: {formatDateVi(da.effectiveTo)}
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-[#475569]">
                              {da.calculationMode === 'PERCENT_OF_QUOTA' ? (
                                <span className="font-semibold text-[#6d28d9]">
                                  {da.percentOfQuota ?? 0}% ĐM (+
                                  {Number((da.effectiveReducedPeriods ?? 0).toFixed(2)).toString().replace('.', ',')} tiết/tuần)
                                </span>
                              ) : (
                                <>+{da.duty.reducedPeriodsPerWeek} tiết/tuần</>
                              )}{' '}
                              · Hiệu lực từ {formatDateVi(da.effectiveFrom)}
                              {da.scopeNote ? ` · ${da.scopeNote}` : ''}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {da.effectiveTo ? (
                              <button
                                type="button"
                                onClick={() =>
                                  void runAction(async () => {
                                    await apiRequest(`/api/assignments/duties/${da.id}/end`, {
                                      method: 'PATCH',
                                      body: JSON.stringify({ effectiveTo: null }),
                                    });
                                  }, 'Đã mở lại hiệu lực kiêm nhiệm.')
                                }
                                className="text-xs font-semibold px-2 py-1 rounded border border-[#0f766e] text-[#0f766e] hover:bg-[#f0fdfa]"
                              >
                                Mở lại
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEndingDutyId(da.id);
                                  setEndingDutyDate(todayVnIso());
                                }}
                                title="Giữ nguyên số tiết các tuần cũ, chỉ ngừng tính từ sau ngày chốt"
                                className="text-xs font-semibold px-2 py-1 rounded border border-[#b45309] text-[#78350f] hover:bg-[#fffbeb]"
                              >
                                Chốt kết thúc
                              </button>
                            )}
                            <button
                              type="button"
                              title="Xóa hẳn bản ghi (chỉ dùng khi nhập nhầm)"
                              onClick={() =>
                                void runAction(async () => {
                                  await apiRequest(`/api/assignments/duties/${da.id}`, { method: 'DELETE' });
                                }, 'Đã xóa phân công kiêm nhiệm.')
                              }
                              className="text-[#9f1239] p-2 hover:bg-[#fff1f2] rounded"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        {endingDutyId === da.id && (
                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#e2e8f0] bg-[#fffbeb] p-2 rounded">
                            <span className="text-xs font-semibold text-[#78350f]">Hiệu lực đến hết ngày:</span>
                            <div className="w-40">
                              <DateInputVi value={endingDutyDate} onChange={setEndingDutyDate} />
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void runAction(async () => {
                                  await apiRequest(`/api/assignments/duties/${da.id}/end`, {
                                    method: 'PATCH',
                                    body: JSON.stringify({ effectiveTo: endingDutyDate }),
                                  });
                                  setEndingDutyId(null);
                                }, 'Đã chốt ngày kết thúc kiêm nhiệm (giữ nguyên lịch sử các tuần trước).')
                              }
                              className="text-xs font-bold px-2.5 py-1.5 rounded bg-[#b45309] text-white hover:bg-[#92400e]"
                            >
                              Lưu ngày chốt
                            </button>
                            <button
                              type="button"
                              onClick={() => setEndingDutyId(null)}
                              className="text-xs text-[#475569] hover:underline px-1"
                            >
                              Hủy
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
