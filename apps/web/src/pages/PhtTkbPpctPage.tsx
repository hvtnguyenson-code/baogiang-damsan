import { useEffect, useState, useCallback } from 'react';
import { DateInputVi } from '../components/DateInputVi';
import { todayVnIso } from '../lib/date';
import { SearchableSelect } from '../components/SearchableSelect';
import { Upload, Download, CheckCircle2, AlertCircle, FileSpreadsheet, AlertTriangle, Search, Layers, RotateCcw, Save } from 'lucide-react';
import { apiRequest, apiUpload, ApiError } from '../lib/api';
import { matchesVi } from '../lib/search';
import { useWorkingYear } from '../context/WorkingYearContext';

type SubTab = 'tkb' | 'ppct' | 'specialized';

interface TimetableVersion {
  id: string;
  name: string;
  effectiveWeek: number;
  effectiveDate: string;
  sourceFileName: string | null;
  isActive: boolean;
  _count: { entries: number };
}

interface TimetableEntry {
  id: string;
  isSpecialMarker?: boolean;
  class: { id?: string; name: string; gradeLevel?: number };
  subject: { id?: string; name: string; shortName?: string | null };
  teacher: { id?: string; fullName: string; username?: string } | null;
  timeSlot: { dayOfWeek: number; shift: 'MORNING' | 'AFTERNOON'; periodNumber: number };
}

function isSpecialPlaceholder(e: TimetableEntry): boolean {
  if (e.isSpecialMarker) return true;
  const norm = (s?: string | null) =>
    (s ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'D')
      .toLowerCase()
      .trim();
  const n = norm(e.subject.name);
  const sn = norm(e.subject.shortName);
  return (
    n.includes('gddp') ||
    n.includes('dia phuong') ||
    n.includes('hdtn') ||
    n.includes('trai nghiem') ||
    sn === 'gddp' ||
    sn === 'tn-hn' ||
    sn === 'hdtn' ||
    sn === 'hdtn-hn'
  );
}

function specialLabel(e: TimetableEntry): string {
  const sn = (e.subject.shortName ?? '').toUpperCase();
  const n = e.subject.name.toLowerCase();
  if (sn === 'GDĐP' || sn === 'GDDP' || n.includes('địa phương')) return 'GDĐP';
  if (sn === 'TN-HN' || sn === 'HĐTN-HN' || sn === 'HDTN-HN' || n.includes('trải nghiệm') || n.includes('hđtn')) return 'HĐTN-HN';
  return e.subject.shortName || e.subject.name;
}

interface PpctLesson {
  id: string;
  gradeLevel: number;
  ppctType: 'CORE' | 'SPECIALIZED';
  lessonNumber: number;
  title: string;
  subject: { id: string; name: string };
}

interface PpctSummaryRow {
  subjectId: string;
  subjectName: string;
  core10: number;
  core11: number;
  core12: number;
  spec10: number;
  spec11: number;
  spec12: number;
  total: number;
}

interface TkbPreviewResult {
  fileName: string;
  detectedFormat: string;
  reconciledTeacherCodes?: number;
  validCount: number;
  warningCount: number;
  warnings: string[];
}

interface SpecializedCellInfo {
  weeklyPeriods: number;
  coreTotal: number;
  specTotal: number;
  autoHasSpecialized: boolean;
  override: boolean | null;
  effectiveHasSpecialized: boolean;
}

interface SpecializedMatrixData {
  classes: { id: string; name: string; gradeLevel: number }[];
  subjects: { id: string; code: string; name: string; shortName: string | null; hasSpecPpct: boolean }[];
  cells: Record<string, SpecializedCellInfo>;
  overrides: Record<string, boolean>;
}

interface PpctPreviewResult {
  fileCount: number;
  fileSummaries: { fileName: string; detectedSubject: string | null; count: number }[];
  validCount: number;
  warningCount: number;
  warnings: string[];
}

export function PhtTkbPpctPage() {
  const { selectedYearId, selectedYear } = useWorkingYear();
  const [tab, setTab] = useState<SubTab>('tkb');
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [versions, setVersions] = useState<TimetableVersion[]>([]);
  const [academicWeeks, setAcademicWeeks] = useState<
    { id: string; semester: number; weekNumber: number; startDate: string; endDate: string; isHoliday: boolean }[]
  >([]);
  const [entries, setEntries] = useState<TimetableEntry[]>([]);
  const [matrixMode, setMatrixMode] = useState<'class-morning' | 'class-afternoon' | 'teacher-morning' | 'teacher-afternoon'>('class-morning');
  const [gradeFilter, setGradeFilter] = useState<'ALL' | '10' | '11' | '12'>('ALL');
  const [teacherSearch, setTeacherSearch] = useState('');
  const [lessons, setLessons] = useState<PpctLesson[]>([]);
  const [ppctSummary, setPpctSummary] = useState<PpctSummaryRow[]>([]);

  // Lọc xem PPCT
  const [filterSubjectId, setFilterSubjectId] = useState('');
  const [filterGrade, setFilterGrade] = useState('');
  const [ppctSearch, setPpctSearch] = useState('');

  // TKB upload state
  const [tkbFile, setTkbFile] = useState<File | null>(null);
  const [tkbPreview, setTkbPreview] = useState<TkbPreviewResult | null>(null);
  const [tkbName, setTkbName] = useState('TKB áp dụng chính thức');
  const [tkbWeek, setTkbWeek] = useState(1);
  const [tkbDate, setTkbDate] = useState(() => todayVnIso());

  // PPCT upload state (hỗ trợ tải 1 hoặc nhiều file cùng lúc)
  const [ppctFiles, setPpctFiles] = useState<File[]>([]);
  const [overrideSubjectId, setOverrideSubjectId] = useState('');
  const [ppctPreview, setPpctPreview] = useState<PpctPreviewResult | null>(null);
  const [busy, setBusy] = useState(false);

  // Bảng đánh dấu lớp học Chuyên đề (3 trạng thái: Tự động / Bật thủ công / Tắt thủ công)
  const [specMatrix, setSpecMatrix] = useState<SpecializedMatrixData | null>(null);
  const [specDraftOverrides, setSpecDraftOverrides] = useState<Record<string, boolean>>({});
  const [specGradeFilter, setSpecGradeFilter] = useState<'ALL' | '10' | '11' | '12'>('ALL');
  const [specOnlyHasPpct, setSpecOnlyHasPpct] = useState(false);
  const [specDirty, setSpecDirty] = useState(false);
  const [savingSpec, setSavingSpec] = useState(false);

  const loadData = useCallback(async () => {
    if (!selectedYearId) return;
    try {
      const ppctQuery = new URLSearchParams();
      if (filterSubjectId) ppctQuery.set('subjectId', filterSubjectId);
      if (filterGrade) ppctQuery.set('gradeLevel', filterGrade);

      const [tRes, pRes, sRes, wRes, mRes] = await Promise.all([
        apiRequest<{ versions: TimetableVersion[]; entries: TimetableEntry[] }>(
          `/api/tkb-ppct/years/${selectedYearId}/timetable`,
        ),
        apiRequest<{ lessons: PpctLesson[] }>(
          `/api/tkb-ppct/years/${selectedYearId}/ppct?${ppctQuery.toString()}`,
        ),
        apiRequest<{ summary: PpctSummaryRow[] }>(
          `/api/tkb-ppct/years/${selectedYearId}/ppct/summary`,
        ),
        apiRequest<{ weeks: { id: string; semester: number; weekNumber: number; startDate: string; endDate: string; isHoliday: boolean }[] }>(
          `/api/setup/years/${selectedYearId}/weeks`,
        ).catch(() => ({ weeks: [] })),
        apiRequest<SpecializedMatrixData>(
          `/api/tkb-ppct/years/${selectedYearId}/specialized-matrix`,
        ).catch(() => null),
      ]);
      setVersions(tRes.versions);
      setEntries(tRes.entries);
      setLessons(pRes.lessons);
      setPpctSummary(sRes.summary);
      setAcademicWeeks(wRes.weeks ?? []);
      if (mRes) {
        setSpecMatrix(mRes);
        setSpecDraftOverrides(mRes.overrides ?? {});
        setSpecDirty(false);
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không tải được dữ liệu TKB / PPCT.',
      });
    }
  }, [selectedYearId, filterSubjectId, filterGrade]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleTkbSelect = async (file: File | null) => {
    setTkbFile(file);
    setTkbPreview(null);
    setNotice(null);
    if (!file || !selectedYearId) return;

    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await apiUpload<TkbPreviewResult>(
        `/api/tkb-ppct/years/${selectedYearId}/timetable/preview`,
        form,
      );
      setTkbPreview(res);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không đọc được tệp Excel TKB.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyTkb = async () => {
    if (!tkbFile || !selectedYearId) return;
    setBusy(true);
    setNotice(null);
    try {
      const form = new FormData();
      form.append('file', tkbFile);
      form.append('name', tkbName);
      form.append('effectiveWeek', String(tkbWeek));
      form.append('effectiveDate', tkbDate);
      const res = await apiUpload<{ appliedEntries: number; syncedAssignments: number }>(
        `/api/tkb-ppct/years/${selectedYearId}/timetable/apply`,
        form,
      );
      setNotice({
        type: 'success',
        text: `Đã áp dụng TKB thành công (${res.appliedEntries} tiết) và tự động đồng bộ ${res.syncedAssignments} phân công giảng dạy.`,
      });
      setTkbFile(null);
      setTkbPreview(null);
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không áp dụng được TKB.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handlePpctSelect = async (fileList: FileList | null) => {
    const files = fileList ? Array.from(fileList) : [];
    setPpctFiles(files);
    setPpctPreview(null);
    setNotice(null);
    if (files.length === 0 || !selectedYearId) return;

    setBusy(true);
    try {
      const form = new FormData();
      files.forEach((f) => form.append('files', f));
      if (files.length === 1 && overrideSubjectId) {
        form.append('subjectId', overrideSubjectId);
      }
      const res = await apiUpload<PpctPreviewResult>(
        `/api/tkb-ppct/years/${selectedYearId}/ppct/preview`,
        form,
      );
      setPpctPreview(res);
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không đọc được tệp Excel PPCT.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleApplyPpct = async () => {
    if (ppctFiles.length === 0 || !selectedYearId) return;
    setBusy(true);
    setNotice(null);
    try {
      const form = new FormData();
      ppctFiles.forEach((f) => form.append('files', f));
      if (ppctFiles.length === 1 && overrideSubjectId) {
        form.append('subjectId', overrideSubjectId);
      }
      const res = await apiUpload<{ importedCount: number; subjectCount: number }>(
        `/api/tkb-ppct/years/${selectedYearId}/ppct/apply`,
        form,
      );
      setNotice({
        type: 'success',
        text: `Đã nhập thành công ${res.importedCount} tiết PPCT cho ${res.subjectCount} môn học (các môn khác được giữ nguyên).`,
      });
      setPpctFiles([]);
      setPpctPreview(null);
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không nhập được PPCT.',
      });
    } finally {
      setBusy(false);
    }
  };

  const cycleSpecializedCell = (key: string) => {
    setSpecDraftOverrides((prev) => {
      const next = { ...prev };
      const cur = next[key];
      if (cur === undefined) {
        next[key] = true;
      } else if (cur === true) {
        next[key] = false;
      } else {
        delete next[key];
      }
      return next;
    });
    setSpecDirty(true);
  };

  const handleResetSpecializedAuto = () => {
    setSpecDraftOverrides({});
    setSpecDirty(true);
  };

  const handleSaveSpecializedMatrix = async () => {
    if (!selectedYearId) return;
    setSavingSpec(true);
    setNotice(null);
    try {
      const res = await apiRequest<{ ok: boolean; onCount: number; offCount: number }>(
        `/api/tkb-ppct/years/${selectedYearId}/specialized-matrix`,
        {
          method: 'PUT',
          body: JSON.stringify({ overrides: specDraftOverrides }),
        },
      );
      setNotice({
        type: 'success',
        text: `Đã lưu bảng đánh dấu Lớp học Chuyên đề (${res.onCount} ô bật thủ công, ${res.offCount} ô tắt thủ công). Báo giảng và Bảng kê tự động cập nhật ngay.`,
      });
      await loadData();
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Không lưu được bảng đánh dấu Chuyên đề.',
      });
    } finally {
      setSavingSpec(false);
    }
  };

  const manualOverrideCount = Object.keys(specDraftOverrides).length;
  const loadedSubjectsCount = ppctSummary.filter((s) => s.total > 0).length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#0f172a]">Thời khóa biểu &amp; Phân phối chương trình</h1>
        <p className="text-sm text-[#334155]">
          Đọc trực tiếp bộ 4 sheet TKB Đam San (đối chiếu 2 chiều Lớp ↔ GV, tự đồng bộ phân công) và file PPCT chuẩn V1 · Năm học:{' '}
          <strong className="text-[#1e3a8a]">{selectedYear?.name ?? 'Chưa chọn'}</strong>
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => {
            setTab('tkb');
            setNotice(null);
          }}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border ${
            tab === 'tkb' ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]' : 'bg-white text-[#1e293b] border-[#94a3b8]'
          }`}
        >
          Thời khóa biểu ({versions.length} phiên bản · {entries.length} tiết)
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('ppct');
            setNotice(null);
          }}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border ${
            tab === 'ppct' ? 'bg-[#0f766e] text-white border-[#0f766e]' : 'bg-white text-[#1e293b] border-[#94a3b8]'
          }`}
        >
          Phân phối chương trình ({loadedSubjectsCount}/{ppctSummary.length} môn đã nạp)
        </button>
        <button
          type="button"
          onClick={() => {
            setTab('specialized');
            setNotice(null);
          }}
          className={`min-h-[44px] px-4 py-2 rounded font-semibold text-sm border inline-flex items-center gap-1.5 ${
            tab === 'specialized' ? 'bg-[#6d28d9] text-white border-[#6d28d9]' : 'bg-white text-[#1e293b] border-[#94a3b8]'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>
            Lớp học Chuyên đề{manualOverrideCount > 0 ? ` (${manualOverrideCount} đánh dấu PHT)` : ''}
          </span>
        </button>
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

      {/* TAB TKB */}
      {tab === 'tkb' && (
        <div className="space-y-4">
          <div className="ds-card overflow-hidden">
            <div className="bg-[#1e3a8a] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Nhập TKB từ Excel (hỗ trợ bộ 4 sheet TKB Đam San đối chiếu 2 chiều &amp; file mẫu chuẩn)</span>
              </div>
              <a
                href="/api/tkb-ppct/templates/tkb"
                className="text-xs bg-white text-[#1e3a8a] font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1.5 hover:bg-[#eff6ff]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải file mẫu TKB</span>
              </a>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Tên phiên bản TKB</label>
                  <input value={tkbName} onChange={(e) => setTkbName(e.target.value)} className="ds-input" />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Áp dụng từ tuần (tự nối đúng PPCT)</label>
                  {academicWeeks.length > 0 ? (
                    <SearchableSelect
                      options={academicWeeks.map((w) => {
                        const s = w.startDate.slice(0, 10).split('-');
                        const e = w.endDate.slice(0, 10).split('-');
                        return {
                          value: String(w.weekNumber),
                          label: `Tuần ${String(w.weekNumber).padStart(2, '0')} (${s[2]}/${s[1]} → ${e[2]}/${e[1]})`,
                          sublabel: `HK${w.semester}${w.isHoliday ? ' · Nghỉ lễ' : ''}`,
                        };
                      })}
                      value={String(tkbWeek)}
                      onChange={(val) => {
                        const num = Number(val) || 1;
                        setTkbWeek(num);
                        const wObj = academicWeeks.find((item) => item.weekNumber === num);
                        if (wObj) setTkbDate(wObj.startDate.slice(0, 10));
                      }}
                      searchPlaceholder="Gõ số tuần (VD: 19)..."
                    />
                  ) : (
                    <input type="number" min={1} max={40} value={tkbWeek} onChange={(e) => setTkbWeek(Number(e.target.value))} className="ds-input" />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Ngày bắt đầu áp dụng</label>
                  <DateInputVi value={tkbDate} onChange={setTkbDate} />
                </div>
              </div>

              <label className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-[#64748b] rounded-lg bg-[#f8fafc] hover:bg-[#eff6ff] cursor-pointer">
                <Upload className="w-7 h-7 text-[#2563eb] mb-2" />
                <span className="text-sm font-semibold text-[#0f172a]">
                  {tkbFile ? `Đã chọn: ${tkbFile.name}` : 'Bấm chọn tệp Excel Thời khóa biểu (.xlsx)'}
                </span>
                <span className="text-xs text-[#475569] mt-1">
                  Tự đọc mã môn - mã giáo viên, đối chiếu chéo 2 chiều sheet Lớp ↔ sheet Giáo viên và tự đồng bộ số tiết/tuần
                </span>
                <input
                  type="file"
                  accept=".xlsx"
                  className="hidden"
                  onChange={(e) => void handleTkbSelect(e.target.files?.[0] ?? null)}
                />
              </label>

              {tkbPreview && (
                <div className="p-4 rounded bg-[#f8fafc] border border-[#94a3b8] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm">
                      Nhận diện <strong className="text-[#065f46]">{tkbPreview.validCount} tiết hợp lệ</strong>
                      {tkbPreview.detectedFormat === 'damsan-4sheet' && (
                        <> · <strong className="text-[#1e3a8a]">Định dạng 4 sheet Đam San (khớp {tkbPreview.reconciledTeacherCodes ?? 0} mã GV)</strong></>
                      )}
                      {tkbPreview.warningCount > 0 && (
                        <> · <strong className="text-[#78350f]">{tkbPreview.warningCount} cảnh báo</strong></>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy || tkbPreview.validCount === 0}
                      onClick={() => void handleApplyTkb()}
                      className="ds-btn-primary"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{busy ? 'Đang áp dụng...' : 'Áp dụng TKB & Đồng bộ phân công'}</span>
                    </button>
                  </div>

                  {tkbPreview.warnings.length > 0 && (
                    <div className="p-3 rounded bg-[#fffbeb] border border-[#78350f] text-xs text-[#78350f] space-y-1 max-h-40 overflow-y-auto">
                      <div className="font-bold flex items-center gap-1">
                        <AlertTriangle className="w-4 h-4" />
                        Cảnh báo cần kiểm tra:
                      </div>
                      {tkbPreview.warnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="ds-card overflow-hidden">
            <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm">
                Ma trận Thời khóa biểu đang áp dụng ({entries.length} tiết)
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                {(
                  [
                    ['class-morning', 'Theo Lớp · Sáng'],
                    ['class-afternoon', 'Theo Lớp · Chiều'],
                    ['teacher-morning', 'Theo GV · Sáng'],
                    ['teacher-afternoon', 'Theo GV · Chiều'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setMatrixMode(mode)}
                    className={`px-2.5 py-1 rounded font-semibold transition ${
                      matrixMode === mode
                        ? 'bg-[#2563eb] text-white'
                        : 'bg-white/10 text-slate-200 hover:bg-white/20'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {entries.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[#475569]">
                Chưa có Thời khóa biểu nào được áp dụng cho năm học này.
              </div>
            ) : (() => {
              const targetShift: 'MORNING' | 'AFTERNOON' = matrixMode.endsWith('morning') ? 'MORNING' : 'AFTERNOON';
              const shiftEntries = entries.filter((e) => e.timeSlot.shift === targetShift);
              const days = [2, 3, 4, 5, 6, 7];
              const periods = [1, 2, 3, 4, 5];

              const shortTeacher = (fullName: string) => {
                const parts = fullName.trim().split(/\s+/);
                return parts.length <= 2 ? fullName : parts.slice(-2).join(' ');
              };

              if (matrixMode.startsWith('class-')) {
                const allClasses = Array.from(new Set(entries.map((e) => e.class.name))).sort((a, b) =>
                  a.localeCompare(b, 'vi', { numeric: true }),
                );
                const visibleClasses =
                  gradeFilter === 'ALL' ? allClasses : allClasses.filter((c) => c.startsWith(gradeFilter));

                const cellMap = new Map<string, TimetableEntry[]>();
                for (const e of shiftEntries) {
                  const key = `${e.timeSlot.dayOfWeek}-${e.timeSlot.periodNumber}-${e.class.name}`;
                  const arr = cellMap.get(key) ?? [];
                  arr.push(e);
                  cellMap.set(key, arr);
                }

                return (
                  <div>
                    <div className="px-4 py-2 bg-[#f8fafc] border-b border-[#cbd5e1] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#475569]">
                        Hiển thị <strong>{shiftEntries.length} tiết</strong> buổi {targetShift === 'MORNING' ? 'Sáng' : 'Chiều'} · Di chuột vào ô để xem đầy đủ tên môn và giáo viên
                      </span>
                      <div className="flex items-center gap-1">
                        {(['ALL', '10', '11', '12'] as const).map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => setGradeFilter(g)}
                            className={`px-2 py-0.5 rounded border font-semibold ${
                              gradeFilter === g
                                ? 'bg-[#1e3a8a] text-white border-[#1e3a8a]'
                                : 'bg-white text-[#334155] border-[#cbd5e1] hover:bg-[#f1f5f9]'
                            }`}
                          >
                            {g === 'ALL' ? `Tất cả (${allClasses.length})` : `Khối ${g}`}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="overflow-x-auto max-h-[620px]">
                      <table className="w-full border-collapse text-xs">
                        <thead className="bg-[#f1f5f9] text-[#0f172a] sticky top-0 z-20">
                          <tr>
                            <th className="border border-[#94a3b8] px-2 py-2 sticky left-0 bg-[#e2e8f0] z-30 w-14">Thứ</th>
                            <th className="border border-[#94a3b8] px-2 py-2 sticky left-14 bg-[#e2e8f0] z-30 w-10">Tiết</th>
                            {visibleClasses.map((cls) => (
                              <th key={cls} className="border border-[#94a3b8] px-2 py-2 text-center font-bold min-w-[76px]">
                                {cls}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {days.map((day, dIdx) =>
                            periods.map((p, pIdx) => (
                              <tr
                                key={`${day}-${p}`}
                                className={`${dIdx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'} ${
                                  pIdx === 4 ? 'border-b-2 border-b-[#64748b]' : ''
                                }`}
                              >
                                {pIdx === 0 && (
                                  <td
                                    rowSpan={5}
                                    className="border border-[#94a3b8] px-1.5 py-1 text-center font-bold text-[#1e3a8a] sticky left-0 bg-[#eff6ff] z-10 align-middle"
                                  >
                                    Thứ {day}
                                  </td>
                                )}
                                <td className="border border-[#cbd5e1] px-1.5 py-1 text-center font-mono font-semibold text-[#475569] sticky left-14 bg-[#f1f5f9] z-10">
                                  {p}
                                </td>
                                {visibleClasses.map((cls) => {
                                  const items = cellMap.get(`${day}-${p}-${cls}`) ?? [];
                                  if (items.length === 0) {
                                    return <td key={cls} className="border border-[#e2e8f0] px-1 py-1 text-center text-[#cbd5e1]"></td>;
                                  }
                                  const allSpecial = items.every(isSpecialPlaceholder);
                                  return (
                                    <td
                                      key={cls}
                                      title={items
                                        .map((it) =>
                                          isSpecialPlaceholder(it)
                                            ? `${specialLabel(it)} — Theo kế hoạch tuần`
                                            : `${it.subject.name} — ${it.teacher?.fullName ?? 'Chưa gán GV'}`,
                                        )
                                        .join('\n')}
                                      className={`border border-[#cbd5e1] px-1 py-1 text-center align-middle ${
                                        allSpecial ? 'bg-[#f1f5f9] hover:bg-[#e2e8f0]' : 'hover:bg-[#dbeafe]'
                                      }`}
                                    >
                                      {items.map((it) =>
                                        isSpecialPlaceholder(it) ? (
                                          <div key={it.id} className="leading-tight">
                                            <div className="font-bold text-[#334155]">{specialLabel(it)}</div>
                                            <div className="text-[9px] text-[#64748b] italic leading-tight">
                                              Theo kế hoạch tuần
                                            </div>
                                          </div>
                                        ) : (
                                          <div key={it.id} className="leading-tight">
                                            <div className="font-bold text-[#1e3a8a]">
                                              {it.subject.shortName || it.subject.name}
                                            </div>
                                            <div className="text-[10px] text-[#334155] truncate max-w-[74px] mx-auto">
                                              {it.teacher ? shortTeacher(it.teacher.fullName) : '—'}
                                            </div>
                                          </div>
                                        ),
                                      )}
                                    </td>
                                  );
                                })}
                              </tr>
                            )),
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              }

              // Chế độ Theo Giáo viên (Sáng / Chiều) — bỏ qua hoàn toàn các ô placeholder GDĐP / HĐTN-HN
              const teacherEntries = entries.filter((e) => !isSpecialPlaceholder(e) && e.teacher);
              const shiftTeacherEntries = shiftEntries.filter((e) => !isSpecialPlaceholder(e) && e.teacher);
              const allTeachers = Array.from(new Set(teacherEntries.map((e) => e.teacher!.fullName))).sort((a, b) =>
                a.localeCompare(b, 'vi'),
              );
              const q = teacherSearch.trim().toLowerCase();
              const visibleTeachers = q ? allTeachers.filter((t) => matchesVi(q, t)) : allTeachers;

              const tCellMap = new Map<string, TimetableEntry[]>();
              const tCountMap = new Map<string, number>();
              for (const e of shiftTeacherEntries) {
                const tName = e.teacher!.fullName;
                const key = `${tName}-${e.timeSlot.dayOfWeek}-${e.timeSlot.periodNumber}`;
                const arr = tCellMap.get(key) ?? [];
                arr.push(e);
                tCellMap.set(key, arr);
                tCountMap.set(tName, (tCountMap.get(tName) ?? 0) + 1);
              }

              return (
                <div>
                  <div className="px-4 py-2 bg-[#f8fafc] border-b border-[#cbd5e1] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-[#475569]">
                      TKB theo Giáo viên buổi {targetShift === 'MORNING' ? 'Sáng' : 'Chiều'} ({visibleTeachers.length} GV)
                    </span>
                    <input
                      value={teacherSearch}
                      onChange={(e) => setTeacherSearch(e.target.value)}
                      placeholder="Tìm tên giáo viên..."
                      className="px-2.5 py-1 rounded border border-[#94a3b8] bg-white text-xs w-56"
                    />
                  </div>
                  <div className="overflow-x-auto max-h-[620px]">
                    <table className="w-full border-collapse text-[11px]">
                      <thead className="bg-[#f1f5f9] text-[#0f172a] sticky top-0 z-20">
                        <tr>
                          <th rowSpan={2} className="border border-[#94a3b8] px-2 py-1.5 sticky left-0 bg-[#e2e8f0] z-30 min-w-[155px] text-left">
                            Giáo viên
                          </th>
                          <th rowSpan={2} className="border border-[#94a3b8] px-1.5 py-1.5 bg-[#e2e8f0] w-10 text-center">
                            Tiết
                          </th>
                          {days.map((day) => (
                            <th key={day} colSpan={5} className="border border-[#94a3b8] px-1 py-1 text-center font-bold bg-[#eff6ff] text-[#1e3a8a]">
                              Thứ {day}
                            </th>
                          ))}
                        </tr>
                        <tr>
                          {days.map((day) =>
                            periods.map((p) => (
                              <th key={`${day}-${p}`} className="border border-[#cbd5e1] px-1 py-0.5 text-center font-mono min-w-[44px]">
                                T{p}
                              </th>
                            )),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {visibleTeachers.map((tName, tIdx) => (
                          <tr key={tName} className={tIdx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'}>
                            <td className="border border-[#94a3b8] px-2 py-1.5 font-semibold text-[#0f172a] sticky left-0 bg-inherit z-10 whitespace-nowrap">
                              {tName}
                            </td>
                            <td className="border border-[#cbd5e1] px-1 py-1 text-center font-mono font-bold text-[#0f766e]">
                              {tCountMap.get(tName) ?? 0}
                            </td>
                            {days.map((day) =>
                              periods.map((p) => {
                                const items = tCellMap.get(`${tName}-${day}-${p}`) ?? [];
                                if (items.length === 0) {
                                  return <td key={`${day}-${p}`} className="border border-[#e2e8f0] px-0.5 py-1"></td>;
                                }
                                return (
                                  <td
                                    key={`${day}-${p}`}
                                    title={items.map((it) => `Lớp ${it.class.name} · ${it.subject.name}`).join('\n')}
                                    className="border border-[#cbd5e1] px-0.5 py-1 text-center bg-[#eff6ff] hover:bg-[#dbeafe]"
                                  >
                                    {items.map((it) => (
                                      <div key={it.id} className="leading-tight">
                                        <div className="font-bold text-[#1e3a8a]">{it.class.name}</div>
                                        <div className="text-[9px] text-[#475569]">{it.subject.shortName || ''}</div>
                                      </div>
                                    ))}
                                  </td>
                                );
                              }),
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* TAB PPCT */}
      {tab === 'ppct' && (
        <div className="space-y-4">
          <div className="ds-card overflow-hidden">
            <div className="bg-[#0f766e] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4" />
                <span>Nhập PPCT chuẩn Đam San V1 (chọn 1 môn hoặc nhiều file cùng lúc)</span>
              </div>
              <a
                href="/api/tkb-ppct/templates/ppct"
                className="text-xs bg-white text-[#0f766e] font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1.5 hover:bg-[#ecfdf5]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Tải file mẫu PPCT V1</span>
              </a>
            </div>
            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                <div>
                  <label className="block text-xs font-semibold mb-1">
                    Môn học (tùy chọn — mặc định tự đọc từ ô B4 sheet THONG_TIN)
                  </label>
                  <select
                    value={overrideSubjectId}
                    onChange={(e) => setOverrideSubjectId(e.target.value)}
                    className="ds-input"
                  >
                    <option value="">-- Tự nhận diện môn từ file Excel --</option>
                    {ppctSummary.map((s) => (
                      <option key={s.subjectId} value={s.subjectId}>
                        {s.subjectName}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="text-xs text-[#475569] bg-[#f8fafc] border border-[#cbd5e1] rounded p-3">
                  Hỗ trợ tải <strong>lần lượt từng môn</strong> hoặc <strong>chọn nhiều file cùng lúc</strong>. Khi tải lại 1 môn, hệ thống tự thay thế sạch riêng môn đó, giữ nguyên các môn khác.
                </div>
              </div>

              <label className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-[#64748b] rounded-lg bg-[#f8fafc] hover:bg-[#ecfdf5] cursor-pointer">
                <Upload className="w-7 h-7 text-[#0f766e] mb-2" />
                <span className="text-sm font-semibold text-[#0f172a]">
                  {ppctFiles.length > 0
                    ? `Đã chọn ${ppctFiles.length} tệp: ${ppctFiles.map((f) => f.name).join(', ')}`
                    : 'Bấm chọn 1 hoặc nhiều tệp Excel PPCT (.xlsx)'}
                </span>
                <span className="text-xs text-[#475569] mt-1">
                  Tự bung cả 2 sheet PPCT (Chính khóa) &amp; CHUYEN_DE (Chuyên đề học tập) theo cột Số tiết cho đủ 3 khối 10–11–12
                </span>
                <input
                  type="file"
                  accept=".xlsx"
                  multiple
                  className="hidden"
                  onChange={(e) => void handlePpctSelect(e.target.files)}
                />
              </label>

              {ppctPreview && (
                <div className="p-4 rounded bg-[#f8fafc] border border-[#94a3b8] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm">
                      Đọc được <strong className="text-[#065f46]">{ppctPreview.validCount} tiết PPCT hợp lệ</strong> từ {ppctPreview.fileCount} tệp
                      {ppctPreview.warningCount > 0 && (
                        <> · <strong className="text-[#78350f]">{ppctPreview.warningCount} cảnh báo</strong></>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={busy || ppctPreview.validCount === 0}
                      onClick={() => void handleApplyPpct()}
                      className="ds-btn-primary"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{busy ? 'Đang lưu...' : 'Lưu toàn bộ PPCT'}</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ppctPreview.fileSummaries.map((fs, i) => (
                      <span key={i} className="text-xs px-2.5 py-1 rounded bg-white border border-[#cbd5e1] font-medium">
                        {fs.fileName} → <strong>{fs.detectedSubject ?? 'Chưa rõ môn'}</strong> ({fs.count} tiết)
                      </span>
                    ))}
                  </div>
                  {ppctPreview.warnings.length > 0 && (
                    <div className="p-3 rounded bg-[#fffbeb] border border-[#78350f] text-xs text-[#78350f] space-y-1 max-h-36 overflow-y-auto">
                      {ppctPreview.warnings.map((w, i) => (
                        <div key={i}>• {w}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bảng trạng thái tiến độ nạp PPCT theo từng môn */}
          <div className="ds-card overflow-x-auto">
            <div className="bg-[#1e293b] text-white px-4 py-3 font-bold text-sm">
              Trạng thái nạp PPCT theo từng môn học ({loadedSubjectsCount}/{ppctSummary.length} môn đã có dữ liệu)
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f1f5f9] border-b border-[#94a3b8]">
                <tr>
                  <th className="px-3 py-2">Môn học</th>
                  <th className="px-3 py-2 text-center">Chính khóa (K10 / K11 / K12)</th>
                  <th className="px-3 py-2 text-center">Chuyên đề (K10 / K11 / K12)</th>
                  <th className="px-3 py-2 text-center">Trạng thái</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cbd5e1]">
                {ppctSummary.map((s) => (
                  <tr key={s.subjectId} className="hover:bg-[#f8fafc]">
                    <td className="px-3 py-2 font-semibold">{s.subjectName}</td>
                    <td className="px-3 py-2 text-center font-mono text-xs">
                      {s.core10} / {s.core11} / {s.core12}
                    </td>
                    <td className="px-3 py-2 text-center font-mono text-xs">
                      {s.spec10} / {s.spec11} / {s.spec12}
                    </td>
                    <td className="px-3 py-2 text-center">
                      {s.total > 0 ? (
                        <button
                          type="button"
                          onClick={() => setFilterSubjectId(s.subjectId)}
                          className="text-xs font-bold px-2.5 py-0.5 rounded bg-[#dcfce7] text-[#065f46] hover:underline"
                        >
                          Đã nạp ({s.total} tiết)
                        </button>
                      ) : (
                        <span className="text-xs px-2 py-0.5 rounded bg-[#f1f5f9] text-[#64748b]">Chưa nạp</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Chi tiết các tiết PPCT đã nạp */}
          <div className="ds-card overflow-x-auto">
            <div className="bg-[#1e293b] text-white px-4 py-3 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-sm">
                Chi tiết tiết PPCT ({lessons.filter((l) => matchesVi(ppctSearch, l.title, l.subject.name, `Tiet ${l.lessonNumber}`, `K${l.gradeLevel}`)).length}
                {ppctSearch.trim() ? ` / ${lessons.length}` : ''})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-52">
                  <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={ppctSearch}
                    onChange={(e) => setPpctSearch(e.target.value)}
                    placeholder="Tìm tên bài, số tiết, môn..."
                    className="w-full text-xs bg-white text-[#0f172a] rounded pl-8 pr-2.5 py-1.5 focus:outline-none"
                  />
                </div>
                <select
                  value={filterSubjectId}
                  onChange={(e) => setFilterSubjectId(e.target.value)}
                  className="text-xs bg-white text-[#0f172a] rounded px-2 py-1"
                >
                  <option value="">Tất cả môn</option>
                  {ppctSummary.map((s) => (
                    <option key={s.subjectId} value={s.subjectId}>{s.subjectName}</option>
                  ))}
                </select>
                <select
                  value={filterGrade}
                  onChange={(e) => setFilterGrade(e.target.value)}
                  className="text-xs bg-white text-[#0f172a] rounded px-2 py-1"
                >
                  <option value="">Tất cả khối</option>
                  <option value="10">Khối 10</option>
                  <option value="11">Khối 11</option>
                  <option value="12">Khối 12</option>
                </select>
              </div>
            </div>
            <table className="w-full text-sm text-left">
              <thead className="bg-[#f1f5f9] border-b border-[#94a3b8]">
                <tr>
                  <th className="px-3 py-2">Khối</th>
                  <th className="px-3 py-2">Môn học</th>
                  <th className="px-3 py-2">Loại</th>
                  <th className="px-3 py-2">Tiết</th>
                  <th className="px-3 py-2">Tên bài học</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#cbd5e1]">
                {lessons.filter((l) => matchesVi(ppctSearch, l.title, l.subject.name, `Tiet ${l.lessonNumber}`, `K${l.gradeLevel}`)).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-6 text-center text-[#475569]">
                      Chưa có dữ liệu PPCT theo bộ lọc đang chọn.
                    </td>
                  </tr>
                ) : (
                  lessons.filter((l) => matchesVi(ppctSearch, l.title, l.subject.name, `Tiet ${l.lessonNumber}`, `K${l.gradeLevel}`)).map((l) => (
                    <tr key={l.id} className="hover:bg-[#f8fafc]">
                      <td className="px-3 py-2 font-mono font-bold">K{l.gradeLevel}</td>
                      <td className="px-3 py-2 font-medium">{l.subject.name}</td>
                      <td className="px-3 py-2 text-xs">
                        {l.ppctType === 'SPECIALIZED' ? 'Chuyên đề' : 'Chính khóa'}
                      </td>
                      <td className="px-3 py-2 font-mono">Tiết {l.lessonNumber}</td>
                      <td className="px-3 py-2">{l.title}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB LỚP HỌC CHUYÊN ĐỀ (MÔN × LỚP) — 3 TRẠNG THÁI DỰ PHÒNG CHO PHT */}
      {tab === 'specialized' && (
        <div className="space-y-4">
          <div className="ds-card overflow-hidden">
            <div className="bg-[#6d28d9] text-white px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm flex items-center gap-2">
                <Layers className="w-4 h-4" />
                <span>Bảng đánh dấu Lớp học Chuyên đề (Môn × Lớp) — Dự phòng ưu tiên cho PHT</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetSpecializedAuto}
                  disabled={savingSpec || manualOverrideCount === 0}
                  className="text-xs bg-white/15 hover:bg-white/25 disabled:opacity-40 text-white font-semibold px-3 py-1.5 rounded inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Đặt lại Tự động</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveSpecializedMatrix()}
                  disabled={savingSpec || !specDirty}
                  className="text-xs bg-white text-[#6d28d9] hover:bg-[#f5f3ff] disabled:opacity-50 font-bold px-3.5 py-1.5 rounded inline-flex items-center gap-1.5 shadow-sm"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingSpec ? 'Đang lưu...' : 'Lưu đánh dấu Chuyên đề'}</span>
                </button>
              </div>
            </div>

            <div className="p-4 bg-[#f5f3ff] border-b border-[#ddd6fe] text-xs text-[#4c1d95] space-y-1.5">
              <div>
                <strong>Nguyên tắc 3 trạng thái (không tranh chấp với nhận diện tự động từ TKB):</strong> Bấm trực tiếp vào từng ô để xoay vòng giữa 3 trạng thái:
              </div>
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <span className="inline-flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-[#f8fafc] border border-[#cbd5e1] text-[#475569] font-semibold">Tự động</span>
                  <span>Hệ thống tự nhận diện theo TKB (mặc định).</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-[#7c3aed] text-white font-bold">✓ Bật CĐ (PHT)</span>
                  <span>Khóa chắc chắn lớp có học Chuyên đề (ưu tiên cao hơn TKB, hữu ích cho môn chia kỳ như Lịch sử 1,5t/tuần).</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded bg-[#fff1f2] border border-[#fda4af] text-[#be123c] font-bold">✕ Tắt CĐ (PHT)</span>
                  <span>Khóa chắc chắn lớp không học Chuyên đề, kể cả khi TKB học kì tăng lên 2 tiết/tuần.</span>
                </span>
              </div>
            </div>

            <div className="px-4 py-2.5 bg-[#f8fafc] border-b border-[#cbd5e1] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', '10', '11', '12'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSpecGradeFilter(g)}
                    className={`px-2.5 py-1 rounded border font-semibold ${
                      specGradeFilter === g
                        ? 'bg-[#6d28d9] text-white border-[#6d28d9]'
                        : 'bg-white text-[#334155] border-[#cbd5e1] hover:bg-[#f1f5f9]'
                    }`}
                  >
                    {g === 'ALL' ? `Toàn trường (${specMatrix?.classes.length ?? 0} lớp)` : `Khối ${g}`}
                  </button>
                ))}
              </div>

              <label className="inline-flex items-center gap-1.5 text-[#334155] font-medium cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={specOnlyHasPpct}
                  onChange={(e) => setSpecOnlyHasPpct(e.target.checked)}
                  className="rounded border-[#94a3b8]"
                />
                <span>Chỉ hiện các môn đã nạp PPCT Chuyên đề</span>
              </label>
            </div>

            {!specMatrix || specMatrix.classes.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[#475569]">
                Chưa có danh sách lớp học hoặc TKB cho năm học này.
              </div>
            ) : (() => {
              const visibleClasses =
                specGradeFilter === 'ALL'
                  ? specMatrix.classes
                  : specMatrix.classes.filter((c) => String(c.gradeLevel) === specGradeFilter);
              const visibleSubjects = specOnlyHasPpct
                ? specMatrix.subjects.filter((s) => s.hasSpecPpct)
                : specMatrix.subjects;

              return (
                <div className="overflow-x-auto max-h-[640px]">
                  <table className="w-full border-collapse text-xs">
                    <thead className="bg-[#f1f5f9] text-[#0f172a] sticky top-0 z-20">
                      <tr>
                        <th className="border border-[#94a3b8] px-3 py-2 text-left sticky left-0 bg-[#e2e8f0] z-30 min-w-[140px]">
                          Môn học
                        </th>
                        {visibleClasses.map((cls) => (
                          <th key={cls.id} className="border border-[#94a3b8] px-2 py-2 text-center font-bold min-w-[82px]">
                            {cls.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {visibleSubjects.map((subj, sIdx) => (
                        <tr key={subj.id} className={sIdx % 2 === 1 ? 'bg-[#f8fafc]' : 'bg-white'}>
                          <td className="border border-[#94a3b8] px-3 py-2 font-semibold text-[#0f172a] sticky left-0 bg-inherit z-10 whitespace-nowrap">
                            <div>{subj.name}</div>
                            {subj.hasSpecPpct ? (
                              <span className="text-[10px] font-semibold text-[#6d28d9]">Đã có PPCT CĐ</span>
                            ) : (
                              <span className="text-[10px] text-[#94a3b8]">Chưa nạp PPCT CĐ</span>
                            )}
                          </td>
                          {visibleClasses.map((cls) => {
                            const key = `${cls.id}-${subj.id}`;
                            const cell = specMatrix.cells[key];
                            const ov = specDraftOverrides[key];
                            const weekly = cell?.weeklyPeriods ?? 0;
                            const autoOn = cell?.autoHasSpecialized ?? false;

                            let pillClass = 'bg-[#f8fafc] text-[#64748b] border-[#e2e8f0] hover:border-[#94a3b8]';
                            let pillText = 'Tự động: Không';
                            if (ov === true) {
                              pillClass = 'bg-[#7c3aed] text-white border-[#6d28d9] font-bold shadow-sm';
                              pillText = '✓ Bật CĐ';
                            } else if (ov === false) {
                              pillClass = 'bg-[#fff1f2] text-[#be123c] border-[#fda4af] font-bold';
                              pillText = '✕ Tắt CĐ';
                            } else if (autoOn) {
                              pillClass = 'bg-[#f3e8ff] text-[#6b21a8] border-[#d8b4fe] font-semibold';
                              pillText = 'Auto: Có CĐ';
                            }

                            const tip = [
                              `Lớp ${cls.name} · ${subj.name}`,
                              `TKB hiện tại: ${weekly} tiết/tuần`,
                              `PPCT: ${cell?.coreTotal ?? 0} chính khóa + ${cell?.specTotal ?? 0} chuyên đề`,
                              `Tự động nhận diện: ${autoOn ? 'Có Chuyên đề' : 'Không'}`,
                              `Đánh dấu PHT: ${ov === true ? 'Bật thủ công' : ov === false ? 'Tắt thủ công' : 'Không (theo Tự động)'}`,
                              'Bấm để chuyển trạng thái.',
                            ].join('\n');

                            return (
                              <td key={cls.id} className="border border-[#cbd5e1] p-1 text-center align-middle">
                                <button
                                  type="button"
                                  title={tip}
                                  onClick={() => cycleSpecializedCell(key)}
                                  className={`w-full px-1.5 py-1.5 rounded border text-[11px] leading-tight transition ${pillClass}`}
                                >
                                  <div>{pillText}</div>
                                  <div className={`text-[10px] mt-0.5 ${ov === true ? 'text-purple-100' : 'text-[#64748b]'}`}>
                                    {weekly > 0 ? `${weekly}t/tuần` : '—'}
                                  </div>
                                </button>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
}
