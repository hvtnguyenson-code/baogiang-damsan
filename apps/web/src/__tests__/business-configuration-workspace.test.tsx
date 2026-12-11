import type {
  BusinessConfigurationResource,
  BusinessPolicyFamilyMetadata,
  BusinessPolicyResolution,
  BusinessPolicyStreamRecord,
  BusinessPolicyVersionRecord,
  CapabilityKey,
  CapabilityScope,
} from '@baogiang/contracts';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidCivilDate, translatePolicyError } from '../lib/business-configuration-api';
import {
  findUiAdapter,
  matchUiAdapterForMutation,
  matchUiAdapterForRead,
  matchVersionUiAdapterForMutation,
  OPERATIONAL_START_UI_ADAPTER,
  PRODUCTION_BUSINESS_POLICY_UI_ADAPTERS,
  type BusinessPolicyUiAdapter,
} from '../lib/business-policy-ui-registry';
import { BusinessConfigurationPage } from '../pages/BusinessConfigurationPage';
import { jsonResponse, normalAuth, renderApp, renderWithQuery } from './test-utils';

function authWith(key?: CapabilityKey, scope: CapabilityScope = 'SCHOOL_WIDE', resourceId?: string) {
  return {
    ...normalAuth,
    capabilities: key ? [{ key, scope, ...(resourceId ? { resourceId } : {}) }] : [],
  };
}

type CapturedCommandBody = Record<string, unknown> & { commandId?: string };

const EXACT_TEST_ACADEMIC_YEAR_ID = '33333333-3333-3333-3333-333333333333';

const TEST_BOOLEAN_THRESHOLD_ADAPTER: BusinessPolicyUiAdapter<{ enabled: boolean; threshold: number }> = {
  familyKey: 'TEST_BOOLEAN_THRESHOLD',
  validatorVersion: '1.0.0',
  displayName: 'Chính sách ngưỡng kiểm thử v1',
  description: 'Chính sách mẫu kiểm thử có bật/tắt và ngưỡng số v1',
  resourceKind: 'SCHOOL_WIDE',
  initialPayload: () => ({ enabled: true, threshold: 10 }),
  validatePayload: (value) => {
    if (!value || typeof value !== 'object') return { valid: false, error: 'Dữ liệu không hợp lệ.' };
    const cand = value as { enabled?: unknown; threshold?: unknown };
    if (typeof cand.enabled !== 'boolean') return { valid: false, error: 'enabled phải là boolean.' };
    if (typeof cand.threshold !== 'number' || Number.isNaN(cand.threshold)) return { valid: false, error: 'threshold phải là số.' };
    return { valid: true, payload: { enabled: cand.enabled, threshold: cand.threshold } };
  },
  EditorComponent: ({ value, onChange, disabled }) => (
    <div data-testid="test-adapter-editor">
      <label>
        <input
          type="checkbox"
          aria-label="Kích hoạt ngưỡng"
          checked={Boolean(value.enabled)}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        Kích hoạt ngưỡng
      </label>
      <label>
        Ngưỡng tối thiểu
        <input
          type="number"
          aria-label="Ngưỡng tối thiểu"
          value={typeof value.threshold === 'number' ? value.threshold : 0}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, threshold: Number(e.target.value) })}
        />
      </label>
    </div>
  ),
  SummaryComponent: ({ payload }) => (
    <div data-testid="test-adapter-summary">
      <p>Trạng thái: {payload.enabled ? 'Đang bật' : 'Đang tắt'}</p>
      <p>Ngưỡng: {String(payload.threshold)}</p>
    </div>
  ),
};

const TEST_BOOLEAN_THRESHOLD_V2_ADAPTER: BusinessPolicyUiAdapter<{ enabled: boolean; threshold: number }> = {
  familyKey: 'TEST_BOOLEAN_THRESHOLD',
  validatorVersion: '2.0.0',
  displayName: 'Chính sách ngưỡng kiểm thử v2',
  description: 'Chính sách mẫu kiểm thử v2',
  resourceKind: 'SCHOOL_WIDE',
  initialPayload: () => ({ enabled: true, threshold: 25 }),
  validatePayload: (value) => {
    if (!value || typeof value !== 'object') return { valid: false, error: 'Dữ liệu không hợp lệ.' };
    const cand = value as { enabled?: unknown; threshold?: unknown };
    if (typeof cand.enabled !== 'boolean') return { valid: false, error: 'enabled phải là boolean.' };
    if (typeof cand.threshold !== 'number' || Number.isNaN(cand.threshold)) return { valid: false, error: 'threshold phải là số.' };
    return { valid: true, payload: { enabled: cand.enabled, threshold: cand.threshold } };
  },
  EditorComponent: ({ value, onChange, disabled }) => (
    <div data-testid="test-adapter-editor-v2">
      <label>
        <input
          type="checkbox"
          aria-label="Kích hoạt ngưỡng v2"
          checked={Boolean(value.enabled)}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
        />
        Kích hoạt ngưỡng v2
      </label>
      <label>
        Ngưỡng tối thiểu v2
        <input
          type="number"
          aria-label="Ngưỡng tối thiểu v2"
          value={typeof value.threshold === 'number' ? value.threshold : 0}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, threshold: Number(e.target.value) })}
        />
      </label>
    </div>
  ),
  SummaryComponent: ({ payload }) => (
    <div data-testid="test-adapter-summary-v2">
      <p>V2 Trạng thái: {payload.enabled ? 'Đang bật' : 'Đang tắt'}</p>
      <p>V2 Ngưỡng: {String(payload.threshold)}</p>
    </div>
  ),
};

const TEST_ACADEMIC_YEAR_CONFIG_ADAPTER: BusinessPolicyUiAdapter<{ maxCredits: number }> = {
  familyKey: 'TEST_ACADEMIC_YEAR_CONFIG',
  validatorVersion: '1.0.0',
  displayName: 'Cấu hình năm học mẫu',
  description: 'Chính sách năm học mẫu cho web test',
  resourceKind: 'ACADEMIC_YEAR',
  initialPayload: () => ({ maxCredits: 30 }),
  validatePayload: (value) => {
    if (!value || typeof value !== 'object') return { valid: false, error: 'Dữ liệu không hợp lệ.' };
    const cand = value as { maxCredits?: unknown };
    if (typeof cand.maxCredits !== 'number' || Number.isNaN(cand.maxCredits)) return { valid: false, error: 'maxCredits phải là số.' };
    return { valid: true, payload: { maxCredits: cand.maxCredits } };
  },
  ResourceEditorComponent: ({ resource, onChange, disabled }) => (
    <div data-testid="test-academic-year-resource-picker">
      <label>
        Năm học áp dụng
        <select
          aria-label="Chọn năm học áp dụng"
          value={resource.kind === 'ACADEMIC_YEAR' ? resource.academicYearId : ''}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              kind: 'ACADEMIC_YEAR',
              academicYearId: e.target.value,
            })
          }
        >
          <option value="">-- Chọn năm học --</option>
          <option value={EXACT_TEST_ACADEMIC_YEAR_ID}>Năm học 2026-2027</option>
        </select>
      </label>
    </div>
  ),
  EditorComponent: ({ value, onChange, disabled }) => (
    <div data-testid="test-ay-editor">
      <label>
        Tín chỉ tối đa
        <input
          type="number"
          aria-label="Tín chỉ tối đa"
          value={typeof value.maxCredits === 'number' ? value.maxCredits : 0}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, maxCredits: Number(e.target.value) })}
        />
      </label>
    </div>
  ),
  SummaryComponent: ({ payload }) => (
    <div data-testid="test-ay-summary">
      <p>Tín chỉ tối đa: {String(payload.maxCredits)}</p>
    </div>
  ),
};

function makeMockVersion(overrides: Partial<BusinessPolicyVersionRecord> = {}): BusinessPolicyVersionRecord {
  return {
    id: overrides.id ?? 'ver-1',
    streamId: overrides.streamId ?? 'stream-1',
    versionNumber: overrides.versionNumber ?? 1,
    status: overrides.status ?? 'PUBLISHED',
    payload: overrides.payload ?? { enabled: true, threshold: 10 },
    validatorVersion: overrides.validatorVersion ?? '1.0.0',
    effectiveFrom: overrides.effectiveFrom ?? '2026-09-05T00:00:00.000Z',
    effectiveUntil: overrides.effectiveUntil ?? null,
    draftRevision: overrides.draftRevision ?? 1,
    createdByUserId: overrides.createdByUserId ?? '11111111-1111-1111-1111-111111111111',
    publishedByUserId: overrides.publishedByUserId !== undefined ? overrides.publishedByUserId : (overrides.status === 'DRAFT' ? null : '22222222-2222-2222-2222-222222222222'),
    publishedAt: overrides.publishedAt !== undefined ? overrides.publishedAt : (overrides.status === 'DRAFT' ? null : '2026-09-05T08:00:00.000Z'),
    reversedByUserId: overrides.reversedByUserId ?? null,
    reversedAt: overrides.reversedAt ?? null,
    correctionReason: overrides.correctionReason ?? null,
    replacesVersionId: overrides.replacesVersionId ?? null,
    correctsVersionId: overrides.correctsVersionId ?? null,
    supersedesScheduledVersionId: overrides.supersedesScheduledVersionId ?? null,
    supersededBeforeEffectiveByUserId: overrides.supersededBeforeEffectiveByUserId ?? null,
    supersededBeforeEffectiveAt: overrides.supersededBeforeEffectiveAt ?? null,
    supersededBeforeEffectiveReason: overrides.supersededBeforeEffectiveReason ?? null,
    allowedActions: overrides.allowedActions ?? (
      (overrides.status ?? 'PUBLISHED') === 'DRAFT'
        ? ['EDIT_DRAFT', 'PUBLISH']
        : (overrides.status ?? 'PUBLISHED') === 'PUBLISHED'
          ? (overrides.effectiveUntil ? ['CORRECT'] : ['REPLACE', 'RETIRE', 'CORRECT'])
          : []
    ),
    actionEvaluationCivilDate: overrides.actionEvaluationCivilDate ?? '2026-09-05',
    createdAt: overrides.createdAt ?? '2026-09-05T08:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-09-05T08:00:00.000Z',
  };
}

describe('P1-022 Business Configuration administration workspace', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // 1. Navigation link visible with exact capability
  it('shows navigation link "Thiết lập chuyên môn" when user has BUSINESS_CONFIGURATION_MANAGE / SCHOOL_WIDE', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(authWith('BUSINESS_CONFIGURATION_MANAGE'))));
    renderApp('/');
    expect((await screen.findAllByRole('link', { name: 'Thiết lập chuyên môn' })).length).toBeGreaterThanOrEqual(1);
  });

  // 2. Navigation link hidden without capability
  it('hides navigation link when user lacks BUSINESS_CONFIGURATION_MANAGE', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(normalAuth)));
    renderApp('/');
    await screen.findByRole('heading', { name: /chào/i });
    expect(screen.queryByRole('link', { name: 'Chính sách nghiệp vụ' })).not.toBeInTheDocument();
  });

  // 3. Navigation link hidden for SYSTEM_ADMIN alone
  it('does not derive business configuration navigation from SYSTEM_ADMIN alone', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(authWith('SYSTEM_ADMIN'))));
    renderApp('/');
    await screen.findByRole('heading', { name: /chào/i });
    expect(screen.queryByRole('link', { name: 'Chính sách nghiệp vụ' })).not.toBeInTheDocument();
  });

  // 4. Direct route denied without capability
  it('denies direct access to /quan-tri/chinh-sach-nghiep-vu without exact capability', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(authWith('ACADEMIC_STRUCTURE_MANAGE'))));
    renderApp('/quan-tri/chinh-sach-nghiep-vu');
    expect(await screen.findByRole('heading', { name: /không có quyền thực hiện thao tác này/i })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Chính sách nghiệp vụ' })).not.toBeInTheDocument();
  });

  // 5. Empty families registry renders approved empty state
  it('renders approved-family empty state when backend families list is empty', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([]);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage />);
    expect(await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' })).toBeInTheDocument();
    expect(
      screen.getByText('Chưa có nhóm chính sách nghiệp vụ nào được phê duyệt và kích hoạt.'),
    ).toBeInTheDocument();
  });

  it('uses one normal workload configuration form and reloads a conflicting version', async () => {
    let current = makeMockVersion({ id: 'workload-v1', validatorVersion: 'v2', payload: { baseWeeklyNorm: 18, rules: [], roleWeeklyNorms: {} } });
    const writes: CapturedCommandBody[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([{ key: 'WORKLOAD_ADJUSTMENT', resourceKind: 'ACADEMIC_YEAR', currentValidatorVersion: 'v2', publicationEnabled: true, downstreamAuthority: 'OFFICIAL_WORKLOAD' }]);
      if (url.includes('/business-configuration/academic-year-options')) return jsonResponse({ items: [{ id: EXACT_TEST_ACADEMIC_YEAR_ID, code: '2026', name: 'Năm học kiểm thử' }], total: 1, page: 1, pageSize: 100 });
      if (url.includes('/business-configuration/workload-configuration')) {
        if (init?.method === 'POST') {
          writes.push(JSON.parse(String(init.body)));
          current = makeMockVersion({ id: 'workload-v2', validatorVersion: 'v2', payload: { baseWeeklyNorm: 19, rules: [], roleWeeklyNorms: {} } });
          return jsonResponse({ message: 'POLICY_CONFLICT' }, 409);
        }
        return jsonResponse({ businessDate: '2026-12-11', version: current });
      }
      return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
    }));
    renderWithQuery(<BusinessConfigurationPage setupCapabilities={[]} />);
    await screen.findByRole('heading', { name: 'Cấu hình định mức và kiêm nhiệm' });
    expect(screen.getByText('Lịch sử cấu hình và các thiết lập khác').closest('details')).not.toHaveAttribute('open');
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
    fireEvent.change(await screen.findByLabelText('Năm học áp dụng'), { target: { value: EXACT_TEST_ACADEMIC_YEAR_ID } });
    const date = await screen.findByLabelText('Ngày áp dụng cấu hình');
    fireEvent.change(date, { target: { value: '2026-12-12' } });
    expect(screen.getByLabelText('Định mức cơ bản (tiết/tuần)')).toHaveValue(18);
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình định mức' }));
    const reload = await screen.findByRole('button', { name: 'Tải lại cấu hình' });
    expect(writes).toHaveLength(1);
    expect(writes[0]?.expectedVersionId).toBe('workload-v1');
    fireEvent.click(reload);
    await waitFor(() => expect(screen.getByLabelText('Định mức cơ bản (tiết/tuần)')).toHaveValue(19));
  });

  // 6. Empty registry provides no create button or form
  it('provides no create button or form when families registry is empty', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([]);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(screen.queryByRole('button', { name: /tạo bản nháp/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/ngày bắt đầu hiệu lực/i)).not.toBeInTheDocument();
  });

  // 7. No raw JSON textarea or arbitrary key/value inputs exist on page
  it('contains no raw JSON textarea or arbitrary key/value inputs in the workspace', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([]);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const { container } = renderWithQuery(<BusinessConfigurationPage />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(container.querySelector('textarea[name="json"]')).not.toBeInTheDocument();
    expect(container.querySelector('textarea[name="payload"]')).not.toBeInTheDocument();
  });

  // 8. Backend family without UI adapter fails closed (no mutation UI)
  it('fails closed when backend family has no matching UI adapter', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'UNSUPPORTED_FAMILY',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(screen.getAllByText('UNSUPPORTED_FAMILY').length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText('Nhóm chính sách này chưa có giao diện quản trị đã được phê duyệt.').length,
    ).toBeGreaterThanOrEqual(1);
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
  });

  // 9. Publication-disabled family does not allow create draft
  it('blocks draft creation when family has publicationEnabled === false', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: false,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(screen.getByText('Tạm dừng công bố')).toBeInTheDocument();
    expect(screen.getByText('Nhóm chính sách này hiện đang tạm dừng công bố.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
  });

  // 10. Resource-kind mismatch fails closed
  it('fails closed when adapter resourceKind mismatches backend family resourceKind', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'ACADEMIC_YEAR',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(
      screen.getByText('Phạm vi tài nguyên của giao diện không khớp với định nghĩa hệ thống.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
  });

  // 11 & 12. Eligible family with test adapter renders checkbox/number input and submits typed draft
  it('renders typed inputs (checkbox & number) and posts valid draft DTO with commandId', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    let createdBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/drafts') && init?.method === 'POST') {
        createdBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'CREATED', streamId: 'stream-1', versionId: 'ver-1' });
      }
      if (url.includes('/business-configuration/policies/stream-1')) {
        return jsonResponse({
          id: 'stream-1',
          familyKey: 'TEST_BOOLEAN_THRESHOLD',
          resourceKind: 'SCHOOL_WIDE',
          academicYearId: null,
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
          versions: [
            makeMockVersion({
              id: 'ver-1',
              streamId: 'stream-1',
              status: 'DRAFT',
              payload: { enabled: true, threshold: 25 },
              effectiveFrom: '2026-09-05T00:00:00.000Z',
            }),
          ],
        });
      }
      if (url.includes('/business-configuration/policies')) {
        return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    const createBtn = await screen.findByRole('button', { name: 'Tạo bản nháp' });
    fireEvent.click(createBtn);

    expect(screen.getByRole('heading', { name: 'Tạo bản nháp chính sách nghiệp vụ' })).toBeInTheDocument();
    const checkbox = screen.getByRole('checkbox', { name: 'Kích hoạt ngưỡng' });
    const numberInput = screen.getByRole('spinbutton', { name: 'Ngưỡng tối thiểu' });
    expect(checkbox).toBeInTheDocument();
    expect(numberInput).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực/i), {
      target: { value: '2026-09-05' },
    });
    fireEvent.change(numberInput, { target: { value: '25' } });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

    await waitFor(() => expect(createdBody).not.toBeNull());
    expect(createdBody).toMatchObject({
      family: 'TEST_BOOLEAN_THRESHOLD',
      resource: { kind: 'SCHOOL_WIDE' },
      payload: { enabled: true, threshold: 25 },
      effectiveFrom: '2026-09-05',
    });
    expect(typeof (createdBody as CapturedCommandBody | null)?.commandId).toBe('string');
  });

  // 13. Unknown fields not present in payload
  it('ensures unknown fields are not added to typed payload', async () => {
    const val = TEST_BOOLEAN_THRESHOLD_ADAPTER.validatePayload({
      enabled: false,
      threshold: 50,
      unknownProp: 'malicious',
    });
    expect(val.valid).toBe(true);
    if (val.valid) {
      expect((val.payload as Record<string, unknown>).unknownProp).toBeUndefined();
    }
  });

  // 14 & 16. Edit draft preserves optimistic concurrency expectedRevision and handles 409
  it('sends expectedRevision on draft edit and surfaces 409 conflict error', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'DRAFT',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          draftRevision: 3,
        }),
      ],
    };

    let editBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      if (url.includes('/business-configuration/policy-versions/ver-1/edit-draft') && init?.method === 'POST') {
        editBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ statusCode: 409, message: 'BUSINESS_POLICY_CONFLICT' }, 409);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    const viewBtn = await screen.findByRole('button', { name: 'Xem lịch sử' });
    fireEvent.click(viewBtn);

    const editBtn = await screen.findByRole('button', { name: 'Chỉnh sửa bản nháp' });
    fireEvent.click(editBtn);

    expect(screen.getByRole('heading', { name: 'Chỉnh sửa bản nháp chính sách' })).toBeInTheDocument();
    expect(screen.getByText(/lần sửa đổi hiện tại: 3/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    await waitFor(() => expect(editBody).not.toBeNull());
    expect(editBody).toMatchObject({
      expectedRevision: 3,
      payload: { enabled: true, threshold: 10 },
    });
    expect(typeof (editBody as CapturedCommandBody | null)?.commandId).toBe('string');

    expect(await screen.findByText(/Dữ liệu xung đột/i)).toBeInTheDocument();
  });

  // 15. Publish action confirms and publishes
  it('prompts confirmation and posts publish mutation with commandId', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'DRAFT',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
        }),
      ],
    };

    let publishCalled = false;
    let publishCommandId: string | undefined;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      if (url.includes('/business-configuration/policy-versions/ver-1/publish') && init?.method === 'POST') {
        publishCalled = true;
        const body = JSON.parse(init.body as string) as Record<string, unknown>;
        publishCommandId = body.commandId as string;
        return jsonResponse({ outcome: 'PUBLISHED', versionId: 'ver-1' });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Công bố' }));

    expect(screen.getByRole('heading', { name: 'Xác nhận công bố chính sách nghiệp vụ' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Công bố chính thức' }));

    await waitFor(() => expect(publishCalled).toBe(true));
    expect(typeof publishCommandId).toBe('string');
    expect(await screen.findByText('Đã công bố chính sách nghiệp vụ thành công.')).toBeInTheDocument();
  });

  // 17. Replace action posts with commandId
  it('replaces an open-ended published version and provides commandId', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'PUBLISHED',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
        }),
      ],
    };

    let replaceBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      if (url.includes('/business-configuration/policy-versions/ver-1/replace') && init?.method === 'POST') {
        replaceBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'REPLACED', versionId: 'ver-2' });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi trong tương lai' }));

    expect(screen.getByRole('heading', { name: 'Thay đổi chính sách trong tương lai' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực mới/i), {
      target: { value: '2026-10-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thay thế' }));

    await waitFor(() => expect(replaceBody).not.toBeNull());
    expect(replaceBody).toMatchObject({
      effectiveFrom: '2026-10-01',
      payload: { enabled: true, threshold: 10 },
    });
    expect(typeof (replaceBody as CapturedCommandBody | null)?.commandId).toBe('string');
  });

  // 18. Retire action posts effectiveUntil and optional reason
  it('retires an open-ended published version with reason and commandId', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'PUBLISHED',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
        }),
      ],
    };

    let retireBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      if (url.includes('/business-configuration/policy-versions/ver-1/retire') && init?.method === 'POST') {
        retireBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'RETIRED', versionId: 'ver-1' });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Kết thúc hiệu lực' }));

    fireEvent.change(screen.getByLabelText(/ngày kết thúc hiệu lực/i), {
      target: { value: '2026-09-30' },
    });
    fireEvent.change(screen.getByLabelText(/lý do kết thúc/i), {
      target: { value: 'Hết kỳ hạn áp dụng theo nghị quyết mới' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận kết thúc' }));

    await waitFor(() => expect(retireBody).not.toBeNull());
    expect(retireBody).toMatchObject({
      effectiveUntil: '2026-09-30',
      reason: 'Hết kỳ hạn áp dụng theo nghị quyết mới',
    });
    expect(typeof (retireBody as CapturedCommandBody | null)?.commandId).toBe('string');
  });

  // 19. Correct action requires reason and creates correction
  it('requires reason when correcting historical published version', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'PUBLISHED',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
        }),
      ],
    };

    let correctBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      if (url.includes('/business-configuration/policy-versions/ver-1/correct') && init?.method === 'POST') {
        correctBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'CORRECTED', versionId: 'ver-2' });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa sai lịch sử' }));

    expect(screen.getByRole('heading', { name: 'Sửa sai lịch sử chính sách nghiệp vụ' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/lý do sửa sai lịch sử/i), {
      target: { value: 'Sửa sai ngưỡng áp dụng do nhầm lẫn biên bản hội đồng' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận sửa sai' }));

    await waitFor(() => expect(correctBody).not.toBeNull());
    expect(correctBody).toMatchObject({
      reason: 'Sửa sai ngưỡng áp dụng do nhầm lẫn biên bản hội đồng',
      payload: { enabled: true, threshold: 10 },
    });
    expect(typeof (correctBody as CapturedCommandBody | null)?.commandId).toBe('string');
  });

  // 20. Reversed versions are strictly read-only
  it('renders reversed versions as read-only with reason and timestamp', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-1',
          streamId: 'stream-1',
          versionNumber: 1,
          status: 'REVERSED',
          payload: { enabled: true, threshold: 10 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          reversedAt: '2026-09-02T10:00:00.000Z',
          reversedByUserId: '44444444-4444-4444-4444-444444444444',
          correctionReason: 'Sai sót biên bản',
        }),
        makeMockVersion({
          id: 'ver-2',
          streamId: 'stream-1',
          versionNumber: 2,
          status: 'PUBLISHED',
          payload: { enabled: true, threshold: 20 },
          validatorVersion: '1.0.0',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          correctsVersionId: 'ver-1',
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    expect(await screen.findByText('Bản ghi chỉ đọc (Đã sửa sai)')).toBeInTheDocument();
    expect(screen.getByText(/lý do sửa sai: Sai sót biên bản/i)).toBeInTheDocument();
    expect(screen.getByText('Đảo ngược:')).toBeInTheDocument();
    expect(screen.getByText('44444444-4444-4444-4444-444444444444')).toBeInTheDocument();
    expect(screen.getByText(/hiệu chỉnh cho phiên bản ID:/i)).toBeInTheDocument();
    expect(screen.getAllByText('ver-1').length).toBeGreaterThanOrEqual(1);
  });

  // 21. Exact-date resolution lookup
  it('calls resolvePolicy with explicit civilDate and renders typed summary', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    let requestedUrl = '';
    const resolutionSuccess: BusinessPolicyResolution = {
      outcome: 'RESOLVED',
      family: 'TEST_BOOLEAN_THRESHOLD',
      resource: { kind: 'SCHOOL_WIDE' },
      requestedCivilDate: '2026-09-15',
      policyVersionId: 'ver-1',
      validatorVersion: '1.0.0',
      effectiveFrom: '2026-09-01',
      effectiveUntil: null,
      payload: { enabled: true, threshold: 15 },
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      if (url.includes('/business-configuration/resolve')) {
        requestedUrl = url;
        return jsonResponse(resolutionSuccess);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />,
    );
    await screen.findByRole('heading', { name: 'Kiểm tra chính sách theo ngày' });

    fireEvent.change(screen.getByRole('combobox', { name: 'Nhóm chính sách' }), {
      target: { value: 'TEST_BOOLEAN_THRESHOLD' },
    });
    fireEvent.change(screen.getByLabelText(/ngày cần tra cứu/i), {
      target: { value: '2026-09-15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    await waitFor(() => expect(requestedUrl).toContain('civilDate=2026-09-15'));
    expect(requestedUrl).toContain('family=TEST_BOOLEAN_THRESHOLD');
    expect(requestedUrl).toContain('kind=SCHOOL_WIDE');

    expect(await screen.findByText(/kết quả tra cứu: Đã tìm thấy chính sách có hiệu lực/i)).toBeInTheDocument();
    expect(screen.getByText(/Tìm thấy chính sách có hiệu lực: Phiên bản/i)).toBeInTheDocument();
    expect(screen.getByTestId('test-adapter-summary')).toBeInTheDocument();
    expect(screen.getByText('Ngưỡng: 15')).toBeInTheDocument();
  });

  // 22. Strict Civil Date Calendar Validation Tests
  it('strictly validates calendar dates using pure arithmetic without browser clock', () => {
    expect(isValidCivilDate('2026-02-30')).toBe(false);
    expect(isValidCivilDate('2025-02-29')).toBe(false);
    expect(isValidCivilDate('2026-04-31')).toBe(false);
    expect(isValidCivilDate('2026-00-10')).toBe(false);
    expect(isValidCivilDate('2026-13-10')).toBe(false);
    expect(isValidCivilDate('invalid-date')).toBe(false);

    expect(isValidCivilDate('2024-02-29')).toBe(true);
    expect(isValidCivilDate('2026-09-06')).toBe(true);
  });

  // 23. Realistic ISO Date wire fixtures normalized without timezone drift
  it('renders realistic ISO wire date strings (e.g. 2026-09-05T00:00:00.000Z) as 2026-09-05 without timezone drift', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-iso',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-05T08:30:00.000Z',
      updatedAt: '2026-09-05T08:30:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-iso',
          streamId: 'stream-iso',
          versionNumber: 1,
          status: 'PUBLISHED',
          effectiveFrom: '2026-09-05T00:00:00.000Z',
          effectiveUntil: '2027-05-31T00:00:00.000Z',
          createdAt: '2026-09-05T08:30:00.000Z',
          publishedAt: '2026-09-05T09:00:00.000Z',
          publishedByUserId: 'user-pub-uuid',
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-iso')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Verify stable ID loaded
    expect(await screen.findByText('ver-iso')).toBeInTheDocument();
    // Verify date normalized to 2026-09-05 and 2027-05-31 without timezone drift
    expect(screen.getAllByText('2026-09-05').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('2027-05-31').length).toBeGreaterThanOrEqual(1);
    // Verify publisher evidence
    expect(screen.getByText('user-pub-uuid')).toBeInTheDocument();
  });

  // 24. Sanitizes unknown backend/Prisma errors
  it('masks raw SQLSTATE and Prisma error details with a safe generic message', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/drafts') && init?.method === 'POST') {
        return jsonResponse(
          {
            statusCode: 500,
            message: 'PrismaClientKnownRequestError: Unique constraint failed on (stream_id) [SQLSTATE 23505]',
          },
          500,
        );
      }
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo bản nháp' }));

    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực/i), { target: { value: '2026-09-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

    expect(await screen.findByText('Không thể hoàn tất yêu cầu. Hãy kiểm tra kết nối và thử lại.')).toBeInTheDocument();
    expect(screen.queryByText(/PrismaClientKnownRequestError/)).not.toBeInTheDocument();
    expect(screen.queryByText(/SQLSTATE/)).not.toBeInTheDocument();
    expect(screen.queryByText(/stream_id/)).not.toBeInTheDocument();
  });

  // 25. Independent read failure states for streamsQuery
  it('renders QueryFailure banner with retry on streamsQuery error and does NOT show empty state', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) {
        return jsonResponse({ statusCode: 500, message: 'Internal Server Error' }, 500);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    // Should render QueryFailure error inside streams section
    expect(await screen.findByRole('button', { name: /thử lại/i })).toBeInTheDocument();
    expect(screen.queryByText('Chưa có luồng chính sách nào')).not.toBeInTheDocument();
  });

  // 26. Independent read failure states for selectedStreamQuery
  it('renders QueryFailure in detail section when selectedStreamQuery fails', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const streamSummary: BusinessPolicyStreamRecord = {
      id: 'stream-err',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-err')) {
        return jsonResponse({ statusCode: 500, message: 'Detail load failed' }, 500);
      }
      if (url.includes('/business-configuration/policies')) {
        return jsonResponse({ items: [streamSummary], page: 1, pageSize: 20, total: 1 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    expect(await screen.findByRole('heading', { name: 'Chi tiết luồng và lịch sử phiên bản' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /thử lại/i })).toBeInTheDocument();
  });

  // 27. ACADEMIC_YEAR Adapter wiring: creates draft with exact academicYearId
  it('wires ACADEMIC_YEAR resource picker and sends exact academicYearId on create draft', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_ACADEMIC_YEAR_CONFIG',
        resourceKind: 'ACADEMIC_YEAR',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'ACADEMIC_OFFICE',
      },
    ];

    let createdBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/drafts') && init?.method === 'POST') {
        createdBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'CREATED', streamId: 'stream-ay', versionId: 'ver-ay' });
      }
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_ACADEMIC_YEAR_CONFIG_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo bản nháp' }));

    // Resource picker rendered
    expect(screen.getByTestId('test-academic-year-resource-picker')).toBeInTheDocument();

    // Select academic year
    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn năm học áp dụng' }), {
      target: { value: EXACT_TEST_ACADEMIC_YEAR_ID },
    });
    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực/i), {
      target: { value: '2026-09-05' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

    await waitFor(() => expect(createdBody).not.toBeNull());
    expect(createdBody).toMatchObject({
      family: 'TEST_ACADEMIC_YEAR_CONFIG',
      resource: {
        kind: 'ACADEMIC_YEAR',
        academicYearId: EXACT_TEST_ACADEMIC_YEAR_ID,
      },
      payload: { maxCredits: 30 },
      effectiveFrom: '2026-09-05',
    });
  });

  // 28. ACADEMIC_YEAR Adapter wiring: fails closed if ResourceEditorComponent is missing
  it('fails closed when an ACADEMIC_YEAR family has an adapter lacking ResourceEditorComponent', async () => {
    const adapterWithoutResourceEditor: BusinessPolicyUiAdapter<{ val: string }> = {
      familyKey: 'TEST_ACADEMIC_YEAR_CONFIG',
      validatorVersion: '1.0.0',
      displayName: 'Không có resource editor',
      description: 'Adapter thiếu resource editor',
      resourceKind: 'ACADEMIC_YEAR',
      initialPayload: () => ({ val: 'test' }),
      validatePayload: () => ({ valid: true, payload: { val: 'test' } }),
      EditorComponent: () => <div>Editor</div>,
      SummaryComponent: () => <div>Summary</div>,
      // ResourceEditorComponent omitted intentionally
    };

    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_ACADEMIC_YEAR_CONFIG',
        resourceKind: 'ACADEMIC_YEAR',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'ACADEMIC_OFFICE',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[adapterWithoutResourceEditor]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    expect(screen.getByText('Giao diện quản trị thiếu thành phần chọn tài nguyên năm học bắt buộc.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
  });

  // 29. ACADEMIC_YEAR Resolution sends exact academicYearId
  it('wires ACADEMIC_YEAR resource picker into exact-date resolution and sends academicYearId', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_ACADEMIC_YEAR_CONFIG',
        resourceKind: 'ACADEMIC_YEAR',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'ACADEMIC_OFFICE',
      },
    ];

    let requestedUrl = '';
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      if (url.includes('/business-configuration/resolve')) {
        requestedUrl = url;
        return jsonResponse({
          outcome: 'RESOLVED',
          family: 'TEST_ACADEMIC_YEAR_CONFIG',
          resource: { kind: 'ACADEMIC_YEAR', academicYearId: EXACT_TEST_ACADEMIC_YEAR_ID },
          requestedCivilDate: '2026-09-15',
          validatorVersion: '1.0.0',
          payload: { maxCredits: 30 },
          effectiveFrom: '2026-09-01',
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_ACADEMIC_YEAR_CONFIG_ADAPTER]} />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Nhóm chính sách' }), {
      target: { value: 'TEST_ACADEMIC_YEAR_CONFIG' },
    });

    // Resource picker should appear in resolution form
    expect(screen.getByTestId('test-academic-year-resource-picker')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('combobox', { name: 'Chọn năm học áp dụng' }), {
      target: { value: EXACT_TEST_ACADEMIC_YEAR_ID },
    });
    fireEvent.change(screen.getByLabelText(/ngày cần tra cứu/i), {
      target: { value: '2026-09-15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    await waitFor(() => expect(requestedUrl).toContain(`academicYearId=${EXACT_TEST_ACADEMIC_YEAR_ID}`));
    expect(requestedUrl).toContain('kind=ACADEMIC_YEAR');
    expect(await screen.findByText('Tín chỉ tối đa: 30')).toBeInTheDocument();
  });

  // -------------------------------------------------------------------------------------------------
  // 30. VERSION-AWARE REGRESSION TESTS (Section 16 of forward correction instructions)
  // -------------------------------------------------------------------------------------------------

  // 16.1. Backend current family = v2, only v1 adapter exists -> current mutation disabled
  it('16.1: disables current mutation with explicit mismatch error when backend is v2 and only v1 adapter exists', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />); // Only v1 adapter provided
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    expect(
      screen.getByText('Giao diện quản trị chưa hỗ trợ phiên bản hợp đồng hiện tại của nhóm chính sách.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
  });

  // 16.2. Backend current family = v2, v1 + v2 adapters exist -> create uses v2 adapter
  it('16.2: uses v2 adapter when backend family currentValidatorVersion is 2.0.0 and both v1 and v2 exist', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    let createdBody: CapturedCommandBody | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/drafts') && init?.method === 'POST') {
        createdBody = JSON.parse(init.body as string) as Record<string, unknown>;
        return jsonResponse({ outcome: 'CREATED', streamId: 'stream-1', versionId: 'ver-v2' });
      }
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo bản nháp' }));

    // Verify v2 editor rendered
    expect(screen.getByTestId('test-adapter-editor-v2')).toBeInTheDocument();
    expect(screen.getByLabelText('Kích hoạt ngưỡng v2')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực/i), { target: { value: '2026-09-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

    await waitFor(() => expect(createdBody).not.toBeNull());
    // Initial payload of v2 is threshold 25
    expect((createdBody as CapturedCommandBody | null)?.payload).toMatchObject({ enabled: true, threshold: 25 });
  });

  // 16.3. Historical PUBLISHED v1 -> summary uses v1 adapter
  it('16.3: renders historical published version using exact v1 adapter summary', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-hist',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-v1-hist',
          streamId: 'stream-hist',
          versionNumber: 1,
          status: 'PUBLISHED',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 12 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-hist')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    expect(await screen.findByTestId('test-adapter-summary')).toBeInTheDocument();
    expect(screen.getByText('Ngưỡng: 12')).toBeInTheDocument();
  });

  // 16.4. Historical v1 with no v1 adapter -> no raw payload, metadata-only
  it('16.4: does not display raw payload when historical version lacks exact version adapter', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-hist-nov1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-v1-noadapter',
          streamId: 'stream-hist-nov1',
          versionNumber: 1,
          status: 'PUBLISHED',
          validatorVersion: '1.0.0',
          payload: { secretData: 'TOP_SECRET_V1' },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-hist-nov1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    // Only v2 adapter is provided, v1 adapter is absent
    renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    expect(await screen.findByText(/giao diện quản trị chưa hỗ trợ hiển thị nội dung cho phiên bản xác thực này \(1\.0\.0\)/i)).toBeInTheDocument();
    expect(screen.queryByText(/TOP_SECRET_V1/)).not.toBeInTheDocument();
    expect(screen.getByText('ver-v1-noadapter')).toBeInTheDocument(); // Metadata remains visible
  });

  // 16.5. DRAFT v1 while current family v2 -> edit uses v1 adapter
  it('16.5: edits retained v1 draft using exact v1 adapter even when current family version is v2', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-draft-v1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-draft-v1',
          streamId: 'stream-draft-v1',
          versionNumber: 1,
          status: 'DRAFT',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 14 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-draft-v1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa bản nháp' }));

    // Uses v1 editor
    expect(await screen.findByTestId('test-adapter-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('test-adapter-editor-v2')).not.toBeInTheDocument();
  });

  // 16.6. DRAFT v1 publish -> allowed only with exact v1 adapter
  it('16.6: allows publish of v1 draft when exact v1 adapter is present, disables when absent', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-draft-v1-pub',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-draft-v1-pub',
          streamId: 'stream-draft-v1-pub',
          versionNumber: 1,
          status: 'DRAFT',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 14 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-draft-v1-pub')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    // Case A: when only v2 adapter is provided, publish is disabled with message
    const { unmount } = renderWithQuery(
      <BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]} />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    expect(await screen.findByText('Không thể thao tác vì thiếu giao diện cho phiên bản 1.0.0.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Công bố' })).not.toBeInTheDocument();
    unmount();

    // Case B: when exact v1 adapter is provided, publish button is enabled
    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    expect(await screen.findByRole('button', { name: 'Công bố' })).toBeInTheDocument();
  });

  // 16.7. RESOLVED result validatorVersion=v1 -> summary uses v1 adapter
  it('16.7: renders resolution result with v1 adapter summary when result validatorVersion is 1.0.0', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      if (url.includes('/business-configuration/resolve')) {
        return jsonResponse({
          outcome: 'RESOLVED',
          family: 'TEST_BOOLEAN_THRESHOLD',
          resource: { kind: 'SCHOOL_WIDE' },
          requestedCivilDate: '2026-09-01',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 10 },
          effectiveFrom: '2026-09-01',
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.change(await screen.findByRole('combobox', { name: 'Nhóm chính sách' }), {
      target: { value: 'TEST_BOOLEAN_THRESHOLD' },
    });
    fireEvent.change(screen.getByLabelText(/ngày cần tra cứu/i), {
      target: { value: '2026-09-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    // Renders v1 summary
    expect(await screen.findByTestId('test-adapter-summary')).toBeInTheDocument();
    expect(screen.queryByTestId('test-adapter-summary-v2')).not.toBeInTheDocument();
  });

  // 16.8. Correction source=v1/current=v2 -> source payload is not silently reinterpreted by v2 editor
  it('16.8: does not silently preload v1 payload into v2 correction editor; initializes from v2 initialPayload', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-correct-v1',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-source-v1',
          streamId: 'stream-correct-v1',
          versionNumber: 1,
          status: 'PUBLISHED',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 10 }, // old v1 payload threshold 10
          effectiveFrom: '2026-09-01T00:00:00.000Z',
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-correct-v1')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(
      <BusinessConfigurationPage
        adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER]}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa sai lịch sử' }));

    // Editor should be v2
    expect(await screen.findByTestId('test-adapter-editor-v2')).toBeInTheDocument();
    // In v2, initial threshold is 25 (NOT the 10 from v1!)
    const input = screen.getByRole('spinbutton', { name: 'Ngưỡng tối thiểu v2' }) as HTMLInputElement;
    expect(input.value).toBe('25');
  });

  // --- UNIT TESTS: REGISTRY & MATCHING HELPERS ---
  describe('findUiAdapter and matching helpers', () => {
    it('requires exact triple identity (familyKey, validatorVersion, resourceKind)', () => {
      const adapters = [TEST_BOOLEAN_THRESHOLD_ADAPTER];
      expect(findUiAdapter(adapters, 'TEST_BOOLEAN_THRESHOLD', '1.0.0', 'SCHOOL_WIDE')).toBe(
        TEST_BOOLEAN_THRESHOLD_ADAPTER,
      );
      // Mismatched resourceKind returns undefined
      expect(findUiAdapter(adapters, 'TEST_BOOLEAN_THRESHOLD', '1.0.0', 'ACADEMIC_YEAR')).toBeUndefined();
      // Mismatched validatorVersion returns undefined
      expect(findUiAdapter(adapters, 'TEST_BOOLEAN_THRESHOLD', '2.0.0', 'SCHOOL_WIDE')).toBeUndefined();
      // Mismatched familyKey returns undefined
      expect(findUiAdapter(adapters, 'OTHER_KEY', '1.0.0', 'SCHOOL_WIDE')).toBeUndefined();
    });

    it('matchUiAdapterForRead allows publicationEnabled=false while matchUiAdapterForMutation disallows it', () => {
      const family: BusinessPolicyFamilyMetadata = {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: false,
        downstreamAuthority: 'TEST_AUTHORITY',
      };
      const adapters = [TEST_BOOLEAN_THRESHOLD_ADAPTER];
      const readMatch = matchUiAdapterForRead(adapters, family);
      expect(readMatch.isEligibleForRead).toBe(true);
      expect(readMatch.adapter).toBe(TEST_BOOLEAN_THRESHOLD_ADAPTER);

      const mutationMatch = matchUiAdapterForMutation(adapters, family);
      expect(mutationMatch.isEligibleForMutation).toBe(false);
      expect(mutationMatch.mismatchReason).toContain('tạm dừng công bố');
    });

    it('matchVersionUiAdapterForMutation checks publicationEnabled, exact version, and exact resourceKind', () => {
      const family: BusinessPolicyFamilyMetadata = {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '2.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      };
      const adapters = [TEST_BOOLEAN_THRESHOLD_ADAPTER, TEST_BOOLEAN_THRESHOLD_V2_ADAPTER];
      // Matching v1 draft for publicationEnabled=true family
      const v1Match = matchVersionUiAdapterForMutation(adapters, family, '1.0.0', 'SCHOOL_WIDE');
      expect(v1Match.isEligibleForMutation).toBe(true);
      expect(v1Match.adapter).toBe(TEST_BOOLEAN_THRESHOLD_ADAPTER);

      // Mismatched resourceKind
      const kindMismatch = matchVersionUiAdapterForMutation(adapters, family, '1.0.0', 'ACADEMIC_YEAR');
      expect(kindMismatch.isEligibleForMutation).toBe(false);
      expect(kindMismatch.mismatchReason).toContain('không khớp');

      // Disabled family
      const disabledMatch = matchVersionUiAdapterForMutation(
        adapters,
        { ...family, publicationEnabled: false },
        '1.0.0',
        'SCHOOL_WIDE',
      );
      expect(disabledMatch.isEligibleForMutation).toBe(false);
      expect(disabledMatch.mismatchReason).toContain('tạm dừng công bố');
    });
  });

  // --- §4: DISABLED-FAMILY DRAFT ACTIONS ---
  it('17.1: hides Edit and Publish for DRAFT when family has publicationEnabled=false, showing bounded message', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: false,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-draft-disabled',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-draft-dis',
          streamId: 'stream-draft-disabled',
          versionNumber: 1,
          status: 'DRAFT',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 10 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-draft-disabled')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Edit and Publish must be hidden
    expect(screen.queryByRole('button', { name: 'Chỉnh sửa bản nháp' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Công bố' })).not.toBeInTheDocument();

    // Bounded message must be displayed
    expect(
      await screen.findByText('Nhóm chính sách hiện đang tạm dừng công bố và không cho phép thao tác quản trị.'),
    ).toBeInTheDocument();
  });

  it('17.2: shows Edit and Publish for DRAFT when family has publicationEnabled=true and exact adapter exists', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];
    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-draft-enabled',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-draft-en',
          streamId: 'stream-draft-enabled',
          versionNumber: 1,
          status: 'DRAFT',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 10 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-draft-enabled')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Edit and Publish must be visible
    expect(await screen.findByRole('button', { name: 'Chỉnh sửa bản nháp' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Công bố' })).toBeInTheDocument();
  });

  // --- §5: RESOURCE-KIND MISMATCH REGRESSION ---
  it('18.1: fails closed when stream is SCHOOL_WIDE but adapter has same family/version with ACADEMIC_YEAR', async () => {
    const MISMATCHED_KIND_ADAPTER: BusinessPolicyUiAdapter<{ threshold: number }> = {
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      validatorVersion: '1.0.0',
      displayName: 'Adapter sai resourceKind',
      description: 'Adapter ACADEMIC_YEAR cho family SCHOOL_WIDE',
      resourceKind: 'ACADEMIC_YEAR',
      initialPayload: () => ({ threshold: 10 }),
      validatePayload: (v) => ({ valid: true, payload: v as { threshold: number } }),
      EditorComponent: () => <div>Editor</div>,
      SummaryComponent: () => <div data-testid="mismatched-summary">Summary</div>,
      ResourceEditorComponent: () => <div>Resource Editor</div>,
    };

    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const stream: BusinessPolicyStreamRecord = {
      id: 'stream-kind-mismatch',
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      resourceKind: 'SCHOOL_WIDE',
      academicYearId: null,
      createdAt: '2026-09-01T00:00:00.000Z',
      updatedAt: '2026-09-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-kind-mismatch-draft',
          streamId: 'stream-kind-mismatch',
          versionNumber: 1,
          status: 'DRAFT',
          validatorVersion: '1.0.0',
          payload: { enabled: true, threshold: 10 },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies/stream-kind-mismatch')) return jsonResponse(stream);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [stream], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[MISMATCHED_KIND_ADAPTER]} />);

    // Section A table must NOT label this mismatch adapter as "Đã phê duyệt"
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });
    expect(screen.queryByText('Đã phê duyệt')).not.toBeInTheDocument();
    expect(screen.getByText('Chưa có giao diện')).toBeInTheDocument();

    // Stream history fail closed
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // No typed summary component
    expect(screen.queryByTestId('mismatched-summary')).not.toBeInTheDocument();

    // No Edit or Publish button
    expect(screen.queryByRole('button', { name: 'Chỉnh sửa bản nháp' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Công bố' })).not.toBeInTheDocument();

    // Safe mismatch message
    expect(
      await screen.findByText('Phạm vi tài nguyên của giao diện không khớp với định nghĩa hệ thống.'),
    ).toBeInTheDocument();
  });

  // --- §7: RESOLUTION FAIL-CLOSED TESTS ---
  it('19.1: resolution picker excludes family without matching adapter and blocks resolution request', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'NO_ADAPTER_FAMILY',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    const select = screen.getByRole('combobox', { name: 'Nhóm chính sách' });
    expect(select.querySelector('option[value="NO_ADAPTER_FAMILY"]')).toBeNull();
    expect(screen.getByText('Không có nhóm chính sách nào có giao diện hỗ trợ tra cứu')).toBeInTheDocument();
  });

  it('19.2: resolution picker includes family with exact read adapter and executes resolution request', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const resolutionResult: BusinessPolicyResolution = {
      outcome: 'RESOLVED',
      family: 'TEST_BOOLEAN_THRESHOLD',
      requestedCivilDate: '2026-09-01',
      resource: { kind: 'SCHOOL_WIDE' },
      policyVersionId: 'ver-res-1',
      validatorVersion: '1.0.0',
      payload: { enabled: true, threshold: 10 },
      effectiveFrom: '2026-09-01',
      effectiveUntil: null,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      if (url.includes('/business-configuration/resolve')) return jsonResponse(resolutionResult);
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    fireEvent.change(screen.getByRole('combobox', { name: 'Nhóm chính sách' }), {
      target: { value: 'TEST_BOOLEAN_THRESHOLD' },
    });
    fireEvent.change(screen.getByLabelText(/ngày cần tra cứu/i), {
      target: { value: '2026-09-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    expect(await screen.findByTestId('test-adapter-summary')).toBeInTheDocument();
  });

  it('19.3: resolution picker excludes family when adapter has mismatched resourceKind', async () => {
    const WRONG_KIND_ADAPTER: BusinessPolicyUiAdapter<{ threshold: number }> = {
      familyKey: 'TEST_BOOLEAN_THRESHOLD',
      validatorVersion: '1.0.0',
      displayName: 'Sai resourceKind',
      description: 'Mismatched resource kind',
      resourceKind: 'ACADEMIC_YEAR',
      initialPayload: () => ({ threshold: 10 }),
      validatePayload: (v) => ({ valid: true, payload: v as { threshold: number } }),
      EditorComponent: () => <div>Editor</div>,
      SummaryComponent: () => <div>Summary</div>,
      ResourceEditorComponent: () => <div>ResourceEditor</div>,
    };

    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[WRONG_KIND_ADAPTER]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    const select = screen.getByRole('combobox', { name: 'Nhóm chính sách' });
    expect(select.querySelector('option[value="TEST_BOOLEAN_THRESHOLD"]')).toBeNull();
    expect(screen.getByText('Không có nhóm chính sách nào có giao diện hỗ trợ tra cứu')).toBeInTheDocument();
  });

  it('19.4: resolution picker excludes ACADEMIC_YEAR family when adapter lacks ResourceEditorComponent', async () => {
    const NO_RESOURCE_EDITOR_ADAPTER: BusinessPolicyUiAdapter<{ maxCredits: number }> = {
      familyKey: 'TEST_ACADEMIC_YEAR_CONFIG',
      validatorVersion: '1.0.0',
      displayName: 'Không có resource editor',
      description: 'Adapter thiếu ResourceEditorComponent',
      resourceKind: 'ACADEMIC_YEAR',
      initialPayload: () => ({ maxCredits: 30 }),
      validatePayload: (v) => ({ valid: true, payload: v as { maxCredits: number } }),
      EditorComponent: () => <div>Editor</div>,
      SummaryComponent: () => <div>Summary</div>,
    };

    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_ACADEMIC_YEAR_CONFIG',
        resourceKind: 'ACADEMIC_YEAR',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: true,
        downstreamAuthority: 'ACADEMIC_OFFICE',
      },
    ];

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[NO_RESOURCE_EDITOR_ADAPTER]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    const select = screen.getByRole('combobox', { name: 'Nhóm chính sách' });
    expect(select.querySelector('option[value="TEST_ACADEMIC_YEAR_CONFIG"]')).toBeNull();
    expect(screen.getByText('Không có nhóm chính sách nào có giao diện hỗ trợ tra cứu')).toBeInTheDocument();
  });

  it('19.5: allows resolution for family with publicationEnabled=false while mutation controls remain disabled', async () => {
    const families: BusinessPolicyFamilyMetadata[] = [
      {
        key: 'TEST_BOOLEAN_THRESHOLD',
        resourceKind: 'SCHOOL_WIDE',
        currentValidatorVersion: '1.0.0',
        publicationEnabled: false,
        downstreamAuthority: 'TEST_AUTHORITY',
      },
    ];

    const resolutionResult: BusinessPolicyResolution = {
      outcome: 'RESOLVED',
      family: 'TEST_BOOLEAN_THRESHOLD',
      requestedCivilDate: '2026-09-01',
      resource: { kind: 'SCHOOL_WIDE' },
      policyVersionId: 'ver-res-disabled',
      validatorVersion: '1.0.0',
      payload: { enabled: true, threshold: 10 },
      effectiveFrom: '2026-09-01',
      effectiveUntil: null,
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse(families);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      if (url.includes('/business-configuration/resolve')) return jsonResponse(resolutionResult);
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[TEST_BOOLEAN_THRESHOLD_ADAPTER]} />);
    await screen.findByRole('heading', { name: 'Chính sách nghiệp vụ' });

    // Mutation control is disabled in Section A
    expect(screen.queryByRole('button', { name: 'Tạo bản nháp' })).not.toBeInTheDocument();
    expect(screen.getByText('Nhóm chính sách này hiện đang tạm dừng công bố.')).toBeInTheDocument();

    // But resolution picker includes this family for read inspection
    fireEvent.change(screen.getByRole('combobox', { name: 'Nhóm chính sách' }), {
      target: { value: 'TEST_BOOLEAN_THRESHOLD' },
    });
    fireEvent.change(screen.getByLabelText(/ngày cần tra cứu/i), {
      target: { value: '2026-09-01' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tra cứu' }));

    // Resolution summary renders successfully
    expect(await screen.findByTestId('test-adapter-summary')).toBeInTheDocument();
  });
});

describe('P1-032 Operational-start admin UI integration', () => {
  const OPERATIONAL_START_FAMILY: BusinessPolicyFamilyMetadata = {
    key: 'OPERATIONAL_START',
    resourceKind: 'ACADEMIC_YEAR',
    currentValidatorVersion: 'v1',
    publicationEnabled: true,
    downstreamAuthority: 'TIMETABLE_AUTHORITY',
  };

  const MOCK_ACADEMIC_YEAR_OPTIONS = [
    {
      id: 'ay-2026-2027',
      code: '2026-2027',
      name: 'Năm học 2026-2027',
    },
    {
      id: 'ay-2027-2028',
      code: '2027-2028',
      name: 'Năm học 2027-2028',
    },
  ];

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('A1: registers OPERATIONAL_START/v1/ACADEMIC_YEAR production adapter with exact triple identity', () => {
    const adapter = PRODUCTION_BUSINESS_POLICY_UI_ADAPTERS.find((a) => a.familyKey === 'OPERATIONAL_START')!;
    expect(adapter).toBeDefined();
    expect(adapter.familyKey).toBe('OPERATIONAL_START');
    expect(adapter.validatorVersion).toBe('v1');
    expect(adapter.resourceKind).toBe('ACADEMIC_YEAR');
    expect(adapter.displayName).toBe('Bắt đầu vận hành');
    expect(adapter.ResourceEditorComponent).toBeDefined();
    expect(OPERATIONAL_START_UI_ADAPTER).toBe(adapter);
  });

  it('A2: validates OPERATIONAL_START payload strictly without browser clock comparison', () => {
    const adapter = OPERATIONAL_START_UI_ADAPTER;

    // Initial payload
    expect(adapter.initialPayload()).toEqual({ operationalStartDate: '' });

    // Valid civil date
    const validRes = adapter.validatePayload({ operationalStartDate: '2026-09-05' });
    expect(validRes.valid).toBe(true);
    if (validRes.valid) {
      expect(validRes.payload).toEqual({ operationalStartDate: '2026-09-05' });
    }

    // Past and future dates are both accepted by client validation (no browser clock logic)
    expect(adapter.validatePayload({ operationalStartDate: '2000-01-01' }).valid).toBe(true);
    expect(adapter.validatePayload({ operationalStartDate: '2099-12-31' }).valid).toBe(true);

    // Invalid calendar dates rejected by strict civil date arithmetic
    expect(adapter.validatePayload({ operationalStartDate: '2026-02-29' }).valid).toBe(false); // not leap year
    expect(adapter.validatePayload({ operationalStartDate: '2024-02-29' }).valid).toBe(true); // leap year
    expect(adapter.validatePayload({ operationalStartDate: '2026-13-01' }).valid).toBe(false); // month 13
    expect(adapter.validatePayload({ operationalStartDate: '2026-04-31' }).valid).toBe(false); // April has 30 days
    expect(adapter.validatePayload({ operationalStartDate: '2026/09/05' }).valid).toBe(false); // wrong delimiter
    expect(adapter.validatePayload({ operationalStartDate: '2026-9-5' }).valid).toBe(false); // non-padded
    expect(adapter.validatePayload({ operationalStartDate: 'invalid' }).valid).toBe(false);
    expect(adapter.validatePayload({ operationalStartDate: '' }).valid).toBe(false);

    // Extra properties rejected
    expect(
      adapter.validatePayload({ operationalStartDate: '2026-09-05', extra: 'forbidden' }).valid,
    ).toBe(false);

    // Non-objects and arrays rejected
    expect(adapter.validatePayload(null).valid).toBe(false);
    expect(adapter.validatePayload(undefined).valid).toBe(false);
    expect(adapter.validatePayload(['2026-09-05']).valid).toBe(false);
    expect(adapter.validatePayload({}).valid).toBe(false);
  });

  it('B1: AcademicYear picker calls only the business-configuration academic-year-options endpoint and handles loading/empty/error', async () => {
    const adapter = OPERATIONAL_START_UI_ADAPTER;
    expect(adapter.ResourceEditorComponent).toBeDefined();
    const ResourceEditor = adapter.ResourceEditorComponent!;

    // Case 1: Successful load
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/academic-year-options')) {
        return jsonResponse({
          items: MOCK_ACADEMIC_YEAR_OPTIONS,
          page: 1,
          pageSize: 100,
          total: 2,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    let selectedResource: BusinessConfigurationResource = { kind: 'ACADEMIC_YEAR', academicYearId: '' };
    const handleChange = vi.fn((res: BusinessConfigurationResource) => {
      selectedResource = res;
    });

    const { unmount } = renderWithQuery(
      <ResourceEditor
        resource={selectedResource}
        onChange={handleChange}
        disabled={false}
      />,
    );

    // Renders options with code and name
    expect(await screen.findByRole('option', { name: '2026-2027 — Năm học 2026-2027' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '2027-2028 — Năm học 2027-2028' })).toBeInTheDocument();

    // Verify endpoint called
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/business-configuration/academic-year-options'),
      expect.anything(),
    );

    // Selecting an option emits actual ID
    fireEvent.change(screen.getByRole('combobox', { name: 'Năm học áp dụng' }), {
      target: { value: 'ay-2026-2027' },
    });
    expect(handleChange).toHaveBeenCalledWith({
      kind: 'ACADEMIC_YEAR',
      academicYearId: 'ay-2026-2027',
    });

    unmount();

    // Case 2: Error state with retry
    let failCount = 1;
    const fetchFailMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/academic-year-options')) {
        if (failCount > 0) {
          failCount--;
          return new Response(JSON.stringify({ message: 'Network error' }), { status: 500 });
        }
        return jsonResponse({
          items: MOCK_ACADEMIC_YEAR_OPTIONS,
          page: 1,
          pageSize: 100,
          total: 2,
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchFailMock);

    renderWithQuery(
      <ResourceEditor
        resource={{ kind: 'ACADEMIC_YEAR', academicYearId: '' }}
        onChange={vi.fn()}
        disabled={false}
      />,
    );

    expect(await screen.findByText('Lỗi tải danh sách năm học')).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: 'Thử lại' });
    fireEvent.click(retryBtn);

    // After retry succeeds, options appear
    expect(await screen.findByRole('option', { name: '2026-2027 — Năm học 2026-2027' })).toBeInTheDocument();
  });

  it('B2: AcademicYear picker exhaustively loads all pages if total > pageSize', async () => {
    const adapter = OPERATIONAL_START_UI_ADAPTER;
    const ResourceEditor = adapter.ResourceEditorComponent!;

    const page1Items = [{ id: 'ay-p1', code: '2025-2026', name: 'Năm học 2025-2026' }];
    const page2Items = [{ id: 'ay-p2', code: '2026-2027', name: 'Năm học 2026-2027' }];

    const fetchPagingMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/academic-year-options')) {
        if (url.includes('page=1')) {
          return jsonResponse({ items: page1Items, page: 1, pageSize: 1, total: 2 });
        }
        if (url.includes('page=2')) {
          return jsonResponse({ items: page2Items, page: 2, pageSize: 1, total: 2 });
        }
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchPagingMock);

    renderWithQuery(
      <ResourceEditor
        resource={{ kind: 'ACADEMIC_YEAR', academicYearId: '' }}
        onChange={vi.fn()}
        disabled={false}
      />,
    );

    // Both pages must be loaded and displayed
    expect(await screen.findByRole('option', { name: '2025-2026 — Năm học 2025-2026' })).toBeInTheDocument();
    expect(await screen.findByRole('option', { name: '2026-2027 — Năm học 2026-2027' })).toBeInTheDocument();
  });

  it('C: OPERATIONAL_START create form omits effectiveUntil input and request omits effectiveUntil property', async () => {
    let capturedBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([OPERATIONAL_START_FAMILY]);
      if (url.includes('/business-configuration/policies') && init?.method === 'POST') {
        capturedBody = JSON.parse(String(init.body));
        return jsonResponse({
          streamId: 'stream-op-start-new',
          versionId: 'ver-op-start-new',
        });
      }
      if (url.includes('/business-configuration/academic-year-options')) {
        return jsonResponse({ items: MOCK_ACADEMIC_YEAR_OPTIONS, page: 1, pageSize: 100, total: 2 });
      }
      if (url.includes('/business-configuration/policies')) {
        return jsonResponse({ items: [], page: 1, pageSize: 20, total: 0 });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[OPERATIONAL_START_UI_ADAPTER]} />);

    // Click "Tạo bản nháp"
    fireEvent.click(await screen.findByRole('button', { name: 'Tạo bản nháp' }));
    expect(await screen.findByRole('heading', { name: 'Tạo bản nháp chính sách nghiệp vụ' })).toBeInTheDocument();

    // Verify effectiveFrom is present, but effectiveUntil is NOT present
    expect(screen.getByLabelText(/ngày bắt đầu hiệu lực/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/ngày kết thúc hiệu lực/i)).not.toBeInTheDocument();

    // Select Academic Year
    await screen.findByRole('option', { name: '2026-2027 — Năm học 2026-2027' });
    fireEvent.change(screen.getByRole('combobox', { name: 'Năm học áp dụng' }), {
      target: { value: 'ay-2026-2027' },
    });

    // Fill effectiveFrom and operationalStartDate
    fireEvent.change(screen.getByLabelText(/ngày bắt đầu hiệu lực/i), {
      target: { value: '2026-09-01' },
    });
    fireEvent.change(screen.getByLabelText('Ngày bắt đầu vận hành'), {
      target: { value: '2026-09-05' },
    });

    // Submit form
    fireEvent.click(screen.getByRole('button', { name: 'Lưu bản nháp' }));

    await waitFor(() => {
      expect(capturedBody).not.toBeNull();
    });

    expect(capturedBody).toMatchObject({
      family: 'OPERATIONAL_START',
      resource: {
        kind: 'ACADEMIC_YEAR',
        academicYearId: 'ay-2026-2027',
      },
      effectiveFrom: '2026-09-01',
      payload: {
        operationalStartDate: '2026-09-05',
      },
    });
    // Crucial: effectiveUntil must NOT be in the body
    expect(capturedBody).not.toHaveProperty('effectiveUntil');
  });

  it('D: Server-owned allowedActions is the sole authority for lifecycle buttons (independent of browser clock)', async () => {
    // Fixture with scheduled version: allowedActions = ['SUPERSEDE_SCHEDULED_AUTHORITY']
    const streamScheduled: BusinessPolicyStreamRecord = {
      id: 'stream-op-scheduled',
      familyKey: 'OPERATIONAL_START',
      resourceKind: 'ACADEMIC_YEAR',
      academicYearId: 'ay-2026-2027',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-scheduled-1',
          streamId: 'stream-op-scheduled',
          versionNumber: 1,
          status: 'PUBLISHED',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          allowedActions: ['SUPERSEDE_SCHEDULED_AUTHORITY'],
          actionEvaluationCivilDate: '2026-08-15',
          validatorVersion: 'v1',
          payload: { operationalStartDate: '2026-09-05' },
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([OPERATIONAL_START_FAMILY]);
      if (url.includes('/business-configuration/policies/stream-op-scheduled')) return jsonResponse(streamScheduled);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [streamScheduled], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[OPERATIONAL_START_UI_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Must show ONLY "Thay đổi lịch bắt đầu đã lên lịch"
    expect(await screen.findByRole('button', { name: 'Thay đổi lịch bắt đầu đã lên lịch' })).toBeInTheDocument();

    // Must NOT show Replace, Retire, or Correct
    expect(screen.queryByRole('button', { name: 'Thay đổi trong tương lai' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kết thúc hiệu lực' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sửa sai lịch sử' })).not.toBeInTheDocument();

    // Action evaluation civil date evidence is rendered
    expect(screen.getByText('Ngày nghiệp vụ dùng để xác định thao tác:')).toBeInTheDocument();
    expect(screen.getByText('2026-08-15')).toBeInTheDocument();
  });

  it('E: Dedicated scheduled supersession workflow executes POST with exact body and sanitized error handling', async () => {
    const streamScheduled: BusinessPolicyStreamRecord = {
      id: 'stream-op-supersede',
      familyKey: 'OPERATIONAL_START',
      resourceKind: 'ACADEMIC_YEAR',
      academicYearId: 'ay-2026-2027',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-01T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-to-supersede',
          streamId: 'stream-op-supersede',
          versionNumber: 1,
          status: 'PUBLISHED',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          allowedActions: ['SUPERSEDE_SCHEDULED_AUTHORITY'],
          actionEvaluationCivilDate: '2026-08-20',
          validatorVersion: 'v1',
          payload: { operationalStartDate: '2026-09-05' },
        }),
      ],
    };

    let capturedPostUrl = '';
    let capturedPostBody: Record<string, unknown> | null = null;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([OPERATIONAL_START_FAMILY]);
      if (url.includes('/supersede-scheduled-authority') && init?.method === 'POST') {
        capturedPostUrl = url;
        capturedPostBody = JSON.parse(String(init.body));
        return jsonResponse({
          streamId: 'stream-op-supersede',
          supersededVersionId: 'ver-to-supersede',
          newVersionId: 'ver-superseded-successor',
          versionNumber: 2,
        });
      }
      if (url.includes('/business-configuration/policies/stream-op-supersede')) return jsonResponse(streamScheduled);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [streamScheduled], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[OPERATIONAL_START_UI_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Click scheduled supersession button
    fireEvent.click(await screen.findByRole('button', { name: 'Thay đổi lịch bắt đầu đã lên lịch' }));

    // Verify modal heading
    expect(await screen.findByRole('heading', { name: 'Thay đổi lịch bắt đầu đã lên lịch' })).toBeInTheDocument();

    // Verify read-only evidence
    expect(screen.getAllByText('ver-to-supersede').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('2026-08-20').length).toBeGreaterThanOrEqual(1);

    // Verify no editable effectivity dates
    expect(screen.queryByLabelText(/ngày bắt đầu hiệu lực mới/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/ngày kết thúc hiệu lực/i)).not.toBeInTheDocument();

    // The editor should be pre-populated with source operationalStartDate ('2026-09-05')
    const dateInput = screen.getByLabelText('Ngày bắt đầu vận hành');
    expect(dateInput).toHaveValue('2026-09-05');

    // Change the date to '2026-09-10'
    fireEvent.change(dateInput, { target: { value: '2026-09-10' } });

    // Enter optional reason
    const reasonInput = screen.getByLabelText(/lý do thay đổi/i);
    fireEvent.change(reasonInput, { target: { value: '  Điều chỉnh lịch khai giảng theo quyết định sở GD  ' } });

    // Submit
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận thay đổi lịch' }));

    await waitFor(() => {
      expect(capturedPostBody).not.toBeNull();
    });

    // Check exact route and body
    expect(capturedPostUrl).toContain('/business-configuration/policy-versions/ver-to-supersede/supersede-scheduled-authority');
    expect(capturedPostBody).toMatchObject({
      payload: {
        operationalStartDate: '2026-09-10',
      },
      reason: 'Điều chỉnh lịch khai giảng theo quyết định sở GD',
    });
    expect(typeof capturedPostBody!.commandId).toBe('string');

    // Body must NOT include effectivity or timestamps
    expect(capturedPostBody).not.toHaveProperty('effectiveFrom');
    expect(capturedPostBody).not.toHaveProperty('effectiveUntil');
    expect(capturedPostBody).not.toHaveProperty('businessDate');
    expect(capturedPostBody).not.toHaveProperty('sourceVersionId');

    // Success feedback rendered
    expect(await screen.findByText(/Đã thay đổi lịch bắt đầu đã lên lịch thành công/)).toBeInTheDocument();
  });

  it('F: Retained evidence and lineage are correctly rendered for SUPERSEDED_BEFORE_EFFECTIVE', async () => {
    const streamWithSuperseded: BusinessPolicyStreamRecord = {
      id: 'stream-retained-evidence',
      familyKey: 'OPERATIONAL_START',
      resourceKind: 'ACADEMIC_YEAR',
      academicYearId: 'ay-2026-2027',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-08-25T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-superseded-source',
          streamId: 'stream-retained-evidence',
          versionNumber: 1,
          status: 'SUPERSEDED_BEFORE_EFFECTIVE',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          allowedActions: [],
          validatorVersion: 'v1',
          payload: { operationalStartDate: '2026-09-05' },
          supersededBeforeEffectiveByUserId: 'user-operator-99',
          supersededBeforeEffectiveAt: '2026-08-25T10:00:00.000Z',
          supersededBeforeEffectiveReason: 'Đổi ngày bắt đầu học kỳ',
        }),
        makeMockVersion({
          id: 'ver-superseded-successor',
          streamId: 'stream-retained-evidence',
          versionNumber: 2,
          status: 'PUBLISHED',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          allowedActions: ['SUPERSEDE_SCHEDULED_AUTHORITY'],
          validatorVersion: 'v1',
          payload: { operationalStartDate: '2026-09-10' },
          supersedesScheduledVersionId: 'ver-superseded-source',
        }),
      ],
    };

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([OPERATIONAL_START_FAMILY]);
      if (url.includes('/business-configuration/policies/stream-retained-evidence')) return jsonResponse(streamWithSuperseded);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [streamWithSuperseded], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[OPERATIONAL_START_UI_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Status label: "Đã được thay thế trước khi có hiệu lực" (not "Đã đảo ngược")
    expect(await screen.findByText('Đã được thay thế trước khi có hiệu lực')).toBeInTheDocument();
    expect(screen.queryByText('Đã đảo ngược (sửa sai)')).not.toBeInTheDocument();

    // Retained audit evidence
    expect(await screen.findByText('user-operator-99')).toBeInTheDocument();
    expect(screen.getByText('Lý do thay thế trước hiệu lực: Đổi ngày bắt đầu học kỳ')).toBeInTheDocument();

    // Lineage: Successor mentions its predecessor
    expect(screen.getByText('Kế nhiệm thẩm quyền đã lên lịch từ phiên bản ID:')).toBeInTheDocument();

    // Terminal version with allowedActions=[] exposes no buttons
    expect(screen.getByText('Bản ghi chỉ đọc (Đã được thay thế trước khi có hiệu lực)')).toBeInTheDocument();
  });

  it('G: OPERATIONAL_START correction preserves effectivity as read-only and omits effective dates from request', async () => {
    const streamActive: BusinessPolicyStreamRecord = {
      id: 'stream-op-correct',
      familyKey: 'OPERATIONAL_START',
      resourceKind: 'ACADEMIC_YEAR',
      academicYearId: 'ay-2026-2027',
      createdAt: '2026-08-01T00:00:00.000Z',
      updatedAt: '2026-09-02T00:00:00.000Z',
      versions: [
        makeMockVersion({
          id: 'ver-active-to-correct',
          streamId: 'stream-op-correct',
          versionNumber: 1,
          status: 'PUBLISHED',
          effectiveFrom: '2026-09-01T00:00:00.000Z',
          effectiveUntil: null,
          allowedActions: ['CORRECT'],
          actionEvaluationCivilDate: '2026-09-05',
          validatorVersion: 'v1',
          payload: { operationalStartDate: '2026-09-05' },
        }),
      ],
    };

    let capturedCorrectBody: Record<string, unknown> | null = null;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/business-configuration/families')) return jsonResponse([OPERATIONAL_START_FAMILY]);
      if (url.includes('/correct') && init?.method === 'POST') {
        capturedCorrectBody = JSON.parse(String(init.body));
        return jsonResponse({
          streamId: 'stream-op-correct',
          correctedVersionId: 'ver-active-to-correct',
          newVersionId: 'ver-corrected-successor',
          versionNumber: 2,
        });
      }
      if (url.includes('/business-configuration/policies/stream-op-correct')) return jsonResponse(streamActive);
      if (url.includes('/business-configuration/policies')) return jsonResponse({ items: [streamActive], page: 1, pageSize: 20, total: 1 });
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    renderWithQuery(<BusinessConfigurationPage adapters={[OPERATIONAL_START_UI_ADAPTER]} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem lịch sử' }));

    // Click "Sửa sai lịch sử"
    fireEvent.click(await screen.findByRole('button', { name: 'Sửa sai lịch sử' }));

    expect(await screen.findByRole('heading', { name: 'Sửa sai lịch sử chính sách nghiệp vụ' })).toBeInTheDocument();

    // Effectivity is shown as read-only notice, NOT editable inputs
    expect(screen.getByText(/Thời gian hiệu lực \(cố định, không thể sửa sai\):/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/ngày bắt đầu hiệu lực hiệu chỉnh/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/ngày kết thúc hiệu lực hiệu chỉnh/i)).not.toBeInTheDocument();

    // Typed payload is editable
    const dateInput = screen.getByLabelText('Ngày bắt đầu vận hành');
    fireEvent.change(dateInput, { target: { value: '2026-09-06' } });

    // Reason is mandatory
    const reasonInput = screen.getByLabelText(/lý do sửa sai/i);
    fireEvent.change(reasonInput, { target: { value: 'Đính chính ngày vận hành theo văn bản số 123' } });

    // Submit correction
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận sửa sai' }));

    await waitFor(() => {
      expect(capturedCorrectBody).not.toBeNull();
    });

    expect(capturedCorrectBody).toMatchObject({
      payload: {
        operationalStartDate: '2026-09-06',
      },
      reason: 'Đính chính ngày vận hành theo văn bản số 123',
    });

    // Crucial: effectiveFrom and effectiveUntil must NOT be in body for OPERATIONAL_START correction
    expect(capturedCorrectBody).not.toHaveProperty('effectiveFrom');
    expect(capturedCorrectBody).not.toHaveProperty('effectiveUntil');
  });

  it('H: translates OPERATIONAL_START error codes to accurate factual Vietnamese copy without misrepresenting authority boundaries', () => {
    // 1. Initial publication invalid: effectiveFrom > operationalStartDate
    expect(translatePolicyError('OPERATIONAL_START_INITIAL_PUBLICATION_INVALID')).toBe(
      'Ngày bắt đầu hiệu lực của chính sách khởi tạo không được sau ngày bắt đầu vận hành.',
    );

    // 2. Replace after boundary: businessDate >= currentOperationalStartDate
    expect(translatePolicyError('OPERATIONAL_START_REPLACE_AFTER_BOUNDARY_FORBIDDEN')).toBe(
      'Không thể thay thế khi ngày nghiệp vụ đã đạt hoặc vượt ngày bắt đầu vận hành hiện tại.',
    );

    // 3. Direct publish after authority: forbids direct publish when stream had published/reversed/superseded authority
    const directPublishMsg = translatePolicyError('OPERATIONAL_START_DIRECT_PUBLISH_AFTER_AUTHORITY_FORBIDDEN');
    expect(directPublishMsg).toBe(
      'Không thể công bố trực tiếp bản nháp mới vì luồng chính sách này đã từng có thẩm quyền được công bố; hãy dùng thao tác vòng đời phù hợp.',
    );
    // Must NOT state that it is only forbidden after entering operational period
    expect(directPublishMsg).not.toContain('sau khi đã bước vào thời kỳ vận hành');

    // 4. Scheduled successor date invalid: > businessDate and >= source.effectiveFrom
    expect(translatePolicyError('OPERATIONAL_START_SCHEDULED_SUCCESSOR_DATE_INVALID')).toBe(
      'Ngày bắt đầu vận hành mới phải sau ngày nghiệp vụ hiện tại và không được trước ngày hiệu lực đã lên lịch.',
    );
  });
});
