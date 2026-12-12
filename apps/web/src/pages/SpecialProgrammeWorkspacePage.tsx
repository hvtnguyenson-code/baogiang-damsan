import { pickWorkingYear, useWorkingYear } from '../lib/working-year';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type {
  GddpWorkbookInspectionResponse,
  GddpWorkbookPreviewResponse,
  HdtnWorkbookInspectionResponse,
  HdtnWorkbookPreviewResponse,
  ProgrammeWorkspaceDetailResponse,
  ProgrammeWorkspaceOccurrence,
} from '@baogiang/contracts';
import { Button } from '../components/ui/button';
import { ProgrammeCoordinatorPanel } from '../components/ProgrammeCoordinatorPanel';
import { ErrorFeedback, InlineAlert } from '../components/ui/feedback';
import {
  DataTable,
  EmptyState,
  PageHeader,
  PageLoading,
  QueryFailure,
  SelectField,
} from '../components/ui/management';
import { ApiError } from '../lib/api-client';
import {
  createCommandId,
  programmePlanningApi,
} from '../lib/programme-planning-api';

type WorkflowTab = 'hdtn' | 'gddp' | 'review' | 'coordinators';

function formatCivilDate(value?: string | null): string {
  if (!value) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function scopeLabel(mode: string): string {
  switch (mode) {
    case 'CLASS':
      return 'Theo lớp';
    case 'GRADE':
      return 'Theo khối';
    case 'SCHOOL_WIDE':
      return 'Toàn trường';
    default:
      return 'Không xác định';
  }
}

function planStatusLabel(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Bản nháp';
    case 'PUBLISHED':
      return 'Đã ban hành';
    case 'SUPERSEDED':
      return 'Đã thay thế';
    default:
      return 'Trạng thái không xác định';
  }
}

function occurrenceStatusLabel(status: string): string {
  switch (status) {
    case 'DRAFT':
      return 'Bản nháp';
    case 'PUBLISHED':
      return 'Đã ban hành';
    case 'CANCELLED':
      return 'Đã hủy';
    case 'SUPERSEDED':
      return 'Đã thay thế';
    default:
      return 'Trạng thái không xác định';
  }
}

export function SpecialProgrammeWorkspacePage({ canAssignCoordinators: canAssign = false }: { canAssignCoordinators?: boolean } = {}) {
  const queryClient = useQueryClient();

  const working = useWorkingYear();
  const [selectedAcademicYearId, setSelectedAcademicYearId] = useState<string>('');
  const [activeTab, setActiveTab] = useState<WorkflowTab>('hdtn');
  const [selectedMasterId, setSelectedMasterId] = useState<string | null>(null);

  // File & import state for HĐTN
  const [hdtnFile, setHdtnFile] = useState<File | null>(null);
  const [hdtnInspectResult, setHdtnInspectResult] = useState<HdtnWorkbookInspectionResponse | null>(null);
  const [hdtnPreviewResult, setHdtnPreviewResult] = useState<HdtnWorkbookPreviewResponse | null>(null);
  const [hdtnConfirmOpen, setHdtnConfirmOpen] = useState(false);

  // File & import state for GDĐP
  const [gddpFile, setGddpFile] = useState<File | null>(null);
  const [gddpGradeLevel, setGddpGradeLevel] = useState<number | undefined>(undefined);
  const [gddpInspectResult, setGddpInspectResult] = useState<GddpWorkbookInspectionResponse | null>(null);
  const [gddpPreviewResult, setGddpPreviewResult] = useState<GddpWorkbookPreviewResponse | null>(null);
  const [gddpConfirmOpen, setGddpConfirmOpen] = useState(false);

  // Dialog & operation states
  const [publishPlanConfirmOpen, setPublishPlanConfirmOpen] = useState(false);
  const [materializeTarget, setMaterializeTarget] = useState<ProgrammeWorkspaceOccurrence | null>(null);

  // Notice states
  const [workflowError, setWorkflowError] = useState<Error | string | null>(null);
  const [workflowSuccess, setWorkflowSuccess] = useState<string | null>(null);

  // Idempotency command state (in-memory per page session)
  const hdtnConfirmCommandRef = useRef<{ id: string; key: string } | null>(null);
  const gddpConfirmCommandRef = useRef<{ id: string; key: string } | null>(null);
  const actionCommandsRef = useRef<Map<string, string>>(new Map());

  function getOrCreateActionCommandId(key: string): string {
    const existing = actionCommandsRef.current.get(key);
    if (existing) return existing;
    const newId = createCommandId();
    actionCommandsRef.current.set(key, newId);
    return newId;
  }

  function clearActionCommandId(key: string): void {
    actionCommandsRef.current.delete(key);
  }

  // 1. Query workspace options
  const optionsQuery = useQuery({
    queryKey: ['programme-workspace-options', selectedAcademicYearId],
    queryFn: () => programmePlanningApi.getWorkspaceOptions(selectedAcademicYearId || undefined),
  });

  const academicYears = optionsQuery.data?.academicYears ?? [];
  const masters = optionsQuery.data?.masters ?? [];

  // Effective year
  const effectiveYearId = academicYears.some(year => year.id === selectedAcademicYearId) ? selectedAcademicYearId : pickWorkingYear(academicYears, working, academicYears[0]?.id);
  useEffect(() => {
    if (working.enabled && working.yearId && effectiveYearId && effectiveYearId !== selectedAcademicYearId) setSelectedAcademicYearId(effectiveYearId);
  }, [effectiveYearId, selectedAcademicYearId, working.enabled, working.yearId]);

  // Filter masters by effective year
  const visibleMasters = effectiveYearId
    ? masters.filter((m) => m.academicYearId === effectiveYearId)
    : [];

  // 2. Query workspace detail for selected master
  const detailQuery = useQuery({
    queryKey: ['programme-workspace-detail', selectedMasterId],
    queryFn: () => programmePlanningApi.getWorkspaceMasterDetail(selectedMasterId!),
    enabled: Boolean(selectedMasterId),
  });

  // Mutations
  const inspectMutation = useMutation({
    mutationFn: async ({ kind, file }: { kind: 'hdtn' | 'gddp'; file: File }) => {
      setWorkflowError(null);
      setWorkflowSuccess(null);
      if (kind === 'hdtn') {
        const res = await programmePlanningApi.inspectHdtnWorkbook(file);
        setHdtnInspectResult(res);
        return res;
      } else {
        const res = await programmePlanningApi.inspectGddpWorkbook(file);
        setGddpInspectResult(res);
        return res;
      }
    },
    onError: (err) => {
      const msg = err instanceof Error ? err : new Error('Lỗi khi kiểm tra tệp.');
      setWorkflowError(msg);
    },
  });

  const previewMutation = useMutation({
    mutationFn: async ({ kind, file }: { kind: 'hdtn' | 'gddp'; file: File }) => {
      setWorkflowError(null);
      setWorkflowSuccess(null);
      if (kind === 'hdtn') {
        hdtnConfirmCommandRef.current = null;
        const res = await programmePlanningApi.previewHdtnWorkbook(file, effectiveYearId);
        setHdtnPreviewResult(res);
        return res;
      } else {
        gddpConfirmCommandRef.current = null;
        const res = await programmePlanningApi.previewGddpWorkbook(file, effectiveYearId, gddpGradeLevel);
        setGddpPreviewResult(res);
        return res;
      }
    },
    onError: (err) => {
      const msg = err instanceof Error ? err : new Error('Lỗi khi xem trước kế hoạch.');
      setWorkflowError(msg);
    },
  });

  const confirmMutation = useMutation({
    mutationFn: async (kind: 'hdtn' | 'gddp') => {
      setWorkflowError(null);
      setWorkflowSuccess(null);

      if (kind === 'hdtn') {
        if (!hdtnFile || !hdtnPreviewResult) throw new Error('Chưa có tệp hoặc kết quả xem trước');
        const actionKey = `${effectiveYearId}:${hdtnPreviewResult.previewFingerprint}`;
        if (!hdtnConfirmCommandRef.current || hdtnConfirmCommandRef.current.key !== actionKey) {
          hdtnConfirmCommandRef.current = { id: createCommandId(), key: actionKey };
        }
        const commandId = hdtnConfirmCommandRef.current.id;

        try {
          const res = await programmePlanningApi.confirmHdtnWorkbook(hdtnFile, {
            academicYearId: effectiveYearId,
            expectedPreviewFingerprint: hdtnPreviewResult.previewFingerprint,
            commandId,
          });
          hdtnConfirmCommandRef.current = null;
          return res;
        } catch (err) {
          if (!(err instanceof ApiError && err.statusCode === 0)) {
            hdtnConfirmCommandRef.current = null;
          }
          throw err;
        }
      } else {
        if (!gddpFile || !gddpPreviewResult) throw new Error('Chưa có tệp hoặc kết quả xem trước');
        if (typeof gddpPreviewResult.gradeLevel !== 'number') {
          throw new Error('Chưa xác định được khối lớp từ kết quả xem trước.');
        }
        const actionKey = `${effectiveYearId}:${gddpPreviewResult.gradeLevel}:${gddpPreviewResult.previewFingerprint}`;
        if (!gddpConfirmCommandRef.current || gddpConfirmCommandRef.current.key !== actionKey) {
          gddpConfirmCommandRef.current = { id: createCommandId(), key: actionKey };
        }
        const commandId = gddpConfirmCommandRef.current.id;

        try {
          const res = await programmePlanningApi.confirmGddpWorkbook(gddpFile, {
            academicYearId: effectiveYearId,
            gradeLevel: gddpPreviewResult.gradeLevel,
            expectedPreviewFingerprint: gddpPreviewResult.previewFingerprint,
            commandId,
          });
          gddpConfirmCommandRef.current = null;
          return res;
        } catch (err) {
          if (!(err instanceof ApiError && err.statusCode === 0)) {
            gddpConfirmCommandRef.current = null;
          }
          throw err;
        }
      }
    },
    onSuccess: (data) => {
      setWorkflowSuccess(
        `Đã tạo thành công bản nháp kế hoạch (${data.topicItemCount} chủ đề, ${data.occurrenceCount} hoạt động).`,
      );
      setHdtnConfirmOpen(false);
      setGddpConfirmOpen(false);
      setSelectedMasterId(data.programmeMasterId);
      setActiveTab('review');
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-options'] });
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', data.programmeMasterId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.statusCode === 409) {
        setWorkflowError(
          'Dữ liệu kế hoạch đã thay đổi hoặc phiên bản xem trước không còn hợp lệ. Hãy kiểm tra hoặc xem trước lại.',
        );
      } else {
        const msg = err instanceof Error ? err : new Error('Không thể xác nhận tạo bản nháp.');
        setWorkflowError(msg);
      }
    },
  });

  const publishPlanMutation = useMutation({
    mutationFn: async ({ planVersionId, expectedRevision }: { planVersionId: string; expectedRevision: number }) => {
      setWorkflowError(null);
      setWorkflowSuccess(null);
      const actionKey = `publish-plan:${planVersionId}:${expectedRevision}`;
      const commandId = getOrCreateActionCommandId(actionKey);
      try {
        const res = await programmePlanningApi.publishPlanVersion(planVersionId, {
          expectedRevision,
          commandId,
        });
        clearActionCommandId(actionKey);
        return res;
      } catch (err) {
        if (!(err instanceof ApiError && err.statusCode === 0)) {
          clearActionCommandId(actionKey);
        }
        throw err;
      }
    },
    onSuccess: () => {
      setWorkflowSuccess('Đã ban hành kế hoạch thành công.');
      setPublishPlanConfirmOpen(false);
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-options'] });
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', selectedMasterId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.statusCode === 409) {
        setWorkflowError('Phiên bản kế hoạch đã thay đổi trước khi ban hành. Đang tải lại dữ liệu mới nhất.');
        void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', selectedMasterId] });
      } else {
        const msg = err instanceof Error ? err : new Error('Không thể ban hành kế hoạch.');
        setWorkflowError(msg);
      }
    },
  });

  const publishOccurrenceMutation = useMutation({
    mutationFn: async ({ occurrenceId, expectedRevision }: { occurrenceId: string; expectedRevision: number }) => {
      setWorkflowError(null);
      setWorkflowSuccess(null);
      const actionKey = `publish-occurrence:${occurrenceId}:${expectedRevision}`;
      const commandId = getOrCreateActionCommandId(actionKey);
      try {
        const res = await programmePlanningApi.publishOccurrence(occurrenceId, {
          expectedRevision,
          commandId,
        });
        clearActionCommandId(actionKey);
        return res;
      } catch (err) {
        if (!(err instanceof ApiError && err.statusCode === 0)) {
          clearActionCommandId(actionKey);
        }
        throw err;
      }
    },
    onSuccess: () => {
      setWorkflowSuccess('Đã ban hành hoạt động thành công.');
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', selectedMasterId] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.statusCode === 409) {
        setWorkflowError('Hoạt động đã được cập nhật trước đó. Đang làm mới dữ liệu.');
        void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', selectedMasterId] });
      } else {
        const msg = err instanceof Error ? err : new Error('Không thể ban hành hoạt động.');
        setWorkflowError(msg);
      }
    },
  });

  const materializeMutation = useMutation({
    mutationFn: async (occurrenceId: string) => {
      setWorkflowError(null);
      setWorkflowSuccess(null);
      const actionKey = `materialize:${occurrenceId}`;
      const commandId = getOrCreateActionCommandId(actionKey);
      try {
        const res = await programmePlanningApi.materializeOccurrence(occurrenceId, {
          commandId,
        });
        clearActionCommandId(actionKey);
        return res;
      } catch (err) {
        if (!(err instanceof ApiError && err.statusCode === 0)) {
          clearActionCommandId(actionKey);
        }
        throw err;
      }
    },
    onSuccess: () => {
      setWorkflowSuccess('Đã đưa hoạt động vào lịch vận hành thành công.');
      setMaterializeTarget(null);
      void queryClient.invalidateQueries({ queryKey: ['programme-workspace-detail', selectedMasterId] });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err : new Error('Không thể đưa hoạt động vào lịch vận hành.');
      setWorkflowError(msg);
    },
  });

  // Handlers
  const handleHdtnFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setWorkflowError(null);
    setWorkflowSuccess(null);
    setHdtnInspectResult(null);
    setHdtnPreviewResult(null);
    setHdtnConfirmOpen(false);
    hdtnConfirmCommandRef.current = null;
    const file = e.target.files?.[0] ?? null;
    setHdtnFile(file);
  };

  const handleGddpFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setWorkflowError(null);
    setWorkflowSuccess(null);
    setGddpInspectResult(null);
    setGddpPreviewResult(null);
    setGddpConfirmOpen(false);
    gddpConfirmCommandRef.current = null;
    const file = e.target.files?.[0] ?? null;
    setGddpFile(file);
  };

  if (optionsQuery.isPending || (working.enabled && working.yearId && Boolean(effectiveYearId) && effectiveYearId !== selectedAcademicYearId)) {
    return <PageLoading />;
  }

  if (optionsQuery.isError) {
    return <QueryFailure error={optionsQuery.error} retry={() => void optionsQuery.refetch()} />;
  }

  return (
    <div className="management-page special-programme-workspace">
      <PageHeader
        eyebrow="QUẢN TRỊ KẾ HOẠCH ĐẶC THÙ"
        title="Kế hoạch HĐTN-HN và GDĐP"
      >
        Quản lý Hoạt động trải nghiệm, hướng nghiệp (HĐTN-HN) và Giáo dục địa phương (GDĐP): nhập tệp, rà soát bản nháp, ban hành kế hoạch và đưa hoạt động vào lịch vận hành.
      </PageHeader>

      {/* Thông báo toàn cục */}
      {workflowError && (
        <>
          {typeof workflowError === 'string' ? <InlineAlert title="Chưa hoàn thành thao tác">{workflowError}</InlineAlert> : <ErrorFeedback title="Chưa hoàn thành thao tác" error={workflowError} />}
          <p>Chưa xác nhận được kết quả thao tác. Kiểm tra lại dữ liệu trước khi tiếp tục.</p>
        </>
      )}
      {workflowSuccess && (
        <InlineAlert title="Thành công" tone="success">
          <p>{workflowSuccess}</p>
        </InlineAlert>
      )}

      {academicYears.length === 0 && <EmptyState title="Chưa có năm học trong phạm vi được giao" message="Liên hệ cán bộ quản trị để kiểm tra dữ liệu năm học và phân quyền." />}
      {/* A. Chọn năm học */}
      <section className="form-field" style={{ maxWidth: '420px', marginBottom: '24px' }}>
        <SelectField
          label="Năm học"
          id="academic-year-select"
          value={effectiveYearId}
          onChange={(e) => {
            const nextYear = e.target.value;
            working.selectYear(nextYear);
            setSelectedAcademicYearId(nextYear);
            setSelectedMasterId(null);
            setHdtnInspectResult(null);
            setHdtnPreviewResult(null);
            setHdtnConfirmOpen(false);
            hdtnConfirmCommandRef.current = null;
            setGddpInspectResult(null);
            setGddpPreviewResult(null);
            setGddpConfirmOpen(false);
            gddpConfirmCommandRef.current = null;
            setPublishPlanConfirmOpen(false);
            setMaterializeTarget(null);
            actionCommandsRef.current.clear();
            setWorkflowError(null);
            setWorkflowSuccess(null);
          }}
        >
          <option value="">Chọn năm học</option>
          {academicYears.map((year) => (
            <option key={year.id} value={year.id}>
              {year.name} ({year.code})
            </option>
          ))}
        </SelectField>
      </section>

      {/* B. Tab Navigation */}
      <nav className="secondary-nav" aria-label="Luồng nghiệp vụ chương trình đặc thù">
        <button
          type="button"
          className={activeTab === 'hdtn' ? 'active' : ''}
          onClick={() => {
            setActiveTab('hdtn');
            setWorkflowError(null);
          }}
        >
          Hoạt động trải nghiệm, hướng nghiệp (HĐTN-HN)
        </button>
        <button
          type="button"
          className={activeTab === 'gddp' ? 'active' : ''}
          onClick={() => {
            setActiveTab('gddp');
            setWorkflowError(null);
          }}
        >
          Giáo dục địa phương (GDĐP)
        </button>
        <button
          type="button"
          className={activeTab === 'review' ? 'active' : ''}
          onClick={() => {
            setActiveTab('review');
            setWorkflowError(null);
          }}
        >
          Rà soát và vận hành kế hoạch {selectedMasterId ? '★' : ''}
        </button>
        {canAssign && <button type="button" className={activeTab === 'coordinators' ? 'active' : ''} onClick={() => { setActiveTab('coordinators'); setWorkflowError(null); }}>Phân công điều phối</button>}
      </nav>

      {canAssign && activeTab === 'coordinators' && <section className="workspace-section">
        <h2>Phân công điều phối GDĐP, HĐTN-HN</h2>
        <SelectField label="Chương trình cần phân công" id="coordinator-master" value={visibleMasters.some(master => master.id === selectedMasterId) ? selectedMasterId ?? '' : ''} onChange={event => setSelectedMasterId(event.target.value || null)}>
          <option value="">Chọn chương trình</option>
          {visibleMasters.map(master => <option key={master.id} value={master.id}>{master.label}</option>)}
        </SelectField>
        {!effectiveYearId ? <p>Chọn năm học làm việc trước.</p> : visibleMasters.length === 0 ? <p>Nhập kế hoạch chương trình trước khi phân công giáo viên điều phối.</p> : null}
        {selectedMasterId && visibleMasters.some(master => master.id === selectedMasterId) && <ProgrammeCoordinatorPanel key={selectedMasterId} masterId={selectedMasterId} />}
      </section>}

      {/* TAB 1: HĐTN-HN */}
      {activeTab === 'hdtn' && (
        <div className="workspace-section">
          <h2>Nhập kế hoạch Hoạt động trải nghiệm, hướng nghiệp</h2>
          <p className="muted-copy">
            Tải tệp bảng tính Excel (.xlsx) chuẩn quy cách phân công HĐTN-HN để kiểm tra cấu trúc và tạo bản nháp.
          </p>

          <div className="form-section">
            <div className="form-field" style={{ maxWidth: '460px' }}>
              <label className="form-field__label" htmlFor="hdtn-file-input">
                Chọn tệp Excel (.xlsx)
              </label>
              <input
                id="hdtn-file-input"
                type="file"
                accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleHdtnFileChange}
                className="form-field__input"
              />
              <p className="form-field__hint">
                Trạng thái:{' '}
                <strong>{hdtnFile ? `Đã chọn tệp: ${hdtnFile.name}` : 'Chưa chọn tệp'}</strong>
              </p>
            </div>

            <div className="form-actions" style={{ marginTop: '16px' }}>
              <Button
                type="button"
                variant="secondary"
                disabled={!hdtnFile || inspectMutation.isPending}
                loading={inspectMutation.isPending}
                onClick={() => hdtnFile && inspectMutation.mutate({ kind: 'hdtn', file: hdtnFile })}
              >
                Kiểm tra tệp
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={
                  !effectiveYearId || !hdtnFile ||
                  previewMutation.isPending ||
                  (hdtnInspectResult && !hdtnInspectResult.dataSheetFound) ||
                  (hdtnInspectResult?.issues.some((i) => i.severity === 'BLOCKER') ?? false)
                }
                loading={previewMutation.isPending}
                onClick={() => hdtnFile && previewMutation.mutate({ kind: 'hdtn', file: hdtnFile })}
              >
                Xem trước kế hoạch
              </Button>
            </div>
          </div>

          {/* HĐTN Inspect Result */}
          {hdtnInspectResult && (
            <section className="repeat-item" aria-labelledby="hdtn-inspect-heading" style={{ marginTop: '24px' }}>
              <h3 id="hdtn-inspect-heading">Kết quả kiểm tra tệp</h3>
              <p>Tệp: <strong>{hdtnInspectResult.sourceFileName}</strong></p>
              <p>
                Trang dữ liệu hợp lệ:{' '}
                <strong>{hdtnInspectResult.dataSheetFound ? 'Đã tìm thấy trang dữ liệu' : 'Chưa tìm thấy trang dữ liệu chuẩn'}</strong>
              </p>

              <h4>Các trang tính trong tệp:</h4>
              <ul style={{ paddingLeft: '20px' }}>
                {hdtnInspectResult.sheets.map((s) => (
                  <li key={s.name}>
                    <strong>{s.name}</strong>: {s.rowCount} dòng, {s.columnCount} cột{' '}
                    {s.isDataSheet ? '(Trang dữ liệu chính)' : ''}
                    {s.headers.length > 0 && (
                      <small className="table-secondary">Tiêu đề cột: {s.headers.join(' | ')}</small>
                    )}
                  </li>
                ))}
              </ul>

              {hdtnInspectResult.issues.length > 0 && (
                <div style={{ marginTop: '16px' }}>
                  <h4>Vấn đề phát hiện khi kiểm tra tệp:</h4>
                  {renderIssues(hdtnInspectResult.issues)}
                </div>
              )}
            </section>
          )}

          {/* HĐTN Preview Result */}
          {hdtnPreviewResult && (
            <section className="repeat-item" aria-labelledby="hdtn-preview-heading" style={{ marginTop: '24px' }}>
              <h3 id="hdtn-preview-heading">Xem trước kế hoạch HĐTN-HN</h3>
              <dl className="register-summary" style={{ marginBlock: '12px 16px' }}>
                <div>
                  <dt>Tệp nguồn</dt>
                  <dd>{hdtnPreviewResult.sourceFileName}</dd>
                </div>
                <div>
                  <dt>Trang tính</dt>
                  <dd>{hdtnPreviewResult.sheetName}</dd>
                </div>
                <div>
                  <dt>Tổng số hoạt động dự kiến</dt>
                  <dd>{hdtnPreviewResult.totalRows}</dd>
                </div>
                <div>
                  <dt>Điều kiện tạo bản nháp</dt>
                  <dd>
                    {hdtnPreviewResult.canConfirm ? (
                      <span className="status-cue status-cue--ok">Đủ điều kiện tạo bản nháp</span>
                    ) : (
                      <span className="status-cue status-cue--error">Cần xử lý các lỗi trước khi xác nhận</span>
                    )}
                  </dd>
                </div>
              </dl>

              {hdtnPreviewResult.issues.length > 0 && (
                <div style={{ marginBlock: '16px' }}>
                  <h4>Vấn đề cần lưu ý:</h4>
                  {renderIssues(hdtnPreviewResult.issues)}
                </div>
              )}

              <h4>Chi tiết các hoạt động xem trước:</h4>
              <DataTable
                label="Bảng xem trước hoạt động HĐTN-HN"
                headings={['Tuần / Ngày', 'Quy mô / Lớp', 'Tiết học', 'Chủ đề', 'Giáo viên phân công']}
              >
                {hdtnPreviewResult.rows.map((row, idx) => (
                  <tr key={idx}>
                    <td>
                      <strong>Tuần {row.weekFrom === row.weekTo ? row.weekFrom : `${row.weekFrom} – ${row.weekTo}`}</strong>
                      {row.slots.length > 0 && (
                        <small className="table-secondary">
                          {formatCivilDate(row.slots[0].civilDate)}
                        </small>
                      )}
                    </td>
                    <td>
                      <strong>{scopeLabel(row.organizingScope)}</strong>
                      {row.targetClassCodes.length > 0 && (
                        <small className="table-secondary">Lớp: {row.targetClassCodes.join(', ')}</small>
                      )}
                      {row.gradeLevel && (
                        <small className="table-secondary">Khối {row.gradeLevel}</small>
                      )}
                    </td>
                    <td>
                      {row.slots.map((s, sIdx) => (
                        <div key={sIdx}>
                          {s.periodNumber == null ? 'Chưa xác định số tiết' : `Tiết ${s.periodNumber}`}
                          {s.startTime && s.endTime && ` (${s.startTime} - ${s.endTime})`}
                        </div>
                      ))}
                    </td>
                    <td>
                      <strong>{row.topicTitle}</strong>
                    </td>
                    <td>
                      {row.resolvedTeachers.length > 0 ? (
                        row.resolvedTeachers.map((t) => (
                          <div key={t.matchedUserId}>
                            {t.displayName}
                            {t.staffCode && <small className="table-secondary"> ({t.staffCode})</small>}
                          </div>
                        ))
                      ) : (
                        <span className="muted-copy">{row.enteredTeacherText || 'Chưa xác định'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </DataTable>

              {/* Confirm Dialog / Panel */}
              <div style={{ marginTop: '24px', borderTop: '1px solid #c9d4da', paddingTop: '16px' }}>
                {!hdtnConfirmOpen ? (
                  <Button
                    type="button"
                    variant="primary"
                    disabled={!hdtnPreviewResult.canConfirm || confirmMutation.isPending}
                    onClick={() => setHdtnConfirmOpen(true)}
                  >
                    Xác nhận tạo bản nháp
                  </Button>
                ) : (
                  <div className="decision-confirm" role="region" aria-label="Xác nhận tạo bản nháp kế hoạch HĐTN-HN">
                    <h3>Xác nhận tạo bản nháp kế hoạch</h3>
                    <p style={{ fontWeight: 600 }}>Lưu ý quan trọng trước khi xác nhận:</p>
                    <ul style={{ paddingLeft: '20px', marginBlock: '8px 16px' }}>
                      <li>Thao tác này chỉ tạo <strong>BẢN NHÁP</strong> kế hoạch trong hệ thống;</li>
                      <li>Chưa ban hành kế hoạch chính thức;</li>
                      <li>Chưa đưa vào lịch hoạt động chính thức của nhà trường;</li>
                      <li>Chưa ghi nhận các tiết đã thực hiện;</li>
                      <li>Chưa phát sinh định mức hoặc khối lượng công việc cho giáo viên.</li>
                    </ul>
                    <div className="form-actions">
                      <Button
                        type="button"
                        variant="primary"
                        loading={confirmMutation.isPending}
                        onClick={() => confirmMutation.mutate('hdtn')}
                      >
                        Xác nhận lưu bản nháp
                      </Button>
                      <Button
                        type="button"
                        variant="quiet"
                        disabled={confirmMutation.isPending}
                        onClick={() => setHdtnConfirmOpen(false)}
                      >
                        Hủy
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: GDĐP */}
      {activeTab === 'gddp' && (
        <div className="workspace-section">
          <h2>Nhập kế hoạch Giáo dục địa phương</h2>
          <p className="muted-copy">
            Chọn tệp Excel (.xlsx) kế hoạch GDĐP theo khối. Cột Giáo viên dạy nhận họ tên, tên đăng nhập hoặc mã nhân sự nếu có. Nếu nhiều giáo viên, phân cách bằng dấu chấm phẩy.
          </p>

          <div className="form-section">
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '16px', alignItems: 'start' }}>
              <div className="form-field">
                <label className="form-field__label" htmlFor="gddp-file-input">
                  Chọn tệp Excel (.xlsx)
                </label>
                <input
                  id="gddp-file-input"
                  type="file"
                  accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                  onChange={handleGddpFileChange}
                  className="form-field__input"
                />
                <p className="form-field__hint">
                  Trạng thái:{' '}
                  <strong>{gddpFile ? `Đã chọn tệp: ${gddpFile.name}` : 'Chưa chọn tệp'}</strong>
                </p>
              </div>

              <div className="form-field">
                <SelectField
                  label="Khối lớp (tùy chọn / để trống để tự nhận diện)"
                  id="gddp-grade-select"
                  value={gddpGradeLevel === undefined ? '' : String(gddpGradeLevel)}
                  onChange={(e) => {
                    const val = e.target.value;
                    setGddpGradeLevel(val ? Number(val) : undefined);
                    setGddpPreviewResult(null);
                    setGddpConfirmOpen(false);
                    gddpConfirmCommandRef.current = null;
                    setWorkflowError(null);
                    setWorkflowSuccess(null);
                  }}
                >
                  <option value="">Tự động nhận diện từ tệp</option>
                  <option value="10">Khối 10</option>
                  <option value="11">Khối 11</option>
                  <option value="12">Khối 12</option>
                </SelectField>
              </div>
            </div>

            <div className="form-actions" style={{ marginTop: '16px' }}>
              <Button
                type="button"
                variant="secondary"
                disabled={!gddpFile || inspectMutation.isPending}
                loading={inspectMutation.isPending}
                onClick={() => gddpFile && inspectMutation.mutate({ kind: 'gddp', file: gddpFile })}
              >
                Kiểm tra tệp
              </Button>
              <Button
                type="button"
                variant="primary"
                disabled={
                  !effectiveYearId || !gddpFile ||
                  previewMutation.isPending ||
                  (gddpInspectResult && !gddpInspectResult.dataSheetFound) ||
                  (gddpInspectResult?.issues.some((i) => i.severity === 'BLOCKER') ?? false)
                }
                loading={previewMutation.isPending}
                onClick={() => gddpFile && previewMutation.mutate({ kind: 'gddp', file: gddpFile })}
              >
                Xem trước kế hoạch
              </Button>
            </div>
          </div>

          {/* GDĐP Inspect Result */}
          {gddpInspectResult && (
            <section className="repeat-item" aria-labelledby="gddp-inspect-heading" style={{ marginTop: '24px' }}>
              <h3 id="gddp-inspect-heading">Kết quả kiểm tra tệp GDĐP</h3>
              <p>Tệp: <strong>{gddpInspectResult.sourceFileName}</strong></p>
              <p>
                Trang dữ liệu hợp lệ:{' '}
                <strong>{gddpInspectResult.dataSheetFound ? 'Đã tìm thấy trang dữ liệu' : 'Chưa tìm thấy trang dữ liệu chuẩn'}</strong>
              </p>

              <h4>Các trang tính trong tệp:</h4>
              <ul style={{ paddingLeft: '20px' }}>
                {gddpInspectResult.sheets.map((s) => (
                  <li key={s.name}>
                    <strong>{s.name}</strong>: {s.rowCount} dòng, {s.columnCount} cột{' '}
                    {s.isDataSheet ? '(Trang dữ liệu chính)' : ''}
                    {s.headers.length > 0 && (
                      <small className="table-secondary">Tiêu đề cột: {s.headers.join(' | ')}</small>
                    )}
                  </li>
                ))}
              </ul>

              {gddpInspectResult.issues.length > 0 && (
                <div style={{ marginTop: '16px' }}>
                  <h4>Vấn đề phát hiện khi kiểm tra tệp:</h4>
                  {renderIssues(gddpInspectResult.issues)}
                </div>
              )}
            </section>
          )}

          {/* GDĐP Preview Result */}
          {gddpPreviewResult && (
            <section className="repeat-item" aria-labelledby="gddp-preview-heading" style={{ marginTop: '24px' }}>
              <h3 id="gddp-preview-heading">Xem trước kế hoạch Giáo dục địa phương</h3>
              <dl className="register-summary" style={{ marginBlock: '12px 16px' }}>
                <div>
                  <dt>Tệp nguồn</dt>
                  <dd>{gddpPreviewResult.sourceFileName}</dd>
                </div>
                <div>
                  <dt>Khối lớp nhận diện</dt>
                  <dd><strong>Khối {gddpPreviewResult.gradeLevel ?? 'Chưa xác định'}</strong></dd>
                </div>
                <div>
                  <dt>Tổng số hoạt động dự kiến</dt>
                  <dd>{gddpPreviewResult.totalRows}</dd>
                </div>
                <div>
                  <dt>Điều kiện tạo bản nháp</dt>
                  <dd>
                    {gddpPreviewResult.canConfirm ? (
                      <span className="status-cue status-cue--ok">Đủ điều kiện tạo bản nháp</span>
                    ) : (
                      <span className="status-cue status-cue--error">Cần xử lý các lỗi trước khi xác nhận</span>
                    )}
                  </dd>
                </div>
              </dl>

              {gddpPreviewResult.issues.length > 0 && (
                <div style={{ marginBlock: '16px' }}>
                  <h4>Vấn đề cần lưu ý:</h4>
                  {renderIssues(gddpPreviewResult.issues)}
                </div>
              )}

              <h4>Chi tiết các hoạt động xem trước:</h4>
              <DataTable
                label="Bảng xem trước hoạt động GDĐP"
                headings={['Khối / Tuần / Tiết PPCT', 'Ngày và tiết thời khóa biểu', 'Lớp áp dụng', 'Chủ đề', 'Giáo viên phân công']}
              >
                {gddpPreviewResult.rows.map((row, idx) => (
                  <tr key={idx}>
                    <td>
                      <strong>Khối {row.gradeLevel}</strong>
                      <small className="table-secondary">Tuần: {row.weeksText}</small>
                      <small className="table-secondary">Tiết PPCT: {row.ppctText}</small>
                    </td>
                    <td>
                      {row.slots.map((s, sIdx) => (
                        <div key={sIdx}>
                          {formatCivilDate(s.civilDate)} · Tiết {s.periodNumber ?? '—'}
                          {s.startTime && s.endTime && ` (${s.startTime} - ${s.endTime})`}
                        </div>
                      ))}
                    </td>
                    <td>
                      {row.targetClassCodes.length > 0 ? (
                        <strong>{row.targetClassCodes.join(', ')}</strong>
                      ) : (
                        <span className="muted-copy">Toàn khối</span>
                      )}
                    </td>
                    <td>
                      <strong>{row.topicTitle}</strong>
                      <small className="table-secondary">Số tiết: {row.requiredPeriods}</small>
                    </td>
                    <td>
                      {row.resolvedTeachers.length > 0 ? (
                        row.resolvedTeachers.map((t) => (
                          <div key={t.matchedUserId}>
                            {t.displayName}
                            {t.staffCode && <small className="table-secondary"> ({t.staffCode})</small>}
                          </div>
                        ))
                      ) : (
                        <span className="muted-copy">{row.enteredTeacherText || 'Chưa xác định'}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </DataTable>

              {/* Confirm Dialog / Panel */}
              <div style={{ marginTop: '24px', borderTop: '1px solid #c9d4da', paddingTop: '16px' }}>
                {!gddpConfirmOpen ? (
                  <Button
                    type="button"
                    variant="primary"
                    disabled={!gddpPreviewResult.canConfirm || confirmMutation.isPending}
                    onClick={() => setGddpConfirmOpen(true)}
                  >
                    Xác nhận tạo bản nháp
                  </Button>
                ) : (
                  <div className="decision-confirm" role="region" aria-label="Xác nhận tạo bản nháp kế hoạch GDĐP">
                    <h3>Xác nhận tạo bản nháp kế hoạch</h3>
                    <p style={{ fontWeight: 600 }}>Lưu ý quan trọng trước khi xác nhận:</p>
                    <ul style={{ paddingLeft: '20px', marginBlock: '8px 16px' }}>
                      <li>Thao tác này chỉ tạo <strong>BẢN NHÁP</strong> kế hoạch trong hệ thống;</li>
                      <li>Chưa ban hành kế hoạch chính thức;</li>
                      <li>Chưa đưa vào lịch hoạt động chính thức của nhà trường;</li>
                      <li>Chưa ghi nhận các tiết đã thực hiện;</li>
                      <li>Chưa phát sinh định mức hoặc khối lượng công việc cho giáo viên.</li>
                    </ul>
                    <div className="form-actions">
                      <Button
                        type="button"
                        variant="primary"
                        loading={confirmMutation.isPending}
                        onClick={() => confirmMutation.mutate('gddp')}
                      >
                        Xác nhận lưu bản nháp
                      </Button>
                      <Button
                        type="button"
                        variant="quiet"
                        disabled={confirmMutation.isPending}
                        onClick={() => setGddpConfirmOpen(false)}
                      >
                        Hủy
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 3: Rà soát và vận hành kế hoạch (Durable Review Flow) */}
      {activeTab === 'review' && (
        <div className="workspace-section">
          <h2>Rà soát và vận hành kế hoạch</h2>
          <p className="muted-copy">
            Xem xét chi tiết kế hoạch đã lưu trong hệ thống, thực hiện ban hành kế hoạch và đưa các hoạt động vào lịch vận hành.
          </p>

          {/* Danh sách các kế hoạch đã có trong năm học */}
          <div style={{ marginBlock: '16px 24px' }}>
            <h3>Các chương trình đã tạo trong năm học</h3>
            {visibleMasters.length === 0 ? (
              <EmptyState
                title="Chưa có chương trình nào"
                message="Hãy chuyển sang tab HĐTN-HN hoặc GDĐP để nhập kế hoạch mới từ tệp Excel."
              />
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 280px), 1fr))', gap: '12px' }}>
                {visibleMasters.map((m) => {
                  const isSelected = m.id === selectedMasterId;
                  return (
                    <div
                      key={m.id}
                      className="repeat-item"
                      style={{
                        borderColor: isSelected ? '#1f4358' : '#c9d4da',
                        background: isSelected ? '#fff' : '#f3f6f7',
                        borderLeftWidth: '6px',
                        cursor: 'pointer',
                      }}
                      onClick={() => setSelectedMasterId(m.id)}
                    >
                      <h4 style={{ margin: 0 }}>{m.label}</h4>
                      <p style={{ margin: '4px 0', fontSize: '0.85rem' }}>
                        {m.kindLabel}
                        {m.gradeLevel ? ` · Khối ${m.gradeLevel}` : ''}
                      </p>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                        <span className="status-badge status-badge--active">
                          {m.latestVersionNumber ? `Phiên bản ${m.latestVersionNumber}` : 'Chưa có phiên bản'}
                        </span>
                        {m.latestVersionStatus && (
                          <small style={{ fontWeight: 600 }}>{planStatusLabel(m.latestVersionStatus)}</small>
                        )}
                      </div>
                      <Button
                        type="button"
                        variant={isSelected ? 'primary' : 'quiet'}
                        style={{ marginTop: '8px', minHeight: '44px', padding: '4px 10px' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedMasterId(m.id);
                        }}
                      >
                        {isSelected ? 'Đang xem' : 'Chọn xem chi tiết'}
                      </Button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Chi tiết Master được chọn */}
          {selectedMasterId && (
            <div style={{ marginTop: '32px' }}>
              {detailQuery.isPending && <PageLoading />}
              {detailQuery.isError && (
                <QueryFailure error={detailQuery.error} retry={() => void detailQuery.refetch()} />
              )}
              {detailQuery.data && (
                <DurableMasterDetail
                  data={detailQuery.data}
                  publishPlanConfirmOpen={publishPlanConfirmOpen}
                  setPublishPlanConfirmOpen={setPublishPlanConfirmOpen}
                  materializeTarget={materializeTarget}
                  setMaterializeTarget={setMaterializeTarget}
                  isPublishingPlan={publishPlanMutation.isPending}
                  onPublishPlan={(planVersionId, expectedRevision) =>
                    publishPlanMutation.mutate({ planVersionId, expectedRevision })
                  }
                  isPublishingOccurrence={publishOccurrenceMutation.isPending}
                  onPublishOccurrence={(occurrenceId, expectedRevision) =>
                    publishOccurrenceMutation.mutate({ occurrenceId, expectedRevision })
                  }
                  isMaterializingOccurrence={materializeMutation.isPending}
                  onMaterializeOccurrence={(occurrenceId) =>
                    materializeMutation.mutate(occurrenceId)
                  }
                />
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const programmeIssueLabels: Record<string, string> = {
  DATA_SHEET_NOT_FOUND: 'Chưa tìm thấy trang dữ liệu theo mẫu. Kiểm tra tên trang tính.',
  HEADER_MISMATCH: 'Tiêu đề cột chưa đúng mẫu. Kiểm tra hàng tiêu đề trong tệp.',
  EXTRA_COLUMNS_DETECTED: 'Tệp có cột ngoài mẫu. Kiểm tra dữ liệu tại các cột bổ sung.',
  TOPIC_TITLE_REQUIRED: 'Bổ sung tên chủ đề.',
  TEACHER_TEXT_REQUIRED: 'Bổ sung thông tin giáo viên phân công.',
  TEACHER_NAME_REQUIRED: 'Bổ sung tên giáo viên.',
  TEACHER_STAFF_CODE_REQUIRED: 'Nhập họ tên, tên đăng nhập hoặc mã nhân sự của giáo viên.',
  TEACHER_NOT_FOUND: 'Chưa tìm thấy giáo viên. Kiểm tra lại thông tin nhân sự.',
  TEACHER_STAFF_CODE_NOT_FOUND: 'Chưa tìm thấy giáo viên. Kiểm tra họ tên, tên đăng nhập hoặc mã nhân sự.',
  TEACHER_NAME_AMBIGUOUS: 'Tên giáo viên trùng nhiều người. Kiểm tra lại phân công.',
  TEACHER_STAFF_CODE_AMBIGUOUS: 'Có nhiều giáo viên trùng thông tin. Dùng tên đăng nhập hoặc mã nhân sự để phân biệt.',
  TEACHER_INACTIVE_OR_INELIGIBLE: 'Giáo viên chưa đủ điều kiện nhận phân công. Kiểm tra trạng thái và tư cách giảng dạy.',
  HOMEROOM_TEACHER_INELIGIBLE: 'Giáo viên chủ nhiệm chưa đủ điều kiện nhận phân công.',
  DUPLICATE_TEACHER_STAFF_CODE: 'Giáo viên bị lặp trong phân công.',
  DUPLICATE_TEACHER_TOKEN: 'Thông tin giáo viên bị lặp trong phân công.',
  DUPLICATE_RESOLVED_TEACHER: 'Một giáo viên được nhận diện nhiều lần. Kiểm tra lại phân công.',
  CLASS_GVCN_SENTINEL_REQUIRED: 'Phân công theo lớp cần dùng ký hiệu giáo viên chủ nhiệm đúng mẫu.',
  SUPPORTING_CLASS_NOT_FOUND: 'Chưa tìm thấy lớp hỗ trợ. Kiểm tra mã lớp trong tệp.',
  UNSUPPORTED_GRADE_LEVEL: 'Khối lớp chưa được hỗ trợ. Kiểm tra khối 10, 11 hoặc 12.',
  INVALID_GRADE_LEVEL: 'Khối lớp không hợp lệ. Kiểm tra lại tệp.',
  INVALID_ORGANIZING_SCOPE: 'Phạm vi tổ chức chưa hợp lệ. Kiểm tra lớp, khối hoặc toàn trường.',
  INVALID_REQUIRED_PERIODS: 'Số tiết yêu cầu chưa hợp lệ. Kiểm tra lại chủ đề.',
  INVALID_WEEK_RANGE: 'Khoảng tuần chưa hợp lệ. Kiểm tra tuần bắt đầu và kết thúc.',
  INVALID_WEEKS: 'Danh sách tuần chưa hợp lệ. Kiểm tra lại tuần học.',
  WEEKS_REQUIRED: 'Bổ sung tuần học cho hoạt động.',
  WEEK_NOT_IN_CALENDAR: 'Tuần học chưa có trong lịch năm học đang áp dụng.',
  WEEK_SEGMENTS_EMPTY: 'Tuần học chưa có khoảng ngày để bố trí hoạt động.',
  OFFICIAL_WEEK_AMBIGUOUS: 'Có nhiều tuần học phù hợp. Kiểm tra lại lịch năm học.',
  ACTIVE_CALENDAR_NOT_FOUND: 'Chưa có lịch năm học đang áp dụng.',
  ACTIVE_CALENDAR_AMBIGUOUS: 'Có nhiều lịch năm học đang áp dụng. Liên hệ cán bộ quản trị.',
  NO_TEACHING_CIVIL_DATES: 'Không có ngày dạy phù hợp trong khoảng tuần đã chọn.',
  TIMETABLE_VERSION_NOT_FOUND: 'Chưa có thời khóa biểu phù hợp với ngày hoạt động.',
  TIMETABLE_VERSION_AMBIGUOUS: 'Có nhiều thời khóa biểu phù hợp. Kiểm tra lại phiên bản áp dụng.',
  NO_ACTIVE_CLASSES_IN_GRADE: 'Khối chưa có lớp đang hoạt động.',
  NO_ACTIVE_CLASSES_IN_SCHOOL: 'Trường chưa có lớp đang hoạt động.',
  MULTIPLE_GRADES_IN_WORKBOOK: 'Tệp có nhiều khối lớp. Tách hoặc chọn đúng khối trước khi nhập.',
  PPCT_TEXT_REQUIRED: 'Bổ sung tiết phân phối chương trình.',
  MALFORMED_PPCT: 'Thông tin tiết phân phối chương trình chưa đúng mẫu.',
  DUPLICATE_PPCT_COORDINATES: 'Tiết phân phối chương trình bị lặp.',
  OVERLAPPING_PPCT_COORDINATES: 'Các khoảng tiết phân phối chương trình bị chồng lấn.',
  PPCT_NOT_ORDERED: 'Tiết phân phối chương trình chưa đúng thứ tự.',
  CLASS_PERIOD_COUNT_MISMATCH: 'Số tiết của lớp chưa khớp yêu cầu chủ đề.',
  GRADE_PERIOD_COUNT_MISMATCH: 'Số tiết của khối chưa khớp yêu cầu chủ đề.',
  SCHOOL_WIDE_PERIOD_COUNT_MISMATCH: 'Số tiết toàn trường chưa khớp yêu cầu chủ đề.',
  GRADE_COVERAGE_INCOMPLETE: 'Chưa bố trí đủ các lớp trong khối.',
  SCHOOL_WIDE_COVERAGE_INCOMPLETE: 'Chưa bố trí đủ các lớp toàn trường.',
};
function programmeIssueLabel(code?: string): string {
  return code && Object.prototype.hasOwnProperty.call(programmeIssueLabels, code) ? programmeIssueLabels[code] : 'Có vấn đề chưa được nhận diện. Kiểm tra dòng dữ liệu theo mẫu hoặc liên hệ cán bộ quản trị.';
}

function renderIssues(issues: Array<{ code?: string; severity: 'BLOCKER' | 'WARNING'; message: string; sourceRowNumber?: number }>) {
  const blockers = issues.filter((i) => i.severity === 'BLOCKER');
  const warnings = issues.filter((i) => i.severity === 'WARNING');

  return (
    <div style={{ display: 'grid', gap: '8px' }}>
      {blockers.map((b, idx) => (
        <div key={`b-${idx}`} className="alert alert--error" style={{ margin: 0 }}>
          <strong>Lỗi cần xử lý{b.sourceRowNumber ? ` (Dòng ${b.sourceRowNumber})` : ''}:</strong> {programmeIssueLabel(b.code)}
        </div>
      ))}
      {warnings.map((w, idx) => (
        <div key={`w-${idx}`} className="alert alert--warning" style={{ margin: 0 }}>
          <strong>Cảnh báo{w.sourceRowNumber ? ` (Dòng ${w.sourceRowNumber})` : ''}:</strong> {programmeIssueLabel(w.code)}
        </div>
      ))}
    </div>
  );
}

interface DurableMasterDetailProps {
  data: ProgrammeWorkspaceDetailResponse;
  publishPlanConfirmOpen: boolean;
  setPublishPlanConfirmOpen(open: boolean): void;
  materializeTarget: ProgrammeWorkspaceOccurrence | null;
  setMaterializeTarget(target: ProgrammeWorkspaceOccurrence | null): void;
  isPublishingPlan: boolean;
  onPublishPlan(planVersionId: string, expectedRevision: number): void;
  isPublishingOccurrence: boolean;
  onPublishOccurrence(occurrenceId: string, expectedRevision: number): void;
  isMaterializingOccurrence: boolean;
  onMaterializeOccurrence(occurrenceId: string): void;
}

function DurableMasterDetail({
  data,
  publishPlanConfirmOpen,
  setPublishPlanConfirmOpen,
  materializeTarget,
  setMaterializeTarget,
  isPublishingPlan,
  onPublishPlan,
  isPublishingOccurrence,
  onPublishOccurrence,
  isMaterializingOccurrence,
  onMaterializeOccurrence,
}: DurableMasterDetailProps) {
  const { master, plan, occurrences, lifecycleSummary } = data;

  return (
    <article className="workspace-section" aria-labelledby="durable-detail-title">
      <div className="section-heading">
        <div>
          <p className="utility-label">{master.kindLabel}</p>
          <h3 id="durable-detail-title">{master.label}</h3>
          <p className="muted-copy">
            Năm học: {master.academicYearName} {master.gradeLevel ? `· Khối ${master.gradeLevel}` : ''}
          </p>
        </div>
      </div>

      {/* Thông tin Plan hiện tại */}
      {plan ? (
        <div className="repeat-item" style={{ borderLeftColor: '#1f4358', background: '#fff' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
            <div>
              <h4 style={{ margin: 0 }}>
                Phiên bản kế hoạch: {plan.versionNumber} ({planStatusLabel(plan.status)})
              </h4>
              {plan.changeReason && (
                <p className="muted-copy" style={{ margin: '4px 0 0' }}>Lý do: {plan.changeReason}</p>
              )}
            </div>

            {plan.status === 'DRAFT' && (
              <div>
                {!publishPlanConfirmOpen ? (
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => setPublishPlanConfirmOpen(true)}
                  >
                    Ban hành kế hoạch
                  </Button>
                ) : (
                  <div className="decision-confirm" role="region" aria-label="Xác nhận ban hành kế hoạch">
                    <p style={{ fontWeight: 600 }}>Xác nhận ban hành kế hoạch {plan.versionNumber}:</p>
                    <ul style={{ paddingLeft: '20px', marginBlock: '6px 12px' }}>
                      <li>Sau khi ban hành, kế hoạch này không thể chỉnh sửa trực tiếp.</li>
                      <li>Mọi điều chỉnh sau khi ban hành phải thực hiện thông qua phiên bản kế tiếp hoặc hoạt động thay thế.</li>
                    </ul>
                    <div className="form-actions">
                      <Button
                        type="button"
                        variant="primary"
                        loading={isPublishingPlan}
                        onClick={() => onPublishPlan(plan.id, plan.draftRevision)}
                      >
                        Xác nhận ban hành
                      </Button>
                      <Button
                        type="button"
                        variant="quiet"
                        disabled={isPublishingPlan}
                        onClick={() => setPublishPlanConfirmOpen(false)}
                      >
                        Đóng
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {plan.status === 'PUBLISHED' && (
            <div className="limitation-note" style={{ margin: '16px 0 0' }}>
              <strong>Lưu ý:</strong> Kế hoạch đã ban hành không được sửa trực tiếp. Điều chỉnh phải tạo phiên bản kế tiếp hoặc hoạt động thay thế.
            </div>
          )}
        </div>
      ) : (
        <div className="limitation-note">
          Chưa có phiên bản kế hoạch nào cho chương trình này.
        </div>
      )}

      {/* Lifecycle Summary Tiles */}
      <div className="reporting-counts" style={{ marginBlock: '20px' }}>
        <div>
          <dt>Tổng số hoạt động</dt>
          <dd>{lifecycleSummary.totalOccurrences}</dd>
        </div>
        <div>
          <dt>Đã đưa vào lịch</dt>
          <dd>{lifecycleSummary.materializedOccurrences}</dd>
        </div>
        <div>
          <dt>Đã có xác nhận</dt>
          <dd>{lifecycleSummary.attestedOccurrences}</dd>
        </div>
        <div>
          <dt>Đưa vào lịch toàn bộ</dt>
          <dd style={{ fontSize: '1rem' }}>
            {lifecycleSummary.isFullyMaterialized ? 'Đã hoàn tất' : 'Chưa hoàn tất'}
          </dd>
        </div>
      </div>

      {/* Danh sách chủ đề (Topics) */}
      {plan && plan.topics.length > 0 && (
        <section style={{ marginBlock: '24px 16px' }}>
          <h4>Danh mục chủ đề kế hoạch</h4>
          <ul style={{ paddingLeft: '20px' }}>
            {plan.topics.map((t) => (
              <li key={t.sequence} style={{ paddingBlock: '4px' }}>
                <strong>Chủ đề {t.sequence}: {t.title}</strong> — {t.requiredPeriods} tiết
                {t.guidelineWeekFrom && t.guidelineWeekTo && (
                  <span className="muted-copy"> (Tuần {t.guidelineWeekFrom} – {t.guidelineWeekTo})</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Danh sách hoạt động (Occurrences) */}
      <section style={{ marginTop: '24px' }}>
        <h4>Các hoạt động trong kế hoạch ({occurrences.length})</h4>

        {/* Modal xác nhận Materialize */}
        {materializeTarget && (
          <div
            className="decision-confirm"
            role="region"
            aria-label="Xác nhận đưa hoạt động vào lịch vận hành"
            style={{ marginBlock: '16px 24px', borderLeftWidth: '6px', borderLeftColor: '#1f4358' }}
          >
            <h4>Xác nhận đưa hoạt động vào lịch vận hành</h4>
            <p style={{ fontWeight: 600 }}>Lưu ý nghiệp vụ quan trọng:</p>
            <ul style={{ paddingLeft: '20px', marginBlock: '6px 12px' }}>
              <li>Đây là bước tạo hoạt động vận hành từ kế hoạch đã ban hành;</li>
              <li><strong>KHÔNG</strong> đồng nghĩa hoạt động đã được thực hiện;</li>
              <li><strong>KHÔNG</strong> tự tạo biên bản thực hiện giảng dạy;</li>
              <li><strong>KHÔNG</strong> tự tạo chứng thực / xác nhận nghiệp vụ;</li>
              <li><strong>KHÔNG</strong> tự sinh định mức hay khối lượng công việc.</li>
            </ul>
            <div className="form-actions">
              <Button
                type="button"
                variant="primary"
                loading={isMaterializingOccurrence}
                onClick={() => onMaterializeOccurrence(materializeTarget.id)}
              >
                Xác nhận đưa vào lịch
              </Button>
              <Button
                type="button"
                variant="quiet"
                disabled={isMaterializingOccurrence}
                onClick={() => setMaterializeTarget(null)}
              >
                Hủy
              </Button>
            </div>
          </div>
        )}

        {occurrences.length === 0 ? (
          <EmptyState
            title="Chưa có hoạt động nào"
            message="Kế hoạch hiện chưa có hoạt động nào được phân công."
          />
        ) : (
          <div style={{ display: 'grid', gap: '16px' }}>
            {occurrences.map((occ, idx) => {
              const canPublishOcc = plan?.status === 'PUBLISHED' && occ.status === 'DRAFT';
              const canMaterialize = occ.status === 'PUBLISHED' && !occ.lifecycleSummary.materialized;

              return (
                <div
                  key={occ.id}
                  className="repeat-item"
                  style={{
                    background: '#fff',
                    borderLeftColor: occ.lifecycleSummary.materialized ? '#246b45' : '#a7462f',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: '12px' }}>
                    <div>
                      <h5 style={{ fontSize: '1.05rem', margin: 0 }}>
                        Hoạt động #{idx + 1}: {formatCivilDate(occ.civilDate)} — {scopeLabel(occ.mode)}
                        {occ.schoolClassCode && ` (Lớp ${occ.schoolClassCode})`}
                        {occ.gradeLevel && !occ.schoolClassCode && ` (Khối ${occ.gradeLevel})`}
                      </h5>
                      {occ.topicTitle && (
                        <p style={{ margin: '4px 0', fontWeight: 600 }}>Chủ đề: {occ.topicTitle}</p>
                      )}
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <span className={`status-badge ${occ.status === 'PUBLISHED' ? 'status-badge--active' : 'status-badge--inactive'}`}>
                        {occurrenceStatusLabel(occ.status)}
                      </span>
                      {occ.lifecycleSummary.materialized ? (
                        <span className="status-badge status-badge--active">Đã đưa vào lịch</span>
                      ) : (
                        <span className="status-badge status-badge--inactive">Chưa đưa vào lịch</span>
                      )}
                      {occ.lifecycleSummary.activeAttestationCount > 0 && (
                        <span className="status-badge status-badge--active">Đã xác nhận thực hiện</span>
                      )}
                    </div>
                  </div>

                  {/* Tiết học & giáo viên */}
                  <div style={{ marginBlock: '8px' }}>
                    <strong>Tiết học và phân công:</strong>
                    {occ.slots.length === 0 ? (
                      <p className="muted-copy" style={{ margin: 0 }}>Chưa phân công tiết học</p>
                    ) : (
                      <ul style={{ paddingLeft: '20px', margin: '4px 0' }}>
                        {occ.slots.map((slot, sIdx) => (
                          <li key={sIdx}>
                            Tiết: <strong>{slot.periodNumber ? `Tiết ${slot.periodNumber}` : 'Chưa xác định số tiết'}</strong>
                            {slot.startTime && slot.endTime && ` (${slot.startTime} – ${slot.endTime})`}
                            {' — Giáo viên: '}
                            {slot.staffing.length > 0 ? (
                              slot.staffing.map((teacher, tIdx) => (
                                <span key={tIdx}>
                                  <strong>{teacher.displayName}</strong>
                                  {teacher.staffCode && ` (${teacher.staffCode})`}
                                  {tIdx < slot.staffing.length - 1 ? ', ' : ''}
                                </span>
                              ))
                            ) : (
                              <span className="muted-copy">Chưa có giáo viên</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {occ.note && (
                    <p className="muted-copy" style={{ margin: '4px 0' }}>Ghi chú: {occ.note}</p>
                  )}

                  {/* Thao tác cho từng occurrence */}
                  <div className="row-actions" style={{ marginTop: '12px' }}>
                    {canPublishOcc && (
                      <Button
                        type="button"
                        variant="secondary"
                        loading={isPublishingOccurrence}
                        onClick={() => onPublishOccurrence(occ.id, occ.draftRevision)}
                      >
                        Ban hành hoạt động
                      </Button>
                    )}
                    {canMaterialize && (
                      <Button
                        type="button"
                        variant="primary"
                        onClick={() => setMaterializeTarget(occ)}
                      >
                        Đưa vào lịch hoạt động
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </article>
  );
}
