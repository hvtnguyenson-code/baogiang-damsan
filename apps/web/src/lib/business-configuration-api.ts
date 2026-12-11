import type {
  BusinessConfigurationResource,
  BusinessPolicyAcademicYearOptionListResponse,
  BusinessPolicyFamilyMetadata,
  BusinessPolicyListResponse,
  BusinessPolicyMutationResult,
  BusinessPolicyResolution,
  BusinessPolicyStreamRecord,
  BusinessPolicyVersionRecord,
  CivilDateString,
  OperationalStartPolicyPayloadV1,
  WorkloadAdjustmentAdditionalDutyOptionListResponse,
} from '@baogiang/contracts';
import { apiFetch } from './api-client';

type QueryValue = string | number | undefined;
function queryString(query: Record<string, QueryValue>): string {
  const params = new URLSearchParams();
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      params.set(key, String(value));
    }
  });
  const text = params.toString();
  return text ? `?${text}` : '';
}

function nextCommandId(): string {
  return crypto.randomUUID();
}

const jsonPost = (body: unknown) => ({
  method: 'POST',
  body: JSON.stringify(body),
  notifyUnauthorized: true,
});

export const KNOWN_POLICY_ERROR_MESSAGES: Record<string, string> = {
  BUSINESS_POLICY_CONFLICT: 'Xung đột dữ liệu hoặc trạng thái chính sách không cho phép thao tác này (409 Conflict).',
  UNKNOWN_POLICY_FAMILY: 'Nhóm chính sách không tồn tại trên hệ thống.',
  INVALID_POLICY_RESOURCE: 'Phạm vi tài nguyên chính sách không hợp lệ.',
  INVALID_EFFECTIVE_DATE: 'Ngày hiệu lực không hợp lệ theo quy định ngày dân sự (YYYY-MM-DD).',
  POLICY_FAMILY_PUBLICATION_DISABLED: 'Nhóm chính sách này hiện đang tạm dừng công bố.',
  INVALID_POLICY_REPLACEMENT: 'Dữ liệu thay thế không hợp lệ (ngày hiệu lực mới phải sau ngày bắt đầu hiện tại và sau ngày nghiệp vụ).',
  CORRECTION_REASON_REQUIRED: 'Bắt buộc phải nhập lý do khi thực hiện sửa sai lịch sử.',
  POLICY_NOT_CONFIGURED: 'Chưa có chính sách nào được cấu hình cho phạm vi và ngày dân sự này.',
  POLICY_AMBIGUOUS: 'Xung đột dữ liệu nghiêm trọng: phát hiện nhiều chính sách trùng lắp hiệu lực (POLICY_AMBIGUOUS).',
  POLICY_CORRUPT: 'Dữ liệu chính sách không toàn vẹn hoặc phiên bản kiểm tra không khớp (POLICY_CORRUPT).',
  INVALID_OPERATIONAL_START_POLICY_PAYLOAD:
    'Dữ liệu chính sách bắt đầu vận hành không hợp lệ (phải chứa duy nhất trường ngày dân sự operationalStartDate dạng YYYY-MM-DD).',
  OPERATIONAL_START_DATE_OUTSIDE_CALENDAR:
    'Ngày bắt đầu vận hành phải nằm trong phạm vi lịch của năm học được chọn.',
  OPERATIONAL_START_INITIAL_PUBLICATION_INVALID:
    'Ngày bắt đầu hiệu lực của chính sách khởi tạo không được sau ngày bắt đầu vận hành.',
  OPERATIONAL_START_EFFECTIVE_UNTIL_FORBIDDEN:
    'Chính sách bắt đầu vận hành không cho phép đặt ngày kết thúc hiệu lực (phải có hiệu lực mở).',
  OPERATIONAL_START_REPLACE_AFTER_BOUNDARY_FORBIDDEN:
    'Không thể thay thế khi ngày nghiệp vụ đã đạt hoặc vượt ngày bắt đầu vận hành hiện tại.',
  OPERATIONAL_START_REPLACEMENT_EFFECTIVITY_AFTER_BOUNDARY_FORBIDDEN:
    'Ngày hiệu lực của bản thay thế không hợp lệ so với ranh giới vận hành.',
  OPERATIONAL_START_CORRECTION_EFFECTIVITY_CHANGE_FORBIDDEN:
    'Thao tác sửa sai chính sách bắt đầu vận hành không được phép thay đổi ngày hiệu lực đã công bố.',
  OPERATIONAL_START_DIRECT_PUBLISH_AFTER_AUTHORITY_FORBIDDEN:
    'Không thể công bố trực tiếp bản nháp mới vì luồng chính sách này đã từng có thẩm quyền được công bố; hãy dùng thao tác vòng đời phù hợp.',
  OPERATIONAL_START_SCHEDULED_SUPERSESSION_TOO_LATE:
    'Không thể thay thế thẩm quyền đã lên lịch vì ngày nghiệp vụ hiện tại đã đạt hoặc vượt quá ngày hiệu lực.',
  OPERATIONAL_START_SCHEDULED_SUCCESSOR_DATE_INVALID:
    'Ngày bắt đầu vận hành mới phải sau ngày nghiệp vụ hiện tại và không được trước ngày hiệu lực đã lên lịch.',
  OPERATIONAL_START_RETIRE_FORBIDDEN:
    'Chính sách bắt đầu vận hành không cho phép kết thúc hiệu lực.',
  INVALID_WORKLOAD_ADJUSTMENT_POLICY_PAYLOAD:
    'Dữ liệu chính sách điều chỉnh định mức không hợp lệ.',
  BASE_WEEKLY_NORM_INVALID:
    'Định mức tuần cơ bản không hợp lệ (phải là số không âm, tối đa 4 chữ số thập phân).',
  WORKLOAD_ADJUSTMENT_RULES_INVALID:
    'Danh sách quy tắc điều chỉnh định mức không hợp lệ.',
  RULE_ID_DUPLICATE:
    'Phát hiện mã quy tắc (ruleId) bị trùng lặp.',
  PRIORITY_DUPLICATE:
    'Phát hiện thứ tự ưu tiên (priority) bị trùng lặp.',
  DUTY_DEFINITION_NOT_FOUND:
    'Nhiệm vụ kiêm nhiệm không tồn tại trong danh mục hệ thống.',
};

export const GENERIC_UNKNOWN_POLICY_ERROR =
  'Yêu cầu không thực hiện được. Vui lòng tải lại dữ liệu và thử lại.';

export function translatePolicyError(message: string | undefined): string {
  if (!message) return GENERIC_UNKNOWN_POLICY_ERROR;
  for (const [code, vietnamese] of Object.entries(KNOWN_POLICY_ERROR_MESSAGES)) {
    if (message.includes(code)) return vietnamese;
  }
  return GENERIC_UNKNOWN_POLICY_ERROR;
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function isValidCivilDate(value: string): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);

  if (year < 1 || month < 1 || month > 12 || day < 1) {
    return false;
  }

  const daysInMonth = [
    31, // Jan
    isLeapYear(year) ? 29 : 28, // Feb
    31, // Mar
    30, // Apr
    31, // May
    30, // Jun
    31, // Jul
    31, // Aug
    30, // Sep
    31, // Oct
    30, // Nov
    31, // Dec
  ];

  return day <= daysInMonth[month - 1];
}

export function normalizeCivilDate(value: unknown): CivilDateString | null {
  if (typeof value !== 'string') return null;
  const match = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const dateStr = match[1];
  return isValidCivilDate(dateStr) ? (dateStr as CivilDateString) : null;
}

export function formatAuditTimestamp(timestamp: string | null | undefined): string {
  if (!timestamp) return '—';
  return timestamp.replace('T', ' ').slice(0, 19);
}

export interface ResolvePolicyParams {
  family: string;
  resource: BusinessConfigurationResource;
  civilDate?: string;
}

export interface CreateDraftInput {
  family: string;
  resource: BusinessConfigurationResource;
  payload: Record<string, unknown>;
  effectiveFrom: string;
  effectiveUntil?: string;
}

export interface EditDraftInput {
  payload: Record<string, unknown>;
  expectedRevision: number;
}

export interface ReplaceInput {
  effectiveFrom: string;
  payload: Record<string, unknown>;
}

export interface RetireInput {
  effectiveUntil: string;
  reason?: string;
}

export interface CorrectInput {
  reason: string;
  payload: Record<string, unknown>;
  effectiveFrom?: string;
  effectiveUntil?: string;
}

export interface SupersedeScheduledAuthorityInput {
  payload: OperationalStartPolicyPayloadV1;
  reason?: string;
}

export const businessConfigurationApi = {
  getWorkloadConfiguration: (academicYearId: string) => apiFetch<{ businessDate: string; version: BusinessPolicyVersionRecord | null }>(`/business-configuration/workload-configuration${queryString({ academicYearId })}`, { notifyUnauthorized: true }),
  saveWorkloadConfiguration: (input: { academicYearId: string; effectiveFrom: string; expectedVersionId: string | null; payload: Record<string, unknown> }) => apiFetch<BusinessPolicyMutationResult>('/business-configuration/workload-configuration', jsonPost({ ...input, commandId: nextCommandId() })),

  getFamilies: () =>
    apiFetch<BusinessPolicyFamilyMetadata[]>('/business-configuration/families', { notifyUnauthorized: true }),

  getAcademicYearOptions: (page: number = 1, pageSize: number = 100) => {
    const query: Record<string, QueryValue> = {
      page,
      pageSize,
    };
    return apiFetch<BusinessPolicyAcademicYearOptionListResponse>(
      `/business-configuration/academic-year-options${queryString(query)}`,
      { notifyUnauthorized: true },
    );
  },

  listStreams: (page = 1, pageSize = 25) =>
    apiFetch<BusinessPolicyListResponse>(
      `/business-configuration/policies${queryString({ page, pageSize })}`,
      { notifyUnauthorized: true },
    ),

  getStream: (streamId: string) =>
    apiFetch<BusinessPolicyStreamRecord>(
      `/business-configuration/policies/${encodeURIComponent(streamId)}`,
      { notifyUnauthorized: true },
    ),

  resolvePolicy: (params: ResolvePolicyParams) => {
    const query: Record<string, QueryValue> = {
      family: params.family,
      kind: params.resource.kind,
      academicYearId: params.resource.kind === 'ACADEMIC_YEAR' ? params.resource.academicYearId : undefined,
      civilDate: params.civilDate || undefined,
    };
    return apiFetch<BusinessPolicyResolution>(
      `/business-configuration/resolve${queryString(query)}`,
      { notifyUnauthorized: true },
    );
  },

  createDraft: (input: CreateDraftInput) =>
    apiFetch<BusinessPolicyMutationResult>(
      '/business-configuration/policies/drafts',
      jsonPost({
        family: input.family,
        resource: input.resource,
        payload: input.payload,
        effectiveFrom: input.effectiveFrom,
        ...(input.effectiveUntil ? { effectiveUntil: input.effectiveUntil } : {}),
        commandId: nextCommandId(),
      }),
    ),

  editDraft: (versionId: string, input: EditDraftInput) =>
    apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/edit-draft`,
      jsonPost({
        payload: input.payload,
        expectedRevision: input.expectedRevision,
        commandId: nextCommandId(),
      }),
    ),

  publish: (versionId: string) =>
    apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/publish`,
      jsonPost({
        commandId: nextCommandId(),
      }),
    ),

  replace: (versionId: string, input: ReplaceInput) =>
    apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/replace`,
      jsonPost({
        effectiveFrom: input.effectiveFrom,
        payload: input.payload,
        commandId: nextCommandId(),
      }),
    ),

  retire: (versionId: string, input: RetireInput) =>
    apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/retire`,
      jsonPost({
        effectiveUntil: input.effectiveUntil,
        ...(input.reason ? { reason: input.reason.trim() } : {}),
        commandId: nextCommandId(),
      }),
    ),

  correct: (versionId: string, input: CorrectInput) =>
    apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/correct`,
      jsonPost({
        reason: input.reason.trim(),
        payload: input.payload,
        ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
        ...(input.effectiveUntil ? { effectiveUntil: input.effectiveUntil } : {}),
        commandId: nextCommandId(),
      }),
    ),

  supersedeScheduledAuthority: (versionId: string, input: SupersedeScheduledAuthorityInput) => {
    const trimmedReason = input.reason?.trim();
    return apiFetch<BusinessPolicyMutationResult>(
      `/business-configuration/policy-versions/${encodeURIComponent(versionId)}/supersede-scheduled-authority`,
      jsonPost({
        commandId: nextCommandId(),
        payload: {
          operationalStartDate: input.payload.operationalStartDate,
        },
        ...(trimmedReason ? { reason: trimmedReason } : {}),
      }),
    );
  },

  getWorkloadAdjustmentAdditionalDuties: (query?: { q?: string; page?: number; pageSize?: number }) =>
    apiFetch<WorkloadAdjustmentAdditionalDutyOptionListResponse>(
      `/business-configuration/workload-adjustment-options/additional-duties${queryString(query ?? {})}`,
      { notifyUnauthorized: true },
    ),
};
