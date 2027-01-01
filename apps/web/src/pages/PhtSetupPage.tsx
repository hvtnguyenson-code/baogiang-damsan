import React, { useEffect, useState, useCallback } from 'react';
import { formatDateVi, todayVnIso } from '../lib/date';
import { DateInputVi } from '../components/DateInputVi';
import { Calendar, Plus, Trash2, Search, CheckCircle2, AlertCircle, Save } from 'lucide-react';
import { apiRequest, ApiError } from '../lib/api';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';
import { useAuth } from '../context/AuthContext';
import { ROLE_LABELS } from '../lib/roles';
import type { UserRole } from '../types';

type SubTab = 'years' | 'classes' | 'catalogs' | 'slots' | 'workload';

interface AcademicWeek {
  id: string;
  semester: number;
  weekNumber: number;
  displayCode?: string;
  isNoQuota?: boolean;
  cleanNote?: string | null;
  startDate: string;
  endDate: string;
  isHoliday?: boolean;
  note: string | null;
}

function getWeekCode(w: { weekNumber: number; displayCode?: string }): string {
  return w.displayCode ?? String(w.weekNumber);
}

interface SchoolClass {
  id: string;
  name: string;
  gradeLevel: number;
}

interface SubjectGroup {
  id: string;
  name: string;
  headTeacher: { fullName: string } | null;
  _count: { members: number; subjects: number };
}

interface Subject {
  id: string;
  name: string;
  shortName: string | null;
  subjectGroup: { id: string; name: string } | null;
}

interface DutyCatalog {
  id: string;
  name: string;
  reducedPeriodsPerWeek: number;
  calculationMode?: 'FIXED_PERIODS' | 'PERCENT_OF_QUOTA';
  percentOfQuota?: number | null;
  isCoordinatorRole: boolean;
}

interface TimeSlot {
  id: string;
  dayOfWeek: number;
  shift: 'MORNING' | 'AFTERNOON';
  periodNumber: number;
  startTime: string;
  endTime: string;
}

interface WorkloadRule {
  id: string;
  role: UserRole;
  standardPeriods: number;
  gddpCoefficient: number;
  hdtnCoefficient: number;
  effectiveFrom: string;
  note: string | null;
}

export function PhtSetupPage() {
  const { years, selectedYearId, selectedYear, refreshYears } = useWorkingYear();
  const { user } = useAuth();
  const canSyncYearStart =
    user?.role === 'ADMIN' || user?.role === 'PRINCIPAL' || user?.role === 'DEPUTY_PRINCIPAL';
  const [tab, setTab] = useState<SubTab>('years');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [weeks, setWeeks] = useState<AcademicWeek[]>([]);
  const [classes, setClasses] = useState<SchoolClass[]>([]);
  const [subjectGroups, setSubjectGroups] = useState<SubjectGroup[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [duties, setDuties] = useState<DutyCatalog[]>([]);
  const [timeSlots, setTimeSlots] = useState<TimeSlot[]>([]);
  const [rules, setRules] = useState<WorkloadRule[]>([]);

  // Form tạo năm học mới
  const [yearName, setYearName] = useState('2027-2028');
  const [yearStart, setYearStart] = useState('2027-09-05');
  const [yearEnd, setYearEnd] = useState('2028-05-31');

  // Form tự sinh tuần học
  const [firstMonday, setFirstMonday] = useState('2026-09-07');
  const [hk1Weeks, setHk1Weeks] = useState(18);
  const [hk2Weeks, setHk2Weeks] = useState(17);
  const [holidayStart, setHolidayStart] = useState('');
  const [holidayEnd, setHolidayEnd] = useState('');

  // Form tạo lớp hàng loạt
  const [classNamesText, setClassNamesText] = useState('10A1, 10A2, 10A3, 11A1, 11A2, 12A1, 12A2');

  // Form thêm Tổ / Môn
  const [newGroupName, setNewGroupName] = useState('');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [newSubjectShort, setNewSubjectShort] = useState('');
  const [newSubjectGroupId, setNewSubjectGroupId] = useState('');
  const [classSearch, setClassSearch] = useState('');
  const [subjectSearch, setSubjectSearch] = useState('');

  // Form cập nhật khung tiết hàng loạt
  const [slotShift, setSlotShift] = useState<'MORNING' | 'AFTERNOON'>('MORNING');
  const [slotPeriod, setSlotPeriod] = useState(1);
  const [slotStart, setSlotStart] = useState('07:00');
  const [slotEnd, setSlotEnd] = useState('07:45');
  const [slotDays, setSlotDays] = useState<number[]>([2, 3, 4, 5, 6, 7]);

  // Form kiêm nhiệm & định mức
  const [dutyName, setDutyName] = useState('');
  const [dutyReduced, setDutyReduced] = useState(2);
  const [dutyMode, setDutyMode] = useState<'FIXED_PERIODS' | 'PERCENT_OF_QUOTA'>('FIXED_PERIODS');
  const [dutyPercent, setDutyPercent] = useState(65);
  const [editingDutyId, setEditingDutyId] = useState<string | null>(null);
  
  const [ruleRole, setRuleRole] = useState<UserRole>('TEACHER');
  const [rulePeriods, setRulePeriods] = useState(17);
  const [ruleDate, setRuleDate] = useState(
    selectedYear?.startDate ? selectedYear.startDate.slice(0, 10) : todayVnIso(),
  );
  const [ruleNote, setRuleNote] = useState('');

  useEffect(() => {
    if (selectedYear?.startDate) {
      setRuleDate(selectedYear.startDate.slice(0, 10));
    }
  }, [selectedYear?.startDate]);

  // Hệ số quy đổi 2 mức GDĐP & HĐTN-HN
  const [gddpClassCoef, setGddpClassCoef] = useState(1.0);
  const [gddpGroupCoef, setGddpGroupCoef] = useState(1.5);
  const [hdtnClassCoef, setHdtnClassCoef] = useState(1.0);
  const [hdtnGroupCoef, setHdtnGroupCoef] = useState(1.5);

  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const cat = await apiRequest<{
        subjectGroups: SubjectGroup[];
        subjects: Subject[];
        duties: DutyCatalog[];
        timeSlots: TimeSlot[];
      }>('/api/setup/catalogs');
      setSubjectGroups(cat.subjectGroups);
      setSubjects(cat.subjects);
      setDuties(cat.duties);
      setTimeSlots(cat.timeSlots);

      if (selectedYearId) {
        const [wRes, cRes, rRes, coefRes] = await Promise.all([
          apiRequest<{ weeks: AcademicWeek[] }>(`/api/setup/years/${selectedYearId}/weeks`),
          apiRequest<{ classes: SchoolClass[] }>(`/api/setup/years/${selectedYearId}/classes`),
          apiRequest<{ rules: WorkloadRule[] }>(`/api/setup/years/${selectedYearId}/workload-rules`),
          apiRequest<{
            coefficients: {
              gddpClassCoef: number;
              gddpGroupCoef: number;
              hdtnClassCoef: number;
              hdtnGroupCoef: number;
            };
          }>(`/api/setup/years/${selectedYearId}/special-coefficients`),
        ]);
        setWeeks(wRes.weeks);
        setClasses(cRes.classes);
        setRules(rRes.rules);
        if (coefRes?.coefficients) {
          setGddpClassCoef(coefRes.coefficients.gddpClassCoef);
          setGddpGroupCoef(coefRes.coefficients.gddpGroupCoef);
          setHdtnClassCoef(coefRes.coefficients.hdtnClassCoef);
          setHdtnGroupCoef(coefRes.coefficients.hdtnGroupCoef);
        }
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được dữ liệu thiết lập.',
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

  const handleCreateYear = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await apiRequest('/api/setup/years', {
        method: 'POST',
        body: JSON.stringify({ name: yearName, startDate: yearStart, endDate: yearEnd, isCurrent: true }),
      });
      await refreshYears();
    }, `Đã tạo năm học ${yearName} và đặt làm năm học hiện hành.`);
  };

  // Modal chèn tuần nghỉ dài & chèn tuần đặc biệt A/B
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [holFromWeekId, setHolFromWeekId] = useState('');
  const [holWeeksCount, setHolWeeksCount] = useState(1);
  const [holReason, setHolReason] = useState('');

  const [showSpecialPairModal, setShowSpecialPairModal] = useState(false);
  const [spSourceWeekId, setSpSourceWeekId] = useState('');
  const [spInsertBeforeId, setSpInsertBeforeId] = useState('');
  const [spNote, setSpNote] = useState('');

  const handleInsertHolidayWeeks = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId || !holFromWeekId) return;
    void runAction(async () => {
      await apiRequest(`/api/setup/years/${selectedYearId}/weeks/insert-holiday`, {
        method: 'POST',
        body: JSON.stringify({
          fromWeekId: holFromWeekId,
          holidayWeeks: holWeeksCount,
          reason: holReason.trim() || undefined,
        }),
      });
      setShowHolidayModal(false);
      setHolReason('');
    }, `Đã chèn ${holWeeksCount} tuần nghỉ và đẩy lùi các tuần phía sau.`);
  };

  const handleInsertSpecialPair = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId || !spSourceWeekId) return;
    void runAction(async () => {
      const res = await apiRequest<{ codeA: string; codeB: string }>(
        `/api/setup/years/${selectedYearId}/weeks/insert-special-pair`,
        {
          method: 'POST',
          body: JSON.stringify({
            sourceWeekId: spSourceWeekId,
            insertBeforeWeekId: spInsertBeforeId || null,
            note: spNote.trim() || undefined,
          }),
        },
      );
      setShowSpecialPairModal(false);
      setSpNote('');
      setNotice({
        type: 'success',
        text: `Đã đánh dấu Tuần ${res.codeA} và chèn Tuần bổ sung ${res.codeB} (định mức 0).`,
      });
    }, 'Đã chèn tuần đặc biệt A/B thành công.');
  };

  const handleRemoveSpecialWeek = (w: AcademicWeek) => {
    if (!selectedYearId) return;
    const code = getWeekCode(w);
    if (!window.confirm(`Gỡ bỏ tuần đặc biệt ${code} và kéo lùi ngày các tuần phía sau lại 1 tuần?`)) return;
    void runAction(async () => {
      await apiRequest(`/api/setup/years/${selectedYearId}/weeks/${w.id}/remove-special`, {
        method: 'DELETE',
      });
    }, `Đã gỡ bỏ tuần bổ sung ${code} và khôi phục lịch tuần học.`);
  };

  const handleGenerateWeeks = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    if (weeks.length > 0 && !window.confirm('Thay thế toàn bộ lịch tuần hiện tại của năm học này?')) return;
    void runAction(async () => {
      await apiRequest(`/api/setup/years/${selectedYearId}/generate-weeks`, {
        method: 'POST',
        body: JSON.stringify({
          firstTeachingMonday: firstMonday,
          semester1Weeks: hk1Weeks,
          semester2Weeks: hk2Weeks,
          holidayStart: holidayStart || '',
          holidayEnd: holidayEnd || '',
        }),
      });
      await refreshYears();
    }, `Đã tự sinh ${hk1Weeks + hk2Weeks} tuần học cho năm học ${selectedYear?.name ?? ''}.`);
  };

  const handleBatchClasses = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    void runAction(async () => {
      await apiRequest(`/api/setup/years/${selectedYearId}/classes/batch`, {
        method: 'POST',
        body: JSON.stringify({ namesText: classNamesText }),
      });
      await refreshYears();
    }, `Đã cập nhật danh sách lớp cho năm học ${selectedYear?.name ?? ''}.`);
  };

  const handleCreateGroup = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await apiRequest('/api/setup/subject-groups', {
        method: 'POST',
        body: JSON.stringify({ name: newGroupName }),
      });
      setNewGroupName('');
    }, `Đã thêm tổ chuyên môn "${newGroupName}".`);
  };

  const handleCreateSubject = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await apiRequest('/api/setup/subjects', {
        method: 'POST',
        body: JSON.stringify({
          name: newSubjectName,
          shortName: newSubjectShort,
          subjectGroupId: newSubjectGroupId || null,
        }),
      });
      setNewSubjectName('');
      setNewSubjectShort('');
    }, `Đã thêm môn học "${newSubjectName}".`);
  };

  const handleSaveSlots = (e: React.FormEvent) => {
    e.preventDefault();
    void runAction(async () => {
      await apiRequest('/api/setup/time-slots/batch', {
        method: 'POST',
        body: JSON.stringify({
          days: slotDays,
          shift: slotShift,
          periodNumber: slotPeriod,
          startTime: slotStart,
          endTime: slotEnd,
        }),
      });
    }, `Đã lưu khung giờ ${slotShift === 'MORNING' ? 'Sáng' : 'Chiều'} tiết ${slotPeriod} (${slotStart}–${slotEnd}).`);
  };

  const handleCreateDuty = (e: React.FormEvent) => {
    e.preventDefault();
    const isPercent = dutyMode === 'PERCENT_OF_QUOTA';
    const payload = {
      name: dutyName,
      calculationMode: dutyMode,
      reducedPeriodsPerWeek: isPercent ? 0 : Number(dutyReduced),
      percentOfQuota: isPercent ? Number(dutyPercent) : null,
      isCoordinatorRole: false,
    };
    const isEditing = Boolean(editingDutyId);
    void runAction(async () => {
      if (editingDutyId) {
        await apiRequest(`/api/setup/duties/${editingDutyId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/setup/duties', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setDutyName('');
      setDutyMode('FIXED_PERIODS');
      setDutyReduced(2);
      setDutyPercent(65);
      setEditingDutyId(null);
    }, isEditing ? `Đã cập nhật kiêm nhiệm "${dutyName}".` : `Đã thêm danh mục kiêm nhiệm "${dutyName}".`);
  };

  const handleSaveRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    void runAction(async () => {
      await apiRequest(`/api/setup/years/${selectedYearId}/workload-rules`, {
        method: 'POST',
        body: JSON.stringify({
          role: ruleRole,
          standardPeriods: rulePeriods,
          gddpCoefficient: 1,
          hdtnCoefficient: 1,
          effectiveFrom: ruleDate,
          note: ruleNote,
        }),
      });
      setRuleNote('');
    }, `Đã lưu định mức ${ROLE_LABELS[ruleRole]} (${rulePeriods} tiết/tuần) áp dụng ngay.`);
  };

  const handleSaveSpecialCoefs = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedYearId) return;
    setSaving(true);
    setNotice(null);
    void (async () => {
      try {
        const res = await apiRequest<{
          coefficients: {
            gddpClassCoef: number;
            gddpGroupCoef: number;
            hdtnClassCoef: number;
            hdtnGroupCoef: number;
          };
          recalculatedCount?: number;
        }>(`/api/setup/years/${selectedYearId}/special-coefficients`, {
          method: 'PUT',
          body: JSON.stringify({
            gddpClassCoef: Number(gddpClassCoef),
            gddpGroupCoef: Number(gddpGroupCoef),
            hdtnClassCoef: Number(hdtnClassCoef),
            hdtnGroupCoef: Number(hdtnGroupCoef),
          }),
        });
        setGddpClassCoef(res.coefficients.gddpClassCoef);
        setGddpGroupCoef(res.coefficients.gddpGroupCoef);
        setHdtnClassCoef(res.coefficients.hdtnClassCoef);
        setHdtnGroupCoef(res.coefficients.hdtnGroupCoef);
        const count = res.recalculatedCount ?? 0;
        setNotice({
          type: 'success',
          text:
            count > 0
              ? `Đã lưu hệ số quy đổi và tự động tính lại ${count} bản ghi GDĐP/HĐTN-HN.`
              : `Đã lưu hệ số quy đổi GDĐP & HĐTN-HN cho năm học ${selectedYear?.name ?? ''}.`,
        });
        await loadAll();
      } catch (err) {
        setNotice({
          type: 'error',
          text: err instanceof ApiError ? err.message : 'Không thể lưu hệ số quy đổi.',
        });
      } finally {
        setSaving(false);
      }
    })();
  };

  const selectSingleSlot = (ts: TimeSlot) => {
    setSlotShift(ts.shift);
    setSlotPeriod(ts.periodNumber);
    setSlotStart(ts.startTime);
    setSlotEnd(ts.endTime);
    setSlotDays([ts.dayOfWeek]);
  };

  const selectRowSlots = (shift: 'MORNING' | 'AFTERNOON', periodNumber: number) => {
    const sample = timeSlots.find((ts) => ts.shift === shift && ts.periodNumber === periodNumber);
    setSlotShift(shift);
    setSlotPeriod(periodNumber);
    setSlotDays([2, 3, 4, 5, 6, 7]);
    if (sample) {
      setSlotStart(sample.startTime);
      setSlotEnd(sample.endTime);
    }
  };

  const toggleDay = (d: number) => {
    setSlotDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort()));
  };

  const subTabs: { id: SubTab; label: string }[] = [
    { id: 'years', label: `Năm học & Tuần (${weeks.length})` },
    { id: 'classes', label: `Lớp học (${classes.length})` },
    { id: 'catalogs', label: `Tổ & Môn (${subjectGroups.length}/${subjects.length})` },
    { id: 'slots', label: `Khung tiết (${timeSlots.length})` },
    { id: 'workload', label: 'Định mức & Kiêm nhiệm' },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-xl font-bold text-[#0f172a]">Thiết lập năm học</h1>
          <p className="text-sm text-[#334155]">
            Đang làm việc trên năm học:{' '}
            <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
          </p>
        </div>
      </div>

      {/* Thanh tab con nghiệp vụ */}
      <div className="flex flex-wrap gap-2">
        {subTabs.map((t) => (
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

      {/* TAB 1: NĂM HỌC & TỰ SINH TUẦN */}
      {tab === 'years' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 space-y-4">
            <form onSubmit={handleCreateYear} className="ds-card overflow-hidden">
              <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
                Tạo năm học mới
              </div>
              <div className="p-4 space-y-3">
                <div>
                  <label className="block text-sm font-semibold mb-1">Tên năm học</label>
                  <input value={yearName} onChange={(e) => setYearName(e.target.value)} required className="ds-input" placeholder="2026-2027" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold mb-1">Ngày bắt đầu</label>
                    <DateInputVi value={yearStart} onChange={setYearStart} required />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1">Ngày kết thúc</label>
                    <DateInputVi value={yearEnd} onChange={setYearEnd} required />
                  </div>
                </div>
                <button type="submit" disabled={saving} className="ds-btn-primary w-full">
                  <Plus className="w-4 h-4" />
                  <span>Tạo năm học</span>
                </button>
              </div>
            </form>

            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-3 font-bold text-sm">
                Danh sách năm học ({years.length})
              </div>
              <div className="divide-y divide-[#cbd5e1]">
                {years.map((y) => (
                  <div key={y.id} className="px-4 py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-sm">
                        {y.name}
                        {y.isCurrent && (
                          <span className="ml-2 text-xs px-2 py-0.5 rounded bg-[#065f46] text-white">Hiện hành</span>
                        )}
                      </div>
                      <div className="text-xs text-[#475569]">
                        {y._count?.weeks ?? 0} tuần · {y._count?.classes ?? 0} lớp
                      </div>
                    </div>
                    {!y.isCurrent && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            void runAction(async () => {
                              await apiRequest(`/api/setup/years/${y.id}/set-current`, { method: 'POST' });
                              await refreshYears();
                            }, `Đã đặt ${y.name} làm năm học hiện hành.`)
                          }
                          className="ds-btn-secondary text-xs"
                        >
                          Đặt hiện hành
                        </button>
                        <button
                          type="button"
                          title={`Xóa năm học ${y.name}`}
                          onClick={() => {
                            if (!window.confirm(`Xóa năm học ${y.name} và toàn bộ dữ liệu thuộc năm học này?`)) return;
                            void runAction(async () => {
                              await apiRequest(`/api/setup/years/${y.id}`, { method: 'DELETE' });
                              await refreshYears();
                            }, `Đã xóa năm học ${y.name}.`);
                          }}
                          className="text-[#9f1239] hover:text-[#881337] p-1.5 rounded hover:bg-[#fff1f2]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-4">
            <form onSubmit={handleGenerateWeeks} className="ds-card overflow-hidden">
              <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                <span>Tự sinh lịch tuần học cho năm {selectedYear?.name}</span>
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-sm font-semibold mb-1">Thứ 2 tuần 1</label>
                    <DateInputVi value={firstMonday} onChange={setFirstMonday} required />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1">Số tuần HK1</label>
                    <input type="number" min={10} max={25} value={hk1Weeks} onChange={(e) => setHk1Weeks(Number(e.target.value))} className="ds-input" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1">Số tuần HK2</label>
                    <input type="number" min={10} max={25} value={hk2Weeks} onChange={(e) => setHk2Weeks(Number(e.target.value))} className="ds-input" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold mb-1">Nghỉ Tết / nghỉ dài từ ngày (tùy chọn)</label>
                    <DateInputVi value={holidayStart} onChange={setHolidayStart} />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1">Đến hết ngày (tùy chọn)</label>
                    <DateInputVi value={holidayEnd} onChange={setHolidayEnd} />
                  </div>
                </div>
                <p className="text-xs text-[#475569]">
                  Tuần nghỉ trọn vẹn sẽ tự động bỏ qua; tuần nghỉ một phần vẫn tính là 1 tuần học.
                </p>
                <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary">
                  <Save className="w-4 h-4" />
                  <span>Sinh &amp; Lưu lịch tuần ngay</span>
                </button>
              </div>
            </form>

            {weeks.length > 0 && (
              <div className="ds-card overflow-hidden">
                <div className="bg-[#f1f5f9] border-b border-[#cbd5e1] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-bold text-[#0f172a]">
                    Tổng: {weeks.filter((w) => !w.isHoliday && !w.isNoQuota).length} tuần định mức
                    {weeks.some((w) => w.isNoQuota) && (
                      <span className="text-[#0f766e]">
                        {' '}
                        (+{weeks.filter((w) => w.isNoQuota).length} tuần đặc biệt B)
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setHolFromWeekId(weeks[0]?.id ?? '');
                        setHolWeeksCount(1);
                        setHolReason('');
                        setShowHolidayModal(true);
                      }}
                      className="text-[11px] font-bold px-2.5 py-1 rounded border border-[#b45309] bg-[#fffbeb] text-[#92400e] hover:bg-[#fef3c7]"
                    >
                      + Chèn tuần nghỉ (đẩy lùi)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSpSourceWeekId(weeks[0]?.id ?? '');
                        setSpInsertBeforeId('');
                        setSpNote('');
                        setShowSpecialPairModal(true);
                      }}
                      className="text-[11px] font-bold px-2.5 py-1 rounded border border-[#0f766e] bg-[#f0fdfa] text-[#0f766e] hover:bg-[#ccfbf1]"
                    >
                      + Chèn tuần đặc biệt (A/B)
                    </button>
                  </div>
                </div>
                <div className="overflow-x-auto max-h-[340px]">
                  <table className="w-full text-sm text-left">
                    <thead className="bg-[#1e293b] text-white sticky top-0">
                      <tr>
                        <th className="px-3 py-2">Tuần</th>
                        <th className="px-3 py-2">Học kỳ</th>
                        <th className="px-3 py-2">Từ ngày</th>
                        <th className="px-3 py-2">Đến ngày</th>
                        <th className="px-3 py-2">Ghi chú</th>
                        <th className="px-3 py-2 text-right"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#cbd5e1]">
                      {weeks.map((w) => {
                        const code = getWeekCode(w);
                        const isA = /[A]$/i.test(code);
                        return (
                          <tr
                            key={w.id}
                            className={w.isNoQuota ? 'bg-[#f0fdfa]/60' : 'hover:bg-[#f8fafc]'}
                          >
                            <td className="px-3 py-2 font-bold font-mono whitespace-nowrap">
                              <span>Tuần {code}</span>
                              {w.isNoQuota && (
                                <span className="ml-1.5 text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-[#ccfbf1] text-[#0f766e] border border-[#5eead4]">
                                  Bổ sung · ĐM 0
                                </span>
                              )}
                              {isA && !w.isNoQuota && (
                                <span className="ml-1.5 text-[10px] font-sans font-bold px-1.5 py-0.5 rounded bg-[#fef3c7] text-[#92400e] border border-[#fcd34d]">
                                  Cặp A
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-2">HK{w.semester}</td>
                            <td className="px-3 py-2 font-mono text-xs">{formatDateVi(w.startDate)}</td>
                            <td className="px-3 py-2 font-mono text-xs">{formatDateVi(w.endDate)}</td>
                            <td className="px-3 py-2 text-xs text-[#475569]">
                              {w.cleanNote ?? (w.note && !w.note.includes('[WCODE:') ? w.note : '')}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {w.isNoQuota && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveSpecialWeek(w)}
                                  className="text-[11px] font-semibold text-[#9f1239] hover:underline"
                                >
                                  Gỡ tuần bổ sung
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Modal Chèn tuần nghỉ dài (đẩy lùi) */}
            {showHolidayModal && (
              <div
                className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
                onClick={() => setShowHolidayModal(false)}
              >
                <form
                  onSubmit={handleInsertHolidayWeeks}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white rounded-lg shadow-xl max-w-md w-full overflow-hidden border border-[#cbd5e1]"
                >
                  <div className="bg-[#b45309] text-white px-4 py-3 font-bold text-sm">
                    Chèn tuần nghỉ dài (đẩy lùi các tuần sau)
                  </div>
                  <div className="p-4 space-y-3 text-sm">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Bắt đầu đẩy lùi từ tuần *</label>
                      <select
                        value={holFromWeekId}
                        onChange={(e) => setHolFromWeekId(e.target.value)}
                        className="ds-input"
                        required
                      >
                        {weeks.map((w) => (
                          <option key={w.id} value={w.id}>
                            Tuần {getWeekCode(w)} ({formatDateVi(w.startDate)} – {formatDateVi(w.endDate)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Số tuần nghỉ chèn vào (1–4) *</label>
                      <select
                        value={holWeeksCount}
                        onChange={(e) => setHolWeeksCount(Number(e.target.value))}
                        className="ds-input"
                      >
                        {[1, 2, 3, 4].map((n) => (
                          <option key={n} value={n}>
                            {n} tuần (+{n * 7} ngày)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Lý do (tùy chọn)</label>
                      <input
                        value={holReason}
                        onChange={(e) => setHolReason(e.target.value)}
                        placeholder="VD: Nghỉ Tết Nguyên đán..."
                        className="ds-input"
                      />
                    </div>
                    {(() => {
                      const target = weeks.find((w) => w.id === holFromWeekId);
                      const last = weeks[weeks.length - 1];
                      if (!target || !last) return null;
                      const shiftMs = holWeeksCount * 7 * 86_400_000;
                      const newTargetStart = new Date(new Date(target.startDate).getTime() + shiftMs).toISOString().slice(0, 10);
                      const newLastEnd = new Date(new Date(last.endDate).getTime() + shiftMs).toISOString().slice(0, 10);
                      return (
                        <div className="p-2.5 rounded bg-[#fffbeb] border border-[#fcd34d] text-xs text-[#92400e]">
                          Tuần <strong>{getWeekCode(target)}</strong> sẽ bắt đầu ngày{' '}
                          <strong>{formatDateVi(newTargetStart)}</strong>. Tuần cuối năm kết thúc ngày{' '}
                          <strong>{formatDateVi(newLastEnd)}</strong>.
                        </div>
                      );
                    })()}
                    <div className="flex justify-end gap-2 pt-2 border-t border-[#e2e8f0]">
                      <button
                        type="button"
                        onClick={() => setShowHolidayModal(false)}
                        className="ds-btn-secondary text-xs px-3 py-1.5"
                      >
                        Hủy
                      </button>
                      <button type="submit" disabled={saving} className="ds-btn-primary text-xs px-3.5 py-1.5 bg-[#b45309] hover:bg-[#92400e]">
                        Xác nhận đẩy lùi
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}

            {/* Modal Chèn tuần đặc biệt A/B */}
            {showSpecialPairModal && (
              <div
                className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
                onClick={() => setShowSpecialPairModal(false)}
              >
                <form
                  onSubmit={handleInsertSpecialPair}
                  onClick={(e) => e.stopPropagation()}
                  className="bg-white rounded-lg shadow-xl max-w-md w-full overflow-hidden border border-[#cbd5e1]"
                >
                  <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm">
                    Chèn tuần đặc biệt (Cặp A / B — không vượt 35 tuần ĐM)
                  </div>
                  <div className="p-4 space-y-3 text-sm">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Tuần hụt gốc (sẽ đổi thành A) *</label>
                      <select
                        value={spSourceWeekId}
                        onChange={(e) => setSpSourceWeekId(e.target.value)}
                        className="ds-input"
                        required
                      >
                        {weeks
                          .filter((w) => !w.isNoQuota)
                          .map((w) => (
                            <option key={w.id} value={w.id}>
                              Tuần {getWeekCode(w)} ({formatDateVi(w.startDate)} – {formatDateVi(w.endDate)})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Vị trí chèn tuần bổ sung (B, định mức 0)</label>
                      <select
                        value={spInsertBeforeId}
                        onChange={(e) => setSpInsertBeforeId(e.target.value)}
                        className="ds-input"
                      >
                        <option value="">Cuối năm học</option>
                        {weeks.map((w) => (
                          <option key={w.id} value={w.id}>
                            Chèn trước Tuần {getWeekCode(w)} ({formatDateVi(w.startDate)})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Ghi chú (tùy chọn)</label>
                      <input
                        value={spNote}
                        onChange={(e) => setSpNote(e.target.value)}
                        placeholder="VD: Tuần học bù ghép sau Tết..."
                        className="ds-input"
                      />
                    </div>
                    <div className="p-2.5 rounded bg-[#f0fdfa] border border-[#5eead4] text-xs text-[#0f766e]">
                      Tuần gốc đổi thành <strong>A</strong> (giữ nguyên định mức), tuần chèn mới mang mã{' '}
                      <strong>B</strong> với <strong>định mức = 0</strong> để tổng định mức cả năm không vượt 35 tuần.
                    </div>
                    <div className="flex justify-end gap-2 pt-2 border-t border-[#e2e8f0]">
                      <button
                        type="button"
                        onClick={() => setShowSpecialPairModal(false)}
                        className="ds-btn-secondary text-xs px-3 py-1.5"
                      >
                        Hủy
                      </button>
                      <button type="submit" disabled={saving} className="ds-btn-primary text-xs px-3.5 py-1.5 bg-[#0f766e] hover:bg-[#115e59]">
                        Xác nhận chèn A/B
                      </button>
                    </div>
                  </div>
                </form>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: LỚP HỌC HÀNG LOẠT */}
      {tab === 'classes' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleBatchClasses} className="lg:col-span-5 ds-card overflow-hidden">
            <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
              Tạo lớp hàng loạt ({selectedYear?.name})
            </div>
            <div className="p-4 space-y-3">
              <label className="block text-sm font-semibold">
                Nhập danh sách tên lớp (cách nhau bằng dấu phẩy hoặc xuống dòng)
              </label>
              <textarea
                rows={4}
                value={classNamesText}
                onChange={(e) => setClassNamesText(e.target.value)}
                required
                className="ds-input font-mono"
                placeholder="10A1, 10A2, 11A1, 12A1"
              />
              <p className="text-xs text-[#475569]">
                Hệ thống tự nhận diện khối 10 / 11 / 12 từ tên lớp và bỏ qua lớp đã có.
              </p>
              <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                <Plus className="w-4 h-4" />
                <span>Tạo danh sách lớp</span>
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 ds-card overflow-hidden">
            <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm">
                Danh sách lớp năm {selectedYear?.name} ({classes.filter((c) => matchesVi(classSearch, c.name, `Khoi ${c.gradeLevel}`)).length}/{classes.length} lớp)
              </span>
              <div className="relative w-48">
                <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={classSearch}
                  onChange={(e) => setClassSearch(e.target.value)}
                  placeholder="Tìm lớp, khối..."
                  className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                />
              </div>
            </div>
            <div className="p-4 flex flex-wrap gap-2">
              {classes.filter((c) => matchesVi(classSearch, c.name, `Khoi ${c.gradeLevel}`)).length === 0 ? (
                <p className="text-sm text-[#475569]">Không tìm thấy lớp phù hợp.</p>
              ) : (
                classes.filter((c) => matchesVi(classSearch, c.name, `Khoi ${c.gradeLevel}`)).map((c) => (
                  <div
                    key={c.id}
                    className="inline-flex items-center gap-2 px-3 py-2 rounded bg-[#f8fafc] border border-[#94a3b8]"
                  >
                    <span className="font-bold text-sm">{c.name}</span>
                    <span className="text-xs text-[#475569]">Khối {c.gradeLevel}</span>
                    <button
                      type="button"
                      title={`Xóa lớp ${c.name}`}
                      onClick={() => {
                        if (!window.confirm(`Xóa lớp ${c.name}?`)) return;
                        void runAction(async () => {
                          await apiRequest(`/api/setup/classes/${c.id}`, { method: 'DELETE' });
                          await refreshYears();
                        }, `Đã xóa lớp ${c.name}.`);
                      }}
                      className="text-[#9f1239] hover:text-[#881337] p-1"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TỔ CHUYÊN MÔN & MÔN HỌC */}
      {tab === 'catalogs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-4">
            <form onSubmit={handleCreateGroup} className="ds-card overflow-hidden">
              <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">Thêm Tổ chuyên môn</div>
              <div className="p-4 flex gap-2">
                <input
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  required
                  placeholder="Ví dụ: Tổ Toán - Tin"
                  className="ds-input flex-1"
                />
                <button type="submit" disabled={saving} className="ds-btn-primary shrink-0">
                  Thêm tổ
                </button>
              </div>
            </form>
            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-3 font-bold text-sm">
                Danh sách Tổ chuyên môn ({subjectGroups.length})
              </div>
              <div className="divide-y divide-[#cbd5e1]">
                {subjectGroups.map((g) => (
                  <div key={g.id} className="px-4 py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{g.name}</div>
                      <div className="text-xs text-[#475569]">
                        Tổ trưởng: {g.headTeacher?.fullName ?? 'Chưa bổ nhiệm'} · {g._count.members} GV · {g._count.subjects} môn
                      </div>
                    </div>
                    <button
                      type="button"
                      title={`Xóa ${g.name}`}
                      onClick={() => {
                        if (!window.confirm(`Xóa tổ chuyên môn "${g.name}"? (Giáo viên và môn học thuộc tổ sẽ được giữ nguyên, chỉ gỡ tên tổ).`)) return;
                        void runAction(async () => {
                          await apiRequest(`/api/setup/subject-groups/${g.id}`, { method: 'DELETE' });
                        }, `Đã xóa tổ chuyên môn "${g.name}".`);
                      }}
                      className="text-[#9f1239] hover:text-[#881337] p-1.5 rounded hover:bg-[#fff1f2]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <form onSubmit={handleCreateSubject} className="ds-card overflow-hidden">
              <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm">Thêm Môn học</div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <input
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    required
                    placeholder="Tên môn (VD: Tin học)"
                    className="ds-input"
                  />
                  <input
                    value={newSubjectShort}
                    onChange={(e) => setNewSubjectShort(e.target.value)}
                    placeholder="Tên ngắn trên TKB (VD: Tin)"
                    className="ds-input"
                  />
                </div>
                <div className="flex gap-2">
                  <select
                    value={newSubjectGroupId}
                    onChange={(e) => setNewSubjectGroupId(e.target.value)}
                    className="ds-input flex-1"
                  >
                    <option value="">-- Thuộc tổ chuyên môn --</option>
                    {subjectGroups.map((g) => (
                      <option key={g.id} value={g.id}>
                        {g.name}
                      </option>
                    ))}
                  </select>
                  <button type="submit" disabled={saving} className="ds-btn-primary shrink-0">
                    Thêm môn
                  </button>
                </div>
              </div>
            </form>
            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">
                  Danh sách Môn học ({subjects.filter((s) => matchesVi(subjectSearch, s.name, s.shortName, s.subjectGroup?.name)).length}/{subjects.length})
                </span>
                <div className="relative w-48">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={subjectSearch}
                    onChange={(e) => setSubjectSearch(e.target.value)}
                    placeholder="Tìm môn, tổ..."
                    className="w-full text-xs text-[#0f172a] bg-white rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                  />
                </div>
              </div>
              <div className="divide-y divide-[#cbd5e1] h-[360px] overflow-y-scroll">
                {subjects.filter((s) => matchesVi(subjectSearch, s.name, s.shortName, s.subjectGroup?.name)).map((s) => (
                  <div key={s.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-sm">
                    <div>
                      <span className="font-semibold">{s.name}</span>
                      {s.shortName && <span className="ml-2 text-xs font-mono text-[#475569]">({s.shortName})</span>}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Chọn tổ cho môn ${s.name}`}
                        value={s.subjectGroup?.id ?? ''}
                        disabled={saving}
                        onChange={(e) => {
                          const nextGroupId = e.target.value || null;
                          const groupName = subjectGroups.find((g) => g.id === nextGroupId)?.name ?? 'Chưa gán tổ';
                          void runAction(async () => {
                            await apiRequest(`/api/setup/subjects/${s.id}`, {
                              method: 'PATCH',
                              body: JSON.stringify({ subjectGroupId: nextGroupId }),
                            });
                          }, `Đã gán môn "${s.name}" vào ${groupName}.`);
                        }}
                        className="text-xs px-2 py-1.5 rounded border border-[#94a3b8] bg-white text-[#0f172a] max-w-[200px]"
                      >
                        <option value="">-- Chưa gán tổ --</option>
                        {subjectGroups.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        title={`Xóa môn ${s.name}`}
                        onClick={() => {
                          if (!window.confirm(`Xóa môn học "${s.name}"?`)) return;
                          void runAction(async () => {
                            try {
                              await apiRequest(`/api/setup/subjects/${s.id}`, { method: 'DELETE' });
                            } catch (err) {
                              if (err instanceof ApiError && err.status === 409) {
                                const okForce = window.confirm(
                                  `${err.message}\n\nBấm OK để XÓA VĨNH VIỄN môn "${s.name}" kèm toàn bộ dữ liệu cũ gắn với môn này, hoặc Hủy để giữ lại.`,
                                );
                                if (!okForce) return;
                                await apiRequest(`/api/setup/subjects/${s.id}?force=true`, { method: 'DELETE' });
                                return;
                              }
                              throw err;
                            }
                          }, `Đã xử lý xóa môn học "${s.name}".`);
                        }}
                        className="text-[#9f1239] hover:text-[#881337] p-1 rounded hover:bg-[#fff1f2]"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: KHUNG TIẾT HỌC */}
      {tab === 'slots' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <form onSubmit={handleSaveSlots} className="lg:col-span-5 ds-card overflow-hidden">
            <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
              Cập nhật nhanh khung giờ tiết học
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold mb-1">Buổi</label>
                  <select value={slotShift} onChange={(e) => setSlotShift(e.target.value as 'MORNING' | 'AFTERNOON')} className="ds-input">
                    <option value="MORNING">Buổi sáng</option>
                    <option value="AFTERNOON">Buổi chiều</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1">Tiết thứ</label>
                  <input type="number" min={1} max={6} value={slotPeriod} onChange={(e) => setSlotPeriod(Number(e.target.value))} className="ds-input" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-semibold mb-1">Giờ bắt đầu</label>
                  <input value={slotStart} onChange={(e) => setSlotStart(e.target.value)} placeholder="07:00" className="ds-input font-mono" />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-1">Giờ kết thúc</label>
                  <input value={slotEnd} onChange={(e) => setSlotEnd(e.target.value)} placeholder="07:45" className="ds-input font-mono" />
                </div>
              </div>
              <div>
                <div className="text-sm font-semibold mb-1.5">Áp dụng cho các ngày:</div>
                <div className="flex flex-wrap gap-2">
                  {[2, 3, 4, 5, 6, 7].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleDay(d)}
                      className={`min-h-[40px] px-3 rounded text-sm font-semibold border ${
                        slotDays.includes(d)
                          ? 'bg-[#2563eb] text-white border-[#2563eb]'
                          : 'bg-white text-[#334155] border-[#94a3b8]'
                      }`}
                    >
                      Thứ {d}
                    </button>
                  ))}
                </div>
              </div>
              <button type="submit" disabled={saving} className="ds-btn-primary w-full">
                <Save className="w-4 h-4" />
                <span>Lưu khung tiết</span>
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 ds-card overflow-hidden">
            <div className="bg-[#1e293b] text-white px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm">Ma trận khung tiết (10 tiết × 6 thứ)</span>
              <span className="text-xs text-[#cbd5e1]">
                Bấm vào 1 ô để sửa riêng · Bấm tên hàng để chọn cả 6 thứ
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="bg-[#f1f5f9] text-[#0f172a] border-b border-[#94a3b8]">
                    <th className="px-2.5 py-2 text-left font-bold border-r border-[#cbd5e1] min-w-[104px]">
                      Buổi / Tiết
                    </th>
                    {[2, 3, 4, 5, 6, 7].map((d) => (
                      <th key={d} className="px-2 py-2 text-center font-bold border-r last:border-r-0 border-[#cbd5e1] min-w-[92px]">
                        Thứ {d}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(['MORNING', 'AFTERNOON'] as const).map((shift) => (
                    <React.Fragment key={shift}>
                      <tr className={shift === 'MORNING' ? 'bg-[#eff6ff] border-b border-[#bfdbfe]' : 'bg-[#f0fdfa] border-y border-[#99f6e4]'}>
                        <td
                          colSpan={7}
                          className={`px-3 py-1 font-bold text-[11px] uppercase tracking-wide ${
                            shift === 'MORNING' ? 'text-[#1e3a8a]' : 'text-[#0f766e]'
                          }`}
                        >
                          {shift === 'MORNING' ? 'Buổi sáng (Tiết 1 → Tiết 5)' : 'Buổi chiều (Tiết 1 → Tiết 5)'}
                        </td>
                      </tr>
                      {[1, 2, 3, 4, 5].map((period) => {
                        const rowSelected =
                          slotShift === shift && slotPeriod === period && slotDays.length === 6;
                        return (
                          <tr key={`${shift}-${period}`} className="border-b border-[#cbd5e1] last:border-b-0">
                            <td className="p-0 border-r border-[#cbd5e1]">
                              <button
                                type="button"
                                onClick={() => selectRowSlots(shift, period)}
                                title="Chọn cả 6 thứ để sửa hàng loạt"
                                className={[
                                  'w-full h-full px-2.5 py-2.5 text-left font-semibold transition-colors',
                                  rowSelected
                                    ? 'bg-[#1e3a8a] text-white'
                                    : 'bg-[#f8fafc] text-[#0f172a] hover:bg-[#e2e8f0]',
                                ].join(' ')}
                              >
                                {shift === 'MORNING' ? 'Sáng' : 'Chiều'} · Tiết {period}
                              </button>
                            </td>
                            {[2, 3, 4, 5, 6, 7].map((day) => {
                              const ts = timeSlots.find(
                                (item) =>
                                  item.shift === shift &&
                                  item.periodNumber === period &&
                                  item.dayOfWeek === day,
                              );
                              const cellSelected =
                                slotShift === shift &&
                                slotPeriod === period &&
                                slotDays.includes(day);
                              return (
                                <td key={day} className="p-0 border-r last:border-r-0 border-[#cbd5e1]">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (ts) {
                                        selectSingleSlot(ts);
                                      } else {
                                        setSlotShift(shift);
                                        setSlotPeriod(period);
                                        setSlotDays([day]);
                                      }
                                    }}
                                    className={[
                                      'w-full py-2.5 px-1.5 font-mono text-[11px] text-center transition-colors',
                                      cellSelected
                                        ? 'bg-[#dbeafe] text-[#1e3a8a] font-bold ring-1 ring-inset ring-[#2563eb]'
                                        : 'bg-white text-[#1e293b] hover:bg-[#f1f5f9]',
                                    ].join(' ')}
                                  >
                                    {ts ? `${ts.startTime} – ${ts.endTime}` : '—'}
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: ĐỊNH MỨC & KIÊM NHIỆM (LƯU TRỰC TIẾP) */}
      {tab === 'workload' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <div className="space-y-4">
            <form onSubmit={handleSaveRule} className="ds-card overflow-hidden">
              <div className="bg-[#1e3a8a] text-white px-4 py-3 font-bold text-sm">
                Cấu hình định mức tiết chuẩn ({selectedYear?.name})
              </div>
              <div className="p-4 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-semibold mb-1">Chức danh</label>
                    <select value={ruleRole} onChange={(e) => setRuleRole(e.target.value as UserRole)} className="ds-input">
                      <option value="TEACHER">Giáo viên</option>
                      <option value="SUBJECT_HEAD">Tổ trưởng chuyên môn</option>
                      <option value="DEPUTY_PRINCIPAL">Phó Hiệu trưởng</option>
                      <option value="PRINCIPAL">Hiệu trưởng</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-1">Định mức (tiết/tuần)</label>
                    <input type="number" step="0.5" min={0} max={40} value={rulePeriods} onChange={(e) => setRulePeriods(Number(e.target.value))} className="ds-input" />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Hiệu lực từ</label>
                    <DateInputVi value={ruleDate} onChange={setRuleDate} />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Ghi chú (tùy chọn)</label>
                    <input value={ruleNote} onChange={(e) => setRuleNote(e.target.value)} placeholder="VD: Áp dụng từ đầu năm" className="ds-input" />
                  </div>
                </div>
                <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                  <Save className="w-4 h-4" />
                  <span>Lưu &amp; Áp dụng ngay</span>
                </button>
              </div>
            </form>

            {/* Thẻ cấu hình riêng Hệ số quy đổi 2 mức GDĐP & HĐTN-HN */}
            <form onSubmit={handleSaveSpecialCoefs} className="ds-card overflow-hidden">
              <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm">
                Hệ số quy đổi GDĐP &amp; HĐTN-HN ({selectedYear?.name})
              </div>
              <div className="p-4 space-y-3">
                <p className="text-xs text-[#475569]">
                  Áp dụng tự động khi tạo hoặc xác nhận kế hoạch ở mục <strong>Hoạt động đặc thù</strong>.
                </p>
                <div className="overflow-x-auto border border-[#cbd5e1] rounded">
                  <table className="w-full text-sm">
                    <thead className="bg-[#f1f5f9] text-[#0f172a] border-b border-[#cbd5e1]">
                      <tr>
                        <th className="px-3 py-2 text-left font-bold text-xs">Phạm vi tổ chức</th>
                        <th className="px-3 py-2 text-center font-bold text-xs w-28">GDĐP</th>
                        <th className="px-3 py-2 text-center font-bold text-xs w-28">HĐTN-HN</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#cbd5e1]">
                      <tr>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-xs text-[#0f172a]">Theo lớp (GVCN phụ trách)</div>
                          <div className="text-[11px] text-[#64748b]">Áp dụng cho hoạt động theo lớp</div>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            max={5}
                            value={gddpClassCoef}
                            onChange={(e) => setGddpClassCoef(Number(e.target.value))}
                            className="ds-input text-center font-mono font-bold"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            max={5}
                            value={hdtnClassCoef}
                            onChange={(e) => setHdtnClassCoef(Number(e.target.value))}
                            className="ds-input text-center font-mono font-bold"
                          />
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-xs text-[#0f172a]">Theo khối / Toàn trường (nhiều GV)</div>
                          <div className="text-[11px] text-[#64748b]">Áp dụng cho hoạt động khối / toàn trường</div>
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            max={5}
                            value={gddpGroupCoef}
                            onChange={(e) => setGddpGroupCoef(Number(e.target.value))}
                            className="ds-input text-center font-mono font-bold"
                          />
                        </td>
                        <td className="px-2 py-2">
                          <input
                            type="number"
                            step="0.1"
                            min={0.1}
                            max={5}
                            value={hdtnGroupCoef}
                            onChange={(e) => setHdtnGroupCoef(Number(e.target.value))}
                            className="ds-input text-center font-mono font-bold"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                <button type="submit" disabled={saving || !selectedYearId} className="ds-btn-primary w-full">
                  <Save className="w-4 h-4" />
                  <span>Lưu hệ số quy đổi</span>
                </button>
              </div>
            </form>

            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-sm">Định mức đã lưu</span>
                {canSyncYearStart && selectedYearId && selectedYear?.startDate && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      const startVi = formatDateVi(selectedYear.startDate);
                      if (
                        !window.confirm(
                          `Đưa ngày hiệu lực của các Định mức & Kiêm nhiệm (đang hoạt động, 1 mốc duy nhất) về đầu năm học (${startVi})?`,
                        )
                      ) {
                        return;
                      }
                      setNotice(null);
                      setSaving(true);
                      try {
                        const res = await apiRequest<{
                          updatedWorkloadRules: number;
                          updatedDutyAssignments: number;
                          startDate: string;
                        }>(`/api/setup/years/${selectedYearId}/sync-effective-from-year-start`, {
                          method: 'POST',
                        });
                        setNotice({
                          type: 'success',
                          text: `Đã đưa ngày hiệu lực về ${formatDateVi(res.startDate)}: ${res.updatedWorkloadRules} định mức và ${res.updatedDutyAssignments} kiêm nhiệm.`,
                        });
                        await loadAll();
                      } catch (err) {
                        setNotice({
                          type: 'error',
                          text: err instanceof ApiError ? err.message : 'Đồng bộ không thành công.',
                        });
                      } finally {
                        setSaving(false);
                      }
                    }}
                    className="text-xs font-semibold px-2.5 py-1 rounded bg-[#0f766e] hover:bg-[#0d9488] text-white"
                  >
                    Đưa ngày hiệu lực Định mức &amp; Kiêm nhiệm về đầu năm học
                  </button>
                )}
              </div>
              <div className="divide-y divide-[#cbd5e1]">
                {rules.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-[#64748b] italic">Chưa có quy tắc định mức nào.</div>
                ) : (
                  rules.map((r) => (
                    <div key={r.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="font-semibold">{ROLE_LABELS[r.role]}</span>
                        <span className="ml-2 font-mono text-[#1e3a8a] font-bold">{r.standardPeriods} tiết/tuần</span>
                        <div className="text-xs text-[#475569]">
                          Hiệu lực từ {formatDateVi(r.effectiveFrom)}
                          {r.note ? ` · ${r.note}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        title={`Xóa định mức ${ROLE_LABELS[r.role]}`}
                        onClick={() => {
                          if (!window.confirm(`Xóa quy tắc định mức "${ROLE_LABELS[r.role]} (${r.standardPeriods} tiết/tuần)"?`)) return;
                          void runAction(async () => {
                            await apiRequest(`/api/setup/workload-rules/${r.id}`, { method: 'DELETE' });
                          }, `Đã xóa định mức ${ROLE_LABELS[r.role]}.`);
                        }}
                        className="text-[#9f1239] hover:text-[#881337] p-1.5 rounded hover:bg-[#fff1f2] shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <form onSubmit={handleCreateDuty} className="ds-card overflow-hidden">
              <div className="bg-[#0f766e] text-white px-4 py-3 font-bold text-sm flex items-center justify-between">
                <span>{editingDutyId ? 'Cập nhật Kiêm nhiệm & Quy đổi tiết' : 'Thêm danh mục Kiêm nhiệm & Quy đổi tiết'}</span>
                {editingDutyId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingDutyId(null);
                      setDutyName('');
                      setDutyMode('FIXED_PERIODS');
                      setDutyReduced(2);
                      setDutyPercent(65);
                    }}
                    className="text-xs underline text-white/90"
                  >
                    Hủy sửa
                  </button>
                )}
              </div>
              <div className="p-4 space-y-3">
                <div>
                  <label className="block text-sm font-semibold mb-1">Tên nhiệm vụ kiêm nhiệm</label>
                  <input value={dutyName} onChange={(e) => setDutyName(e.target.value)} required placeholder="VD: Bí thư Đoàn trường, Thư ký Hội đồng..." className="ds-input" />
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1.5">Chế độ tính tiết quy đổi</label>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setDutyMode('FIXED_PERIODS')}
                      className={`py-2 px-2 rounded text-xs font-bold border ${
                        dutyMode === 'FIXED_PERIODS'
                          ? 'bg-[#0f766e] text-white border-[#0f766e]'
                          : 'bg-white text-[#334155] border-[#94a3b8]'
                      }`}
                    >
                      Số tiết cố định / tuần
                    </button>
                    <button
                      type="button"
                      onClick={() => setDutyMode('PERCENT_OF_QUOTA')}
                      className={`py-2 px-2 rounded text-xs font-bold border ${
                        dutyMode === 'PERCENT_OF_QUOTA'
                          ? 'bg-[#6d28d9] text-white border-[#6d28d9]'
                          : 'bg-white text-[#334155] border-[#94a3b8]'
                      }`}
                    >
                      % theo định mức chuẩn
                    </button>
                  </div>
                </div>

                {dutyMode === 'FIXED_PERIODS' ? (
                  <div>
                    <label className="block text-xs font-semibold mb-1">Số tiết quy đổi cố định (tiết/tuần)</label>
                    <input type="number" step="0.5" min={0} max={20} value={dutyReduced} onChange={(e) => setDutyReduced(Number(e.target.value))} className="ds-input" />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold">Tỷ lệ % so với định mức chuẩn (0–100%)</label>
                    <div className="flex items-center gap-2">
                      <input type="number" step="1" min={0} max={100} value={dutyPercent} onChange={(e) => setDutyPercent(Number(e.target.value))} className="ds-input w-32 font-mono font-bold text-center" />
                      <span className="text-sm font-bold text-[#6d28d9]">%</span>
                    </div>
                    <div className="text-xs text-[#6d28d9] bg-[#f5f3ff] border border-[#ddd6fe] rounded px-2.5 py-1.5">
                      VD với ĐM 17t/tuần → giảm{' '}
                      <strong>{Number(((17 * (dutyPercent || 0)) / 100).toFixed(2)).toString().replace('.', ',')} tiết/tuần</strong>
                    </div>
                  </div>
                )}

                <p className="text-xs text-[#475569] bg-[#f8fafc] border border-[#cbd5e1] rounded px-3 py-2">
                  Chỉ khai báo các chức danh kiêm nhiệm <strong>có quy đổi tiết/tuần</strong> (GVCN, TTCM, TPCM, BT Đoàn, Thư ký HĐ...). Đầu mối Điều phối <strong>GDĐP / HĐTN-HN</strong> được chỉ định riêng ở mục <strong>Phân công → Kiêm nhiệm &amp; Điều phối</strong>.
                </p>
                <button type="submit" disabled={saving} className="ds-btn-primary w-full">
                  <Plus className="w-4 h-4" />
                  <span>{editingDutyId ? 'Lưu cập nhật kiêm nhiệm' : 'Thêm danh mục kiêm nhiệm'}</span>
                </button>
              </div>
            </form>

            <div className="ds-card overflow-hidden">
              <div className="bg-[#1e293b] text-white px-4 py-3 font-bold text-sm">
                Danh mục kiêm nhiệm ({duties.length})
              </div>
              <div className="divide-y divide-[#cbd5e1]">
                {duties.length === 0 ? (
                  <div className="px-4 py-4 text-xs text-[#64748b] italic">Chưa có danh mục kiêm nhiệm nào.</div>
                ) : (
                  duties.map((d) => {
                    const isPct = d.calculationMode === 'PERCENT_OF_QUOTA';
                    return (
                    <div key={d.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="font-semibold">{d.name}</span>
                        {d.isCoordinatorRole && (
                          <span className="ml-2 text-xs px-2 py-0.5 rounded bg-[#eff6ff] text-[#1e40af] border border-[#2563eb]">
                            Điều phối
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {isPct ? (
                          <span className="text-xs font-bold px-2 py-0.5 rounded bg-[#f5f3ff] text-[#6d28d9] border border-[#c4b5fd]">
                            {d.percentOfQuota ?? 0}% ĐM
                          </span>
                        ) : (
                          <span className="font-mono font-bold text-[#0f766e]">+{d.reducedPeriodsPerWeek} tiết/tuần</span>
                        )}
                        <button
                          type="button"
                          title={`Sửa kiêm nhiệm ${d.name}`}
                          onClick={() => {
                            setEditingDutyId(d.id);
                            setDutyName(d.name);
                            setDutyMode(isPct ? 'PERCENT_OF_QUOTA' : 'FIXED_PERIODS');
                            setDutyReduced(d.reducedPeriodsPerWeek);
                            setDutyPercent(d.percentOfQuota ?? 65);
                          }}
                          className="text-xs font-semibold text-[#1e3a8a] hover:underline px-1.5"
                        >
                          Sửa
                        </button>
                        <button
                          type="button"
                          title={`Xóa kiêm nhiệm ${d.name}`}
                          onClick={() => {
                            if (!window.confirm(`Xóa danh mục kiêm nhiệm "${d.name}"? (Các phân công kiêm nhiệm đang gắn với mục này cũng sẽ bị gỡ).`)) return;
                            void runAction(async () => {
                              await apiRequest(`/api/setup/duties/${d.id}`, { method: 'DELETE' });
                            }, `Đã xóa danh mục kiêm nhiệm "${d.name}".`);
                          }}
                          className="text-[#9f1239] hover:text-[#881337] p-1.5 rounded hover:bg-[#fff1f2]"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
