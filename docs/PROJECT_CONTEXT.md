# Bối cảnh Dự án — Hệ thống Báo giảng Đam San

> **Hồ sơ bối cảnh/lịch sử, không phải chỉ dẫn mặc định (16/12/2026).** Agent phải đọc [AGENTS.md](../AGENTS.md), [PRODUCT.md](../PRODUCT.md), [ARCHITECTURE.md](../ARCHITECTURE.md) và [trạng thái hiện hành](governance/CURRENT-PROJECT-STATUS.md). Những vai trò agent, baseline, thủ tục và trạng thái cũ bên dưới chỉ được tra cứu theo phạm vi; không ghi đè nguồn hiện hành.

## Current-state authority

Tài liệu này chỉ giữ **bối cảnh bền vững**. Trạng thái task/PR/CI hiện hành không còn được duy trì thủ công theo từng phase tại đây vì cách đó đã gây stale chronology.

Nguồn current-state bắt buộc:

1. `docs/governance/CURRENT-PROJECT-STATUS.md`
2. `docs/governance/PRE-PILOT-TASK-REGISTER.md`
3. `docs/governance/PRE-PILOT-TRACEABILITY-MATRIX.md`
4. `docs/governance/PRE-PILOT-PRODUCT-BASELINE.md`

Nếu có mâu thuẫn về **trạng thái hiện tại**, các file governance trên thắng tài liệu này. Historical per-slice status vẫn tồn tại trong Git history, ADRs, phase reports và PRs.

## Thông tin dự án

| Mục | Nội dung |
|---|---|
| Tên | Hệ thống Báo giảng và Thống kê Tiết dạy Tự động |
| Đơn vị | Trường PTDTNT THPT Đam San |
| Repository | `hvtnguyenson-code/baogiang-damsan` |
| Local canonical | `D:\baogiang-damsan` |
| Stable branch | `main` |
| Production domain | `baogiang.dtnt-damsan.edu.vn` |
| API loopback | `127.0.0.1:3100` |
| Database | PostgreSQL 17 |
| Production OS | Windows Server 2022 |
| Business timezone | `Asia/Ho_Chi_Minh` |

## Phương án chính thức

Phương án chính thức là Phương án B:

- Windows VPS + PostgreSQL + Nginx;
- domain chính thức `baogiang.dtnt-damsan.edu.vn`;
- source lên VPS phải đi từ exact GitHub commit đã review và green main CI; canonical code-only CD hiện đã hoạt động;
- database/business product vẫn ở trạng thái pre-operational cho tới quyết định pilot/go-live;
- local không dùng database VPS làm automated test database;
- migration và thay đổi hạ tầng production vẫn cần task/phê duyệt riêng; không sửa source trực tiếp trên VPS.

Hạ tầng và topology production:

- Windows Server 2022 là OS authority chính thức cho môi trường production.
- Ngày 2026-10-01, Product Owner đã explicit chọn `SHARED_VPS` tại decision gate `P6-005`: Báo giảng sẽ dùng chung Windows Server 2022 VPS hiện hữu với DamSanV5 / Quản lí nội trú, nhưng phải duy trì triệt để cách ly láng giềng.
- Quyết định dựa trên read-only capacity audit của host hiện hữu (6 logical CPU, 16 GB RAM, 31.07 GB free trên ổ C tại thời điểm audit), cùng retained Nginx/PostgreSQL evidence của peak window 2026-09-30 19:00–20:00. Historical PerfMon CPU/RAM của peak window không tồn tại, nên không có claim lịch sử vượt quá evidence.
- `SHARED_VPS` không đồng nghĩa shared application authority: Báo giảng phải có root, runtime port, Scheduled Task, environment/secrets boundary, logs/backups, PostgreSQL database/role và TLS lifecycle riêng.
- DamSanV5 / Quản lí nội trú application roots, processes, Scheduled Tasks/services, database resources, Nginx/TLS/monitoring state là protected neighbours và không được mutate implicit.
- `P6-005` và `P6-010` đã formal `CLOSED`. P6-010 repository authority được khóa bởi final head `76eb89ff987b3f61920d12b2d7a56da1136b5378`, PR #176, exact-head CI #577 SUCCESS, merge/main `edc4d2b92f629e989679063246c815c9ad5ce870`, post-merge CI #578 SUCCESS và `SYNC-P6-010`. Closure này không cấp quyền deploy/mutate production; Stage 1 passive evidence vẫn thuộc P6-020 và còn trigger-gated.
- Sau các authorization riêng ngày 2026-10-16, canonical GitHub→VPS code-only CD đã được vận hành thực tế: PR #236/#237 hợp nhất resumable/verified deploy + permission-safe enqueue; main CI #775 và deploy #9 SUCCESS cho `c61103d...`; sau P5-050 merge, main CI #778, auto-deploy #12 và Deploy VPS #10 SUCCESS cho `e393cbd...`. `C:\baogiang\current` và deploy source cùng exact SHA; port 3100/public health 200; Nội trú port 3000 vẫn healthy và không bị restart. Formal P6-020/P6-025/P6-030 task lifecycle vẫn phải reconciliation riêng, nên không suy từ runtime evidence thành teacher-pilot authority.

Authority môi trường/delivery cao nhất vẫn là:

- `docs/specifications/PA-B-VPS-PostgreSQL-v1.3-IMPLEMENTATION-ADDENDUM.md`;
- `docs/decisions/ADR-005-OFFICIAL-VPS-CI-CD.md`;
- production runbooks/authority hiện hành.

## Product operability programme — 2026-10-16

Live PHT testing xác nhận backend completion chưa đồng nghĩa usable product. P5-050 đã formal CLOSED sau PR #238 / merge `e393cbd3ba1167e19c5e4bfb67efd7f6233f4c29` / post-merge CI #778 SUCCESS. Canonical next programme là P5-051..P5-057 với traceability T50–T56.

Quy trình thực thi đã khóa:

- Antigravity IDE là implementer mặc định;
- ChatGPT audit exact state, viết prompt, review GitHub/CI độc lập và chỉ huy correction/merge;
- Codex được dùng khi ChatGPT escalation phần khó/rủi ro cao như schema/migration, auth/capability, concurrency, security, CI/CD hoặc complex E2E;
- một task = một active branch; local checks trước push; batch correction; GitHub Actions không dùng như debugger;
- implementation agent dừng trước merge/deploy;
- P5-057 là gate product-operability bắt buộc trước P6-050 teacher pilot.

P5-051 bao gồm safe user lifecycle: tài khoản test/nhầm chỉ được physical delete khi server chứng minh clean-slate; tài khoản đã có login/business/audit history phải disable và giữ lịch sử.

## CI budget / non-interruption authority (MANDATORY - 2026-11-12)

Product Owner hard-stop: **no commit push while any workflow of the same PR is queued/running**, even after a CI failure. Never use Actions as local debugger or trigger cancellation through force-push. Mandatory local preflight, all-workflows-settled gate and consolidated correction: [CI Workflow Budget and Non-Interruption Policy](governance/CI-WORKFLOW-BUDGET-AND-NONINTERRUPTION-POLICY.md). This supersedes any weaker or ambiguous practical guidance in historical reports.

## Công nghệ

| Tầng | Công nghệ |
|---|---|
| Frontend | React 18 · Vite 5 · TypeScript strict · Tailwind CSS · PWA (Workbox GenerateSW) |
| Backend | Node.js 22 · TypeScript strict · NestJS 10 |
| ORM | Prisma 5 |
| Database | PostgreSQL 17 |
| Testing | Vitest · Jest · Playwright |
| Package manager | npm workspaces |
| CI | GitHub Actions |

## Kiến trúc hiện có cần bảo toàn

Repository hiện có các boundary đã được review/version hóa và không được rebuild chỉ vì pre-pilot realignment:

- identity, session, capability/scope default-deny và audit;
- AcademicYear + retained AcademicCalendarVersion + business weeks/segments/interruption/classes;
- TeachingAssignment history theo ngày dân sự;
- HomeroomAssignment retained history, control plane và administration workspace đã hoàn tất pre-pilot re-entry;
- exact TimeSlotDefinition revisions và real-time collision;
- retained TimetableVersion/TimetableEntry + lifecycle/historical resolution;
- timetable import profile/alias/canonical preview infrastructure;
- accepted ADR-047 Đam San native timetable workbook architecture, implemented P2-040 native adapter runtime (`DamSanNativeTimetableAdapter`) và bidirectional peer reconciliation, và implemented P2-050 selective session authoring + explicit carry-forward: exact four-sheet/boundary contract, class-view/teacher-view peer reconciliation, structural `TeacherSourceRowRef`, exact derived teacher-code identity, fail-closed mismatch taxonomy, 455 normal teacher-linked curricular rows persisted as canonical `TimetableEntry`, 120 special non-peer slots recognized/validated without fake assignments, transient raw XLSX SHA-256 participating in confirm request fingerprinting without schema modifications, privacy-sanitized deterministic fixture, selective morning/afternoon mode (`BOTH` / `MORNING` / `AFTERNOON`), ADR-020 date-effective canonical baseline lookup, exact unauthored-session carry-forward preserving canonical provenance IDs, full composed canonical validation và semantic checksum;
- PPCT shared plan/version/item/revision/lineage/class association retained-history foundation đã được realign thành component-aware persistence/control plane theo ADR-048 và P2-002 (`CLOSED` bởi `SYNC-P2-002`): `CORE`/`SPECIALIZED_STUDY`, immutable stable-item component, component-aware revision/lineage provenance, independent per-component sequence space, `PpctClassCurricularProfile`, legacy CORE/CORE_ONLY migration và server-side business-week profile split prevention; `TeachingAssignment`, `TimetableEntry`, `CurricularTeachingExecution` và `MakeupTeachingSchedule` vẫn component-free;
- operational overlays;
- SpecialActivity exact-slot/frozen-class/staffing/collision runtime primitive;
- PPCT occurrence allocation đã được triển khai runtime component-aware: P2-003 đã **CLOSED** bởi `SYNC-P2-003` (định tuyến cơ hội tuần, tiến độ độc lập và chiếu báo cáo kết hợp); P2-004 admin applicability workspace đã **CLOSED** bởi `SYNC-P2-004`;
- CurricularTeachingExecution và SpecialActivityParticipationExecution;
- progress/debt/late projection;
- reporting projection, Personal Reporting Projection và Reporting Statement;
- accepted ADR-046 architecture, implemented P1-021 retained Business Configuration persistence/control plane, implemented P1-022 capability-gated administration workspace, và closed P1-031 operational-start backend authority: typed allowlisted families, versioned validator registry, retained version/effectivity history, command idempotency, same-transaction audit, typed/version-aware code-defined UI adapters with triple identity, exact `BUSINESS_CONFIGURATION_MANAGE / SCHOOL_WIDE` capability gate, strict separation from `SystemSetting`, environment/secrets and technical/deployment configuration (no raw JSON, no generic key/value editor), cùng production backend registration `OPERATIONAL_START / v1 / ACADEMIC_YEAR`, active-calendar/lifecycle validation, typed resolver, execution guards, pre-op no-auto-debt projection, retained allocator replay, single-authority reporting integration và ReportingStatement SNAPSHOT_V2 provenance. P1-031B đã `CLOSED` bởi `SYNC-P1-031B` với lifecycle riêng `SUPERSEDE_SCHEDULED_AUTHORITY` / `SUPERSEDED_BEFORE_EFFECTIVE`, repeated dedicated lineage, guarded HTTP/shared contracts, server-owned actions và DB family-scope backstop; CORRECTION không được mở rộng. P1-031A đã `CLOSED` bởi `SYNC-P1-031A` sau PR #137, merge `f19ec01d293c1c3da6ff46ebc257c9a43630112e` và post-merge CI #451 SUCCESS; P1-031C đã `CLOSED` bởi `SYNC-P1-031C` (cung cấp Business Configuration AcademicYear options read model qua `GET /api/business-configuration/academic-year-options` dưới quyền `BUSINESS_CONFIGURATION_MANAGE / SCHOOL_WIDE`); `P1-032` đã `CLOSED` bởi `SYNC-P1-032` sau PR #142, merge `adfa62e9a92dcfc83cf0ab2e805d206a86a682e6` và post-merge CI #461 SUCCESS (cung cấp Web administration UI integration cho operational-start authority dưới quyền `BUSINESS_CONFIGURATION_MANAGE / SCHOOL_WIDE`);
- Windows production deployment control plane and operator-evidence tooling.

## Pilot scope authority — 2026-10-02

Product Owner đã chọn **`FULL BUSINESS PILOT`** cho P0-003 và chốt rõ yêu cầu **đầy đủ tính năng nghiệp vụ thực tế; không được để thiếu rule đã đăng ký nếu sự thiếu hụt có thể làm vận hành hoặc số liệu chính thức sai lệch**. P0-003 đã formal `CLOSED` bởi `SYNC-P0-003`; T08 đã hoàn tất qua P3-030/P3-031. T23/T49 workload architecture và runtime đã hoàn tất: P4-060 CLOSED by `SYNC-P4-060`, ADR-057 Accepted, và P4-061 CLOSED by `SYNC-P4-061` với adjusted norm + actual-teacher workload + Snapshot V4. P5-010 đã **`CLOSED` bởi `SYNC-P5-010`** sau independent review PASS, parent PR #193, exact-head CI #636 SUCCESS, merge/main `85475af124af276f49b990aac844d6ae8d26ba03` và authoritative post-merge CI #637 SUCCESS. FULL BUSINESS cross-domain freeze được chốt bằng 12-scenario PostgreSQL suite cùng retained authoritative domain evidence. P5-020 hiện đã **`CLOSED` bởi `SYNC-P5-020`** sau independent review PASS, parent PR #195, exact-head CI #644 SUCCESS, merge/main `fa54eaea5c2055517428d18559f652001999d0e4` và authoritative post-merge CI #645 SUCCESS; installable PWA baseline duy trì structural `/api` NetworkOnly/no-cache boundary và prompted update UX, zero production deploy/VPS mutation. `P5-030A` đã **`CLOSED` bởi `SYNC-P5-030A`** (ADR-058 Accepted), `P5-030` đã **`CLOSED` bởi `SYNC-P5-030`** (PR #200, merge/main `3bcd0d7fc1ffd0eedb8f2186271e2596a1581e5a`, post-merge CI #654 SUCCESS), `P5-040` đã **`CLOSED` bởi `SYNC-P5-040`** (PR #202, merge/main `1282f24a5300da88c155c7dc5523644d14bd53c8`, post-merge CI #658 SUCCESS); production vẫn PRE-OPERATIONAL.

Chi tiết KEEP/REALIGN/RESTORE nằm trong `docs/governance/PRE-PILOT-TRACEABILITY-MATRIX.md`.

## Pre-pilot realignment

Project hiện đang realign vì một số minimum-core/deferred quyết định chưa đại diện đầy đủ sản phẩm thực tế. Các miền phải re-enter trước pilot tùy exact scope gồm:

- phân định thành phần chương trình PPCT (CORE vs SPECIALIZED_STUDY), áp dụng theo lớp-môn và định tuyến cơ hội dạy học tuần: P0-900 và P2-001 đã `CLOSED`, P2-002 persistence/control plane đã `CLOSED` bởi `SYNC-P2-002`, P2-003 allocation/projection runtime đã `CLOSED` bởi `SYNC-P2-003`, P2-004 admin applicability workspace đã `CLOSED` bởi `SYNC-P2-004`;
- GDĐP annual/grade programme planning;
- HĐTN CLASS/GRADE/SCHOOL programme planning;
- exact per-slot special-program staffing;
- coordinator authority;
- delayed go-live + historical pre-operational execution (`P3-010` CLOSED by `SYNC-P3-010`; `P3-020` CLOSED by `SYNC-P3-020`: CSV/TSV business input, server-issued preview identity, canonical `CurricularTeachingExecution`, SCHOOL_WIDE authority, retained batch/row provenance, safe owned-vs-reused overlay handling, historical substitution/make-up reconstruction, no-auto-debt, reverse+replace correction and reconciliation UI);
- PPCT authoritative workbook import;
- public make-up scheduling for incomplete obligations (T08 re-entry fired and fulfilled; P3-030 is CLOSED by `SYNC-P3-030`; ADR-056 is Accepted; P3-031 public runtime is CLOSED by `SYNC-P3-031` after PR #187 and post-merge CI #623 SUCCESS);
- SpecialActivity workload/reporting;
- WorkloadAdjustmentRule + official actual-teacher workload (T23/T49 architecture CLOSED by `SYNC-P4-060`; ADR-057 Accepted; runtime CLOSED by `SYNC-P4-061`);
- PWA/Telegram pilot integration (P5-020 `CLOSED`, P5-030A Telegram architecture `CLOSED` by `SYNC-P5-030A`, P5-030 `CLOSED` by `SYNC-P5-030`, P5-040 pre-deploy audit `CLOSED` by `SYNC-P5-040`);
- first-cert HTTP-01/TLS authority and actual VPS evidence.

Không suy ra rằng một area đã hoàn chỉnh chỉ vì minimum-core implementation hiện có PASS CI. Với Đam San native timetable, ADR-047 architecture, P2-040 native adapter runtime, và P2-050 selective session authoring + explicit carry-forward đã hoàn tất và đóng bằng `SYNC-P2-050`; với thành phần chương trình PPCT, P0-900 đã đóng bằng `SYNC-P0-900`, P2-001/ADR-048 đã đóng bằng `SYNC-P2-001`, persistence/control-plane P2-002 đã đóng bằng `SYNC-P2-002`, weekly allocator/projection runtime P2-003 đã đóng bằng `SYNC-P2-003`, và downstream UI P2-004 đã `CLOSED` bởi `SYNC-P2-004`; với chính sách bắt đầu vận hành, kiến trúc P1-030 đã `CLOSED` bởi `SYNC-P1-030`, backend/runtime P1-031 đã `CLOSED` bởi `SYNC-P1-031`, scheduled-authority architecture P1-031B đã `CLOSED` bởi `SYNC-P1-031B` (ADR-049 Accepted), và authority continuity correction P1-031A đã `CLOSED` bởi `SYNC-P1-031A`; P1-031C đã `CLOSED` bởi `SYNC-P1-031C` và P1-032 đã `CLOSED` bởi `SYNC-P1-032`; môi trường production vẫn strictly `PRE-OPERATIONAL` và chưa có policy value production nào được cấu hình/deploy.

## Layering rule

```text
Planning facts
  Calendar • PPCT • Base timetable • Programme plans
        ↓
Operational facts
  Exceptions • Dispositions • Make-up • SpecialActivity runtime
        ↓
Execution evidence
  CurricularTeachingExecution • ActivityParticipationExecution
        ↓
Derived state
  Progress • Debt • Late • Workload
        ↓
Official record
  Reporting Statement snapshot/lifecycle
```

Downstream layer có thể tham chiếu retained upstream identities/evidence nhưng không được rewrite lịch sử upstream để làm reporting tiện hơn.

## Source/authority discipline

Mọi major task phải đọc:

- `AGENTS.md`;
- current governance authority;
- v1.3 addendum;
- applicable accepted ADRs;
- v1.2/source audit liên quan;
- exact current implementation evidence.

Khi traceability đánh dấu `RESTORE`, `REALIGN` hoặc `NEW_PRODUCT_AUTHORITY`, agent không được dùng minimum-core ADR cũ để tự suy ra broader product semantics.

## Task governance

Major task bắt buộc:

- có Task ID trong `PRE-PILOT-TASK-REGISTER.md` trước khi code;
- dependency phải `CLOSED`;
- branch riêng từ exact reviewed main SHA;
- update task/status/traceability docs trước review;
- merge không đồng nghĩa `CLOSED`;
- sau merge phải ghi exact main SHA + authoritative post-merge CI và sync tài liệu;
- task phụ thuộc tiếp theo bị block khi predecessor còn `MERGED_AWAITING_DOC_SYNC`;
- không để `deferred/later/not assessed` orphan ngoài register.

Quy tắc đầy đủ: `docs/governance/MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md`.

## UI/UX

Trước UI task phải đọc `.codex/skills/damsan-ui/SKILL.md` và `DESIGN.md` đầy đủ. UI không được invent business semantics hay authorization. Backend/current product authority phải đóng trước khi UI chốt workflow tương ứng. `P1-031C` đã `CLOSED` bởi `SYNC-P1-031C` và `P1-032` đã `CLOSED` bởi `SYNC-P1-032` (tuân thủ UI skill/design authority và không suy diễn semantics ngoài ADR-049/P1-031/P1-031B/P1-031A/P1-031C).

## AI

AI mặc định tắt theo ADR-002/004. AI ports/policy foundation không phải bằng chứng active AI business integration. Bất kỳ activation nào cần task Product Owner riêng sau pilot-stability/security/cost review.

## Protected systems

Không được tác động nếu task không explicit authorize:

- `D:\Quan_li_noi_tru`;
- `D:\Edu_DamSan`;
- DamSanV5 / Quản lí nội trú application/process/database/Scheduled Task/config;
- Nội trú Nginx/TLS/monitoring state;
- production resources ngoài exact task scope.

## Production safety

- Green CI không chứng minh VPS readiness.
- Không dùng destructive test trên production database.
- Không `prisma migrate reset` production.
- Không reboot VPS/restart PostgreSQL/kill all node processes.
- Báo giảng phải có isolated root/port/task/database/role/domain/TLS/bot/log/backup lifecycle theo accepted production design.
