# Current Project Status

## Authority

This is the canonical mutable **current product/task status** document for Báo giảng.

Per `MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md`, this file is intentionally concise. Detailed historical closure evidence belongs in `PRE-PILOT-TASK-REGISTER.md`, requirement/ADR closure records, traceability, PR/CI history and Git history.

Exact current `main`, branch HEAD and divergence must always be read directly from Git/GitHub. SHAs here are evidence for already-established task states, never a self-referential claim that this document contains its own current commit.

**Status snapshot date:** 2026-11-22

### P5-057 / T56 — production read-only evidence (22/11/2026)

Observed production BaoGiang only: current code release 54c1916b81c7271614eeadcbc8ef6fb5de1789cd, API port 3100, B1_* explicit production env keys 0 (file-only). READ ONLY, REPEATABLE READ PostgreSQL at 127.0.0.1:5434/baogiang: 9 active SCHOOL_WIDE grants, 9 unlinked legacy grants, 1 technical-user candidate (not proven), 0 technical seat/appointment, 0 B1 commands/sources/coordinates/projections. Rights SHA256 570e04d9ed2060f53d7d4150f0ede32cd35391e759748bef1e27222569f74dc0; linkage SHA256 8428736dca9117c1bfa21d9e4868e46ddeb679748298ed06fc39610cd7b244ad. Latest scheduled backup archive 22 Nov 02:30 local, 540380 bytes, SHA256 dbb7e4ac5db38958813d34f270351d4648984707588a6f7ef60d8933f625674b; pg_restore --list PASS (928 TOC lines), but clone restoration NOT tested. Canonical deployed-to-d0f22fa migration classifier: code-only, zero migration deltas; .github/workflows/ci.yml has additive test steps and still needs review. Production source authority/unlinked legacy provenance, real issuer/trust, G3/G4 direct source approvals, production clone restore, full real-persona UAT, independent full PR review and cutover GO remain OPEN. P5-057 IN_PROGRESS, P6-050 BLOCKED. No production data mutation, merge or deploy. Full evidence: docs/phase-reports/P5-057-WS1-B1-PRODUCTION-READONLY-EVIDENCE-20261122.md.

### P5-057 / T56 — Predeploy GO/NO-GO, 22/11/2026

Code baseline PR #290 59c0aba (CI #45014806965 and PG16 #45014807004 SUCCESS); #289 and #290 Draft / unmerged. Formal technical/organizational release gate now at docs/phase-reports/P5-057-WS1-B1-PREDEPLOY-GO-NOGO-20261122.md. Current decision = NO-GO to bootstrap and B1 activation: independent external issuer and Ed25519 pin, separate G3/G4 technical source issuance policy, audited nine legacy grants, recent production read-only inventory, tested production clone/rollback, full seven-persona business UAT and independent full PR security review are not established. A new real-PG bootstrap fixture asserts the preexisting GiST no-overlap constraint prevents duplicate active rights before any signed bootstrap transaction (1/1 local PG17 PASS, 0 scratch schemas). No production runtime code changes; G1/G3/G4 remain accepted and AI OFF. P5-057 IN_PROGRESS, P6-050 BLOCKED; do not merge/deploy.

### G4 independent technical source regression — 22/11/2026

PR #290 remains Draft on exact baseline 65b679c (CI 45002191648 + PG16 45002191640 SUCCESS). Isolated PostgreSQL 17 real-HTTP fixture now verifies PHT APPOINT/DISMISS with both PHT and independently supported technical G4 sources: one effective grant, two projection supports while appointed, then only independent support after PHT dismissal; original PERSONAL baseline preserved and B1 authorization epoch advanced. Test 1/1 PASS; test TypeScript and scoped lint PASS; 0 residual b1http schemas. A narrow read-only Codex review of the writer completed with "No confirmed bug"; it is not full independent PR approval. Full technical source issuance/revocation authority, initial Admin signer, nine-grant legacy provenance, complete real-persona UAT and production backup/cutover still blocked. P5-057 IN_PROGRESS; P6-050 BLOCKED. No production change, merge or deploy. Evidence: docs/phase-reports/P5-057-WS1-B1-G4-INDEPENDENT-SOURCE-REVIEW-20261122.md.


## P5-057 / T56 — quyết định PO 12/12/2026: cải tổ theo nghiệp vụ nội bộ

**IN_PROGRESS.** PO yêu cầu ưu tiên cao nhất là đủ dùng, dễ dùng và ổn định trong nội bộ nhà trường; không thiết kế cấp doanh nghiệp, không thêm ràng buộc cứng nhắc thiếu nhu cầu. Baseline `main@9f678ff238d031a50e191f44b30e21fa9f3f976e` (PR #292 đã merge; CI #991, tương thích #160 xanh; production SHA và health đã kiểm tra, tài khoản PHT ACTIVE và đã đăng nhập). Chưa nghiệm thu sử dụng; không đóng T56 hoặc mở P6-050. Yêu cầu đầy đủ về vai trò, cấu trúc giao diện, ngữ cảnh năm học, toàn bộ nghiệp vụ PHT, giữ lõi và dữ liệu, kiểm thử end-to-end: [P5-057 — Cải tổ nghiệp vụ nội bộ 12/12/2026](../requirements/P5-057-INTERNAL-SCHOOL-OPERABILITY-20261212.md). Tiếp tục chính task P5-057 trên nhánh `feat/p5-057-internal-school-operability-20261212`; ChatGPT trực tiếp code/test, Codex review độc lập read-only xhigh. Không đổi schema/CI/CD, không mở B1 cutover hoặc quyền kỹ thuật, không merge/deploy khi chưa có thẩm quyền riêng. Tài liệu 12/12 thay thế cách tổ chức luồng vận hành thường ngày cũ khi mâu thuẫn, giữ các bảo vệ dữ liệu/quyền cần thiết. Chưa có thay đổi runtime.


## P5-057 / T56 - Live browser and legacy review checkpoint (22/11/2026)

Baseline 09f751e0ec3eeb24507e6f0ae5a7c900104a88f1; UI static gate corrected and PASS; PG16 44994596898 SUCCESS. New browser fixture reuses the existing isolated HTTP lifecycle suite, actual NestJS and built Web, loopback only. Admin recorded Principal and PHT via UI, all seven synthetic personas used real login and routes, including PHT first password change and 8 work links; mock browser regression 8/8 PASS (19 images), live browser drill PASS (18 images; 18 non-Admin route visits plus Admin appointment actions). Temporary B1 schemas absent; test servers stopped. Read-only legacy review groups recognized capability keys/scopes and marks source decisions NOT_ESTABLISHED; 10/10 unit tests and PG17 scratch rehearsal PASS. See docs/phase-reports/P5-057-WS1-B1-LEADERSHIP-UI-RESTORE-20261122.md. This closes a bounded browser navigation/appointment rehearsal, not full seven-persona business acceptance, physical-device UAT, independent review, actual reconciliation or production cutover. P5-057 IN_PROGRESS; P6-050 BLOCKED. No production changes.



## P5-057 / T56 - B1 leadership UI and isolated recovery (22/11/2026)

PR #290 Draft; baseline d82e22e7ed8a20b929e3fd098be0fa5c0a41036a, CI 44983027935 and PG16 44983027937 SUCCESS. Admin leadership UI connected to guarded B1 commands; legacy preview reflects the existing cutover gate. Local API/Web TypeScript and scoped ESLint PASS, Web 34/34 and API 16/16 PASS. Native isolated PostgreSQL backup/restore verified all 9 legacy rows, original epoch/audit and no new B1 entities; temporary schemas removed. Playwright local run stalled; real seven-persona UAT not accepted. Production backup, independent issuer/trust, source reconciliation and cutover still gated. P5-057 IN_PROGRESS; P6-050 BLOCKED. No production activation, merge or deploy.

Evidence: docs/phase-reports/P5-057-WS1-B1-LEADERSHIP-UI-RESTORE-20261122.md.



## P5-057 / WS1-B1 — G1/G3/G4 accepted by PO; technical cutover gated (22/11/2026)

PO: “Chốt G1, G3, G4”. Technical Admin records Principal appointment/dismissal/handover following the competent external authority; Principal and technical Admin have independently authorized AUDIT_VIEW sources; academic PHT manages the additional-duty catalog and technical Admin retains independent operational assistance. No self-grant, no inference of legacy provenance, five Phase-11 AI capabilities remain OFF. Decision: `docs/requirements/P5-057-WS1-PO-THREE-GATES-DECISION-PACKET-20261121.md`; evidence PR #290 comment 7073734866. Exact HEAD `c53f98941d1a4d75063ba8d2d08bc376c69b87f3`: CI 44978705253 and PG16 44978705271 SUCCESS. Both PR #289/#290 remain Draft. P5-057/T56 IN_PROGRESS, P6-050 blocked. Shared B1 policy WS1-B1-G1-G3-G4-20261122 implemented and local TypeScript/lint, 43 unit tests and four targeted PG17 integration suites PASS; exact-head CI still required; independent issuer/trusted bootstrap evidence, technical-source issue/revoke authority, legacy reconciliation, seven-persona UAT and backup/restore rehearsal remain open. This PO approval does not authorize flags, production mutation, merge or deploy.

## WS1 / G-D2-2 — Dự thảo ma trận 9 capability nhạy cảm (12/11/2026)

Đã đối chiếu 9 key ở catalog, runtime consumer và 7 responsibility template trên `main@6a42ee4`; kiểm thử drift 13/13 PASS, TypeScript scoped PASS. **Đã phát hiện khoảng trống CRITICAL**: generic create/revoke vẫn chưa gắn issuer/seat/source policy cho 9 key; `actor !== target` không đủ để chặn cấp vượt thẩm quyền. Dự thảo `docs/requirements/P5-057-WS1-SENSITIVE-NINE-CAPABILITY-MATRIX-20261112.md` và evidence `docs/phase-reports/P5-057-WS1-SENSITIVE-NINE-INVENTORY-20261112.md` là **REVIEW_REQUIRED, không phải policy đã được PO duyệt**. Không mở writer/đụng DB hoặc CI/CD; P5-057/T56 IN_PROGRESS, P6-050 BLOCKED.

## P5-057 / WS1-B1 ? ngu?n quy?n B1 / source-origin advisory checkpoint 12/11/2026

Tr?n nh?nh ri?ng sau PR #280, ki?m tra li?n k?t `GrantSource ? AccessCommand / RoleAppointment / AuthoritySeat`, d? li?u kh?p actor?target?coordinate, predecessor kh?ng t?o v?ng v? t? ch?i ngu?n legacy/unknown. ??y l? hardening **READ ONLY, ADVISORY_ONLY**: kh?ng n?ng `SUPPORT_CANDIDATE` th?nh th?m quy?n, v?n `provenanceVerified=false`, `canConfirm=false`. Jest scoped 16/16, TypeScript scoped v? PostgreSQL 17.10 c? l?p ??t; ESLint chu?n c?n ch? CI do laptop thi?u b? nh?. **Ch?a merge ho?c deploy** ? checkpoint t?i li?u n?y; WS1/T56 v?n IN_PROGRESS, P6-050 BLOCKED. H? s?: `docs/phase-reports/P5-057-WS1-B1-SOURCE-ORIGIN-CHECK-20261112.md`.

## P5-057 / WS1-B — B1 advisory-preflight checkpoint 09/11/2026

PR #278, main merge 9e00377aed8a364da12e68e31d487c457a7c8757, deployed the B1 source inspector and bounded PostgreSQL READ ONLY snapshots. This scoped next B1 slice attaches only aggregate ADVISORY_ONLY evidence to existing appointment preflight, after actor authorization, without changing READ_ONLY, canConfirm=false or writer-blocked semantics. No grant/revoke, appointment command, UI, or production DB mutation. Handoff: docs/phase-reports/P5-057-WS1-B1-ADVISORY-PREFLIGHT-20261109.md.

P5-057 / T56 remains IN_PROGRESS; this is a partial technical checkpoint. Sensitive capability policy, source-aware writer, multi-source time union, transaction CAS, legacy reconciliation, and real Admin/PHT/persona UAT remain OPEN. P6-050 is not unblocked.
## WS1 / B1 multi-source PostgreSQL rehearsal (08/11/2026)

Isolated database integration fixtures prove a role and independent source can support one grant, retaining rights when only the role ends and closing rights when its sole source ends. All fixtures roll back. No runtime writer, API, migration or production mutation. Evidence: docs/phase-reports/P5-057-WS1-B1-TWO-SOURCE-TRANSACTION-FIXTURES-20261108.md. Authorization, idempotency, concurrency and legacy cutover remain OPEN.

## WS1 / B1 inventory + B2 pure coverage planner (08/11/2026)

Read-only aggregate inventory on production confirms **1 ACTIVE account, 9 active legacy grants with coordinateId=NULL, 0 rows in all 10 B1 provenance/authorization tables**; see `docs/phase-reports/P5-057-WS1-B1-READONLY-INVENTORY-20261108.md`. No production data mutation. New pure coverage planner plus unit fixtures computes before/after/coverage loss/retention for verified multiple sources and half-open time windows, failing closed on unknown legacy or invalid evidence. **Not integrated into writer or evaluator; no appointment command; canConfirm remains false.**

## WS1/D2-D3 — Read-only appointment preflight (08/11/2026)

The next bounded backend slice adds `POST /api/role-appointments/preflight` for PHT/TTCM evidence review. It reuses the established responsibility-template preview and capability evaluator. An Admin with both `USER_MANAGE` and `CAPABILITY_GRANT` may preview PHT; a PHT with `APPROVAL_VICE_PRINCIPAL` may preview TTCM. This is **capability precheck only, not verified authority-seat provenance**; the result is always `mode=READ_ONLY`, `canConfirm=false`, and `confirmationBlocker=B1_SOURCE_WRITER_NOT_ACTIVE`.

The response reports active legacy `coordinateId=null` grants separately from B1-linked grants that still lack complete source/support verification, plus active appointment count. It never infers revocation from template differences; no `CapabilityGrant`, `RoleAppointment`, `GrantSource`, or authorization state is written. This does **not** resolve the generic writer bypass. A future specialized and independently reviewed B1 source-aware writer must prove actor seat, source union coverage, idempotency, concurrent transfers, rollback and legacy reconciliation before any confirm endpoint exists.

## P5-057 / WS1 — D2–D3 minimal accountability and defensive writer boundary

**PO clarification dated 08/11/2026:** Báo giảng is not an electronic personnel-decision archive. Normal appointments and dismissals require no administrative document number, signature, scanned decision, or mandatory justification; the authenticated confirming actor, target, duty, scope, server confirmation time and grant-source/audit information are recorded automatically. See `docs/requirements/P5-057-WS1-PO-ACCOUNTABILITY-SIMPLIFICATION-20261108.md`. D4 emergency intervention remains subject to reason and bounded duration.

**First defensive implementation slice (this branch):** the generic grant writer rejects actor=target on creation and revocation; responsibility-template application rejects actor=target before opening a transaction. These are bounded safeguards only: generic actor-to-other academic grant restrictions, Admin/PHT appointment/transfer commands, provenance B1 writer, legacy reconciliation and real-persona acceptance remain **OPEN**. No new authority, automatic revocation or claim of P5-057 completion. No schema migration.

## P5-057 / WS1 — IN_PROGRESS: D1–D6 policy principles ACCEPTED; implementation gates OPEN

PO đã chốt D1 Phương án B ngày 05/11 và **D2–D6 ngày 07/11/2026**. D2: Admin gán mẫu ban đầu theo quyết định nhân sự, PHT quản lý thay đổi chuyên môn; D3: chuyển giao có hiệu lực ngay khi người có thẩm quyền xác nhận; D4: Hiệu trưởng tự kích hoạt can thiệp khẩn cấp có lý do, thời hạn và thông báo PHT; D5: TTCM thẩm định bảng kê BGH, cấm tự duyệt/tự cấp; D6: **tự cập nhật phân công từ nguồn TKB đã PHT phê duyệt trước**. D6 thay cho giả định cũ “TKB chỉ là gợi ý, PHT xác nhận từng cập nhật”, nhưng yêu cầu phê duyệt gắn nguồn/snapshot/phạm vi và không tự cấp capability. Các gate về provenance/grant legacy, quyết định nhân sự, TTL khẩn cấp, tuyến TTCM và nguồn TKB vẫn cần đặc tả/kiểm thử; **không tuyên bố WS1 CLOSED, không kích hoạt quyền production**. Hồ sơ chuẩn: `docs/requirements/P5-057-WS1-D2-D6-PO-DECISIONS-20261107.md`.

PR #269 (`e729dc3e22f5b5094b13a55ca61eef7902a94d32`) chỉ thêm read-only preflight khi đổi mẫu quyền; triển khai VPS 07/11 thành công và các health check HTTP 200, không chuyển đổi grant tự động. P5-057 tiếp tục IN_PROGRESS; P6-050 vẫn BLOCKED.

**Bổ sung PO D2–D3 (07/11):** **Ai được bổ nhiệm chức trách thì được miễn nhiệm chức trách đó theo cùng thẩm quyền**: **PHT bổ nhiệm/miễn nhiệm TTCM; Admin bổ nhiệm/miễn nhiệm PHT**. Admin chỉ lập hồ sơ cho TTCM, không tự bổ nhiệm/miễn nhiệm TTCM; không tự bổ nhiệm/nâng quyền. Quy tắc đã cập nhật vào hồ sơ chính sách và thiết kế D2–D3; quy trình chuyển giao, chứng cứ và xử lý grant legacy vẫn OPEN.

**WS1 D2–D3 design study (07/11, DRAFT):** kiểm kê tĩnh G1–G6 (generic create/revoke, apply template, baseline, bootstrap, catalog), thiết kế source-aware transfer, union coverage, legacy unknown fail-closed và rollback trong `docs/requirements/P5-057-WS1-D2-D3-GRANT-SOURCE-TRANSFER-DESIGN-20261107.md`. **Chưa đo DB production, chưa có approval triển khai writer**; P5-057 vẫn IN_PROGRESS.

## P5-057 / B1 — DEPLOYED (inert provenance foundation)

PR #265 merged; schema B1 production verified ở release `9fde64eae80eae8082c1dabfd157397703760b95` ngày 06/11/2026. Cấu trúc nguồn grant còn rỗng, evaluator/quyền cũ giữ nguyên; không kích hoạt B2–B5. Evidence: `docs/phase-reports/P5-057-B1-SCHEMA-FOUNDATION.md`.

## P5-057 / WS2 — DEPLOYED TECHNICAL; REAL ADMIN UAT OPEN

PR #263 gán một giáo viên/môn cho nhiều lớp cùng lô đã merged và deploy `bd79173a1180c26cbd33555ff081c015ef515bff` ngày 06/11/2026. CI main #891, auto-deploy #37, VPS #33 SUCCESS; API/web HTTP 200 và PID Nội trú 4304 giữ nguyên. Thay đổi code-only không sửa schema/auth/pipeline. **Nghiệm thu người dùng thật, tải và thao tác Admin vẫn chưa hoàn tất**; P5-057 tổng thể IN_PROGRESS, P6-050 BLOCKED.

## P5-056 / T55 — CLOSED (technical scope; SYNC-P5-056)

PR #257 merged as `62b6ffb85602f2be5f2d54b7ed16ad6a6fb05029`; exact-head CI #857 (`41215108383`) SUCCESS 2/2 and off-host #80 (`41215108378`) SUCCESS 2/2. Follow-up deploy corrections PR #258/#259 and cleanup #260 merged; production release `0dd691cf5c1294125a2cf7fddcbaea3a190fc3f1` verified 2026-11-01 (API live/ready 200, 38/38 capabilities, production schema `verifiedSchema` and no migrations pending). Technical scope accepted by Product Owner 2026-11-01; physical Android/iOS Push and real-persona UAT remain P5-057, not certified here.

Full physical-device Web Push and real-user workflow acceptance remain in registered `P5-057` (T56); `P6-050` pilot is not authorized by this closure. The production-deployment and test evidence establishes technical correctness only. See `docs/phase-reports/P5-056-CODEX-CORRECTION-VALIDATION.md` for test provenance. The administrative closure is effective when the non-recursive `SYNC-P5-056` PR merges; no further SYNC-SYNC is needed.

## P5-056A / T55 — CLOSED by SYNC-P5-056A (architecture only)

Parent docs-only PR #255 final reviewed HEAD `dd124c2beb7f693ac8c5c6945b65951d94b87bf8` and exact-head CI #849 (`40612229821`) SUCCESS. Three MEDIUM architecture issues (unresolved retention, client-owned Push permission and shared-device subscription revocation) were corrected on the same branch before merge. ChatGPT GitHub-diff review COMMENT `5676503379` found no remaining HIGH/CRITICAL in the docs-only scope; it was written by the document author, **not a formal independent third-party APPROVE**. The Product Owner authorized merge.

Parent merged at `da6b4f42ac091d4d707ca6eb3e7fbed5f8136835`. Authoritative main CI #850 (`40615251280`) SUCCESS 2/2; auto-deploy #30 (`40616529475`) SUCCESS; isolated Báo giảng VPS deployment #27 (`40616539175`) SUCCESS, with job log `BAOGIANG_DEPLOY_VERIFIED sha=da6b4f42ac091d4d707ca6eb3e7fbed5f8136835` on 28/10/2026 08:50:49 +07. This proves GitHub release provenance, **not direct operator VPS health/PID evidence**. Parent changed exactly six Markdown files: no application code, Prisma schema, migrations, UI, auth semantics or CI/CD changes.

After this SYNC PR merges, ADR-059 is ACCEPTED for architecture, P5-056A is CLOSED and P5-056 becomes READY for implementation with MCP; T55 runtime remains RESTORE, not implemented. P5-057 device/persona UAT and P6-050 teacher pilot remain gated. Closure report: `docs/phase-reports/SYNC-P5-056A-CLOSURE.md`. No recursive SYNC.
## P5-055 — CLOSED by SYNC-P5-055 (Data Readiness & Import Center)

Parent PR #248 final HEAD `a5efc02735cdf9101ad14e007c448493bac75bc8` includes READY fail-closed correction `006d1e23a06e0a5764bc7087f6e13aa4465ce3e7`; exact-head CI #824 (`39969087899`) and P6-021 off-host #71 (`39969087920`) SUCCESS. Parent merged 23/10/2026 at `6f1e83a8f021db1ab23f9902981a6b32f36d65ab` with main CI #825 (`39971195093`), auto-deploy #23 (`39972403934`) and VPS deploy #20 (`39972416299`) SUCCESS, exact deploy SHA verified in log. A retrospective independent ChatGPT GitHub-diff technical review (24 parent PR files) found no new HIGH/CRITICAL blocker and is recorded as COMMENT `5661587622` on #248; it is **not** a formal third-party `APPROVE`. Prior task register `IN_PROGRESS` was stale after the 23/10 merge and is corrected by `SYNC-P5-055`. The correction report's original pre-merge status remains historical evidence, not the current task state.

T54 delivers one BGH/Admin readiness/import workspace for **TKB, PPCT, historical teaching, GDĐP, HĐTN-HN**, with authority-preserving navigation, version/import findings, and fail-closed status. TKB ACTIVE alone remains **NOT_ASSESSED** until the date-scoped evaluator proves readiness; a history import receipt alone does not prove fulfillment; missing policies, PPCT assignments/versions or published special-programme plans cannot be advertised READY. Local correction tests include API 1,968 PASS, Web 588 PASS and isolated PostgreSQL 11/11 PASS. No database schema/migrations, second parser, new ledger or production DB-write operation; the parent did adjust CI job timeout 20→35 minutes for Playwright install. P5-055 is **CLOSED for bounded technical scope**, not a blanket school readiness or persona UAT certificate. P5-056A/T55 is the next architecture task; P5-057 user/device UAT and P6-050 pilot remain gated. Full evidence: `docs/phase-reports/SYNC-P5-055-CLOSURE.md`.

## P5-054 — CLOSED by SYNC-P5-054 (Teaching Operations Workspace)

P5-054/T53 is **CLOSED for its bounded technical/product-workspace scope** following independent ChatGPT GitHub-diff review PASS recorded as PR #252 COMMENT review `5655583109` (not formal third-party approval). Parent PR #252 final reviewed head `200f38d9fdf753310e7fc892bc3919defc1d38d8` merged as `fe6e4b367dc6dbc9746394353b07851f3ff2dbf2`. Authoritative main CI #843 (`40354422393`), auto-deploy #27 (`40356330143`) and VPS deploy #24 (`40356346940`) all SUCCESS; VPS release verifier recorded that exact SHA. Operator's PowerShell 2026-10-26 23:27 +07:00 independently confirmed release/current, rollback/previous, release folder, `/api/health/live` HTTP 200, `/api/health/ready` HTTP 200 with database healthy (52 ms), Node listening at `127.0.0.1:3100` (six of six PASS).

Delivered calendar-exception, substitution/supervision, make-up and reversal workflows in Vietnamese, retaining PPCT/ProgressDebt/OfficialWorkload authority and SERIALIZABLE commit revalidation; invalid/unresolved evidence remains BLOCKED/NOT_ASSESSED. Final code gates: API 2,069/2,069, Web 744/744, PostgreSQL 13 suites (184 PASS/1 SKIP) and live Playwright separately 1/1 PASS; P5-010 correction 12/12 PASS. No schema/migration/auth/CI/CD change. This technical closure **does not authorize teacher pilot**: end-to-end real persona, mobile/Android, dense data and user acceptance remain P5-057/T56; P6-050 stays PLANNED. GitHub deployment does safety-guarded best-effort pruning of stale releases/archives, but actual bytes reclaimed on VPS were not independently measured. See `docs/phase-reports/SYNC-P5-054-CLOSURE.md`.

## P5-058 — CLOSED by SYNC-P5-058 (frontend Vietnamese UX technical release)

P5-058/T57 parent PR #249 completed code audit for all **35/35 page modules** and checked **25 actual navigation registry items** (the requirement's original 26 was reconciled against the live registry). Exact-head `40f41046abeaea137a84231b6d235d6e52d4bf1d` passed PR CI #836 (`40157839224`), focused P5-058 Playwright **34/34 PASS**, and independent source-diff review found no new blocking regression. Merged to `main` at `13b3b6f23a12615d2f72f3457b512fac851dc586`; authoritative post-merge main CI `40168988159` had both jobs SUCCESS. On 2026-10-25 VPS `C:\baogiang\current` pointed to that exact release, `/api/health/live` and `/api/health/ready` returned HTTP 200, PostgreSQL ready check OK (53 ms). No backend/API/DB/auth/RBAC/deployment or Nội trú code mutation in P5-058.

**Closure boundary:** P5-058 is CLOSED for frontend scope and deployed technical smoke only. Mock-browser coverage does not prove real Android device, 200% zoom, dense live tables, all authentic role accounts, or real backend command/CAS/race semantics. These outstanding user-workflow/field UAT requirements stay explicitly in `P5-057` (T56), mandatory before P6-050 teacher pilot. No blanket product/persona acceptance is claimed. Full evidence: `docs/phase-reports/SYNC-P5-058-CLOSURE.md`.

## P5-053 — CLOSED by SYNC-P5-053 (Timetable & Time-Slot Administration Workspace)

P5-053 (T52) is **CLOSED by SYNC-P5-053** after independent review of parent PR #244, Correction 001, and the final targeted fix. Reviewed PR-head `8f957217926c55362df036daf5b8cdd8437c6767` passed PR CI run `39383450017` (554 Web unit tests, 680 API integration, 19 Playwright E2E tests). Parent PR #244 merged at `481003357c6261368dcb9566b1388617563c61bb`; authoritative main CI `39398772244`, auto-deploy `39399972160` and VPS deploy `39399986101` all SUCCESS. VPS `current` pointed to the merge SHA; local/public Báo giảng readiness and protected Nội trú health returned HTTP 200. Scope delivered: capability-guarded Vietnamese time-slot and native Đam San timetable administration, server-owned class/teacher reconciliation, BOTH/MORNING/AFTERNOON selective session import, draft/version lifecycle and bounded readiness. No backend/schema/migration/CI/CD code changes. VPS housekeeping completed: three stale releases/ZIPs, unused staging, and historical quarantine cleaned, while `current`, `previous`, `failed-release`, backups, deploy logs, database and protected Nội trú remained intact. **No teacher-pilot authorization. P5-054 was subsequently completed; see the newer closure section above.**

## P5-051 — CLOSED by SYNC-P5-051

P5-051 (T50) is **CLOSED by SYNC-P5-051**. Parent PR #240 merged to `main` at `cd0e67d342276f1e3e1baa2bb1de9078f4b2e5c7`; authoritative post-merge CI #799 (run `39143647086`) SUCCESS, auto-deploy #14 (run `39144276217`) SUCCESS, and Deploy VPS #12 (run `39144282062`) SUCCESS. Independent review of Slice A/B/C and Corrections 001/002 passed; 493 Web unit tests, 680 API integration tests and 15 smoke tests passed on the reviewed PR head. Scope: professional baseline, audited responsibility templates, safe clean-slate deletion, Users Administration UI and coordinator read-model. Zero DB migrations. VPS verified `current` pointed to the merge SHA, Báo giảng and protected Nội trú health endpoints returned HTTP 200; no teacher pilot authorization follows from this deployment. P5-052 is now READY by dependency; P5-057 and P6-050 remain blocked by their other prerequisites. See `docs/phase-reports/P5-051-PARENT-PRE-MERGE-REVIEW.md` for parent implementation evidence.

## P5-052 — CLOSED by SYNC-P5-052 (Task-Oriented Workspace & Information Architecture)

P5-052 (T51) is **CLOSED by SYNC-P5-052**. Parent PR #242 merged as `0711bd8e6edaca38c7e3840ff66de20f353bdcd8` after independent review and Corrections 001/002. Authoritative post-merge main CI run `39238435454`, auto-deploy run `39239589746`, and VPS deployment run `39239601301` all SUCCESS. VPS `current` points to this exact merge SHA; Báo giảng local/public readiness and protected Nội trú returned HTTP 200. No backend, migration, or CI/CD changes; no teacher pilot authorization. P5-053 subsequently merged and closed (see newer section above).
- Delivered task-oriented information architecture with 5 coherent work families (`my-work`, `academic-data`, `teaching-operations`, `reporting-approval`, `administration`) mapping 22/22 canonical routes with exact capabilities predicates.
- Replaced flat navigation links with responsive desktop dropdowns and accessible mobile drawer with keyboard support (Escape dismiss, auto-close on navigate, WCAG AA contrast and touch target).
- Transformed HomePage into an actionable workspace with real bounded pending approval queue for PHT/BGH and teaching queue for teachers; honest zero and error handling without fake numbers.
- Respectful, helpful Access Denied UX without leaking technical keys.
- Verification: final reviewed PR-head CI `39231694123` passed 511 Web unit tests, 680 API integration tests, and 19 Playwright E2E tests; 16 MOCK screenshots captured across 5 viewports; post-merge CI/deploy succeeded.
- Zero backend, database, migration or CI/CD code changes in parent PR. Authorized code-only production deployment completed successfully after merge; no production database migration.


## 2026-10-16 product operability audit — product path reopened

Live administrator testing with a newly created/activated Vice Principal account exposed a product-level gap that was not represented by backend/domain closure evidence. The repository contains deep backend foundations, but several required workflows are absent from Web UI, difficult to discover, or require low-level capability knowledge that a school administrator should not need.

`P5-050` is **CLOSED by `SYNC-P5-050`**. Parent PR #238 final reviewed head `ce583b123a8aba98a6e221df89346339030f00eb` passed exact-head CI #777, merged as `e393cbd3ba1167e19c5e4bfb67efd7f6233f4c29`, and authoritative post-merge CI #778 succeeded. It registers T50–T56 and tasks P5-051..P5-057, including safe clean-slate user deletion, professional baseline/responsibility templates, task-oriented workspace/navigation, TKB/time-slot UI, teaching-operations UI, unified data-readiness/import center, in-app notification/Web Push, and persona-level E2E operability freeze.

Diagnostic audit estimate on the starting main: domain/backend approximately 85–90%, reachable end-to-end product workflows approximately 55–60%, overall functional product conformance approximately 61%, and new PHT self-operability approximately 35–45%. These are planning estimates only; P5-057 must replace them with binary persona/workflow evidence.

Infrastructure/CD reconciliation remains a separate P6 concern and may proceed only under its existing gates. **Teacher pilot P6-050 must not close until P5-057 is CLOSED.**

A separate governance anomaly was also observed: P4-040 cites traceability row T31 while the canonical matrix omits T31. This branch does not redefine T31; `P0-005` is registered for a docs-only historical reconciliation.


## 2026-10-16 live CD/runtime evidence — supersedes older CD NO-GO host assertions

The GitHub→VPS code-only deployment path is now operational in live evidence, while **teacher pilot remains PRE-OPERATIONAL**. The following facts supersede only older host/CD observations that said canonical pointers/identity/dispatch were absent:

- PR #236 merged as `24e6e9b6d0fd8c4756838fd48c893cbaa8adb63e`; exact-head PR CI #771 and P6-021 compatibility #44 SUCCESS; main CI #772, auto-deploy #10 and Deploy VPS #8 SUCCESS.
- PR #237 merged as `c61103d08a1324def8a9949e6a74b00e4d6cb905`; exact-head PR CI #774 and P6-021 compatibility #46 SUCCESS; main CI #775, auto-deploy #11 and Deploy VPS #9 SUCCESS.
- P5-050 docs merge `e393cbd3ba1167e19c5e4bfb67efd7f6233f4c29` passed main CI #778; auto-deploy #12 and Deploy VPS #10 SUCCESS. VPS `C:\\baogiang\\current` and deploy source both resolved to that exact SHA; deployment status returned `BAOGIANG_DEPLOY_VERIFIED`.
- Báo giảng remained healthy on port 3100 and public HTTPS; protected Nội trú remained healthy on port 3000 with PID 5888 unchanged during the verified deploy.
- Báo giảng production PostgreSQL authority is the dedicated database on port 5434; protected Nội trú database/runtime remain separate.
- Nginx serves the Báo giảng frontend from the stable `C:/baogiang/current/apps/web/dist` authority established during the reviewed cutover.

**Governance note:** P6-020/P6-025/P6-030 task-register lifecycle/evidence has not yet been formally reconciled to these later authorized production actions. Do not repeat the obsolete claim that no controlled deployment occurred, but also do not infer that those P6 parent tasks are canonically CLOSED or that teacher pilot is authorized. Their formal reconciliation remains separate governance work.

## 2026-10-14 follow-up — main updated; CD still NO-GO

The latest GitHub compare identifies `main@c2d7be8db7a5f85486f333fa187c694707dceb5a`, after merged PR #220 (dedicated PostgreSQL port 5434 in production backup/migration wrappers) and PR #221 (code-only `run_migrations=false` plus read-only Prisma drift gate). PR #221 exact-head CI #721 and P6-021 compatibility #9 were SUCCESS. This is repository-only progress, not a deployment or a post-merge main CI certification. PR #219 remains DRAFT, 5 ahead / 12 behind main at this audit. The earlier main/CI evidence below is an explicitly dated snapshot.

Read-only VPS recheck: Báo giảng API and Nội trú HTTP 200; both Scheduled Tasks running; ports 3100/5434 (Báo giảng) and 3000/5433 (Nội trú) remain separate; canonical `current`, `previous`, deployment identity, startup bundles, and task `BaoGiangBackend` are still missing. Shared Nginx config hash unchanged. **P6-025 repository corrections are in progress; host adoption, CD dispatch, migration and pilot remain NO-GO** until independent review and explicit scope-limited authorization. Full evidence: `docs/operations/P6-025-LIVE-CD-RECONCILIATION-20261014.md`.

## 2026-10-14 live-production evidence and CD reconciliation proposal

**Initial 2026-10-14 GitHub snapshot:** canonical main `b9d0d68fb4affa74545272e18525f8950c2ec4f6`; CI #713 (run 38344476487) SUCCESS. GitHub branch `main` reports `protected=false`, and the repository rulesets endpoint returns an empty list. GitHub `production` Environment/secret names and SSH authentication have **not** been verified.

**New VPS observation:** the official Báo giảng website at `https://baogiang.dtnt-damsan.edu.vn/`, its ready API and the protected Nội trú site all returned HTTP 200. Báo giảng runs as a separate `BaoGiangBackendPreDomain` Scheduled Task on `127.0.0.1:3100` with release directory named after the canonical main commit and dedicated PostgreSQL 5434; its Nginx vhost and valid HTTPS certificate are already live. This is an out-of-band activation, **not** evidence that GitHub CD was executed.

**CD readiness is still NO-GO:** `current`, `previous`, deployment marker, startup bundles and expected `BaoGiangBackend` task are absent. Current `nginx.conf` carries inline shared-host vhosts; the repository's managed-include assumptions need explicit reconciliation. The manual live deployment must not be treated as formally completing P6-020 PASS 1/PASS 2, P6-030, P6-050 or authorizing teacher pilot.

**Next governance task:** P6-025 Live production CD contract reconciliation is **IN_PROGRESS (repository-only; host NO-GO)**, dependent on P6-020. Read-only evidence and detailed acceptance gates are in `docs/operations/P6-025-LIVE-CD-RECONCILIATION-20261014.md`. P6-030 remains blocked until P6-020 and P6-025 are formally accepted; all production mutations need separate explicit approval. Current official sites remain in service.

This newer live-evidence section supersedes only the *point-in-time host assertions* made before 2026-10-14 below. It does not silently alter historical Git/CI closure facts or task status.


## Executive status

- Pilot authorization: **PRE-OPERATIONAL (no teacher go-live approval)**. The official site is online and canonical GitHub→VPS code-only CD is operational as verified on 2026-10-16; this does not establish product-operability or teacher-pilot readiness.
- Core domain/backend implementation is substantially complete, but product operability is reopened by P5-050; backend closure alone is not sufficient for teacher-pilot readiness.
- `P2-020` PPCT native importer is **`CLOSED` by `SYNC-P2-020`**; PR #173, exact-head CI #549, merge `2d6cb02d4bf9bb4529e0e8eaf83e10d6a67ef043` and post-merge CI #550 are the parent evidence.
- `P6-005` Production VPS topology decision is **`CLOSED` by `SYNC-P6-005`**.
- Canonical production topology: **`SHARED_VPS`** on the existing Windows Server 2022 host, with strict protected-neighbour isolation.
- `P6-010` Pre-deploy TLS/HTTP-01 authority is **`CLOSED` by `SYNC-P6-010`**; parent PR #176 and authoritative post-merge CI #578 are SUCCESS. Later separately authorized production adoption/deployment evidence is recorded in the 2026-10-16 section above and must not be attributed retroactively to P6-005/P6-010.

## 2026-10-12 final audit and P6-020 exact candidate decision

Last formally CLOSED major task: `P5-040` (PR #202, exact parent merge `1282f24a5300da88c155c7dc5523644d14bd53c8`, post-merge CI #658 SUCCESS, closed by `SYNC-P5-040`). `P5-030` Telegram and `P5-020` PWA also remain formally CLOSED. Historical evidence is retained in the canonical register.

Subsequent audit results: AUD-02B PR #207 merged at `8e32d392cebe378f39b232c396408026c3bf7525`; AUD-05 PR #208 merged at `6cea05ab1b952994ceed3dbb5e3b6f320593a7d6` with independently verified post-merge main CI run `38203229334` SUCCESS (both jobs); HAR-01 test-harness suspicion **REFUTED / NO ACTION** after read-only independent review; AUD-03 workload suspicion REFUTED under ADR-057. These follow-up audit labels are not substitutes for registered P0-P6 major-task closure protocol.

Final Pre-Pilot Readiness Audit (2026-10-12): **CONDITIONAL GO** for preparation and passive production preflight; **NO-GO** for actual deployment or teacher pilot until P6 gates and live acceptance evidence are complete.

Product Owner explicitly approved `main@6cea05ab1b952994ceed3dbb5e3b6f320593a7d6` as the **exact P6-020 readonly discovery candidate** on 2026-10-12. Authorized scope: PASS 1 passive neighbour discovery followed only after review by PASS 2 exact readonly preflight. This is not authorization to change VPS resources, install, deploy, migrate database, mutate/reload Nginx, issue TLS, edit Scheduled Tasks, or change the protected Nội trú application.

Preliminary Desktop Commander read-only metadata: Windows Server 2022, 6 logical CPUs, 16 GiB RAM; DamSanV5 protected Scheduled Task running on Node port 3000, Nginx port 80/443, PostgreSQL 16 loopback port 5432, PostgreSQL 17 loopback port 5433, no observed port-3100 listener. **Effective Nginx -p prefix and -c configuration NOT_VERIFIED** from running process arguments. This reconnaissance is not a formal PASS 1/PASS 2 result. Evidence record: `docs/operations/P6-020-PRELIMINARY-READONLY-EVIDENCE-2026-10-12.md`.

## Active / next critical path

### In Progress



- `P5-051` — **CLOSED by `SYNC-P5-051`**: PR #240 merged at `cd0e67d342276f1e3e1baa2bb1de9078f4b2e5c7`, main CI #799 SUCCESS, auto-deploy #14 and Deploy VPS #12 SUCCESS; parent implementation and review evidence retained.
- `P6-020` — **IN_PROGRESS: preliminary passive host reconnaissance only**; formal PASS 1/PASS 2 NOT EXECUTED. Exact deployment candidate approved for read-only scope above.

### In Review

- None for the P5-050 product-operability programme; P5-053 is CLOSED by SYNC-P5-053.

### Ready

- `P5-056A` — CLOSED by SYNC-P5-056A, architecture only; runtime T55 still pending.
- `P0-005` — docs-only historical T31 traceability reconciliation; independent of the product-operability implementation path.

### Planned behind open dependencies

- `P5-056` — IN_REVIEW on dedicated task branch `feat/p5-056-notification-center-webpush`; implementation complete and locally verified (schema static, typecheck, lint, unit tests PASS); PR opened for independent review; not merge/deploy-authorized.
- `P5-057` — persona operability E2E freeze; mandatory product predecessor of teacher pilot.
- `P6-030` — production bootstrap + first controlled deploy: **`PLANNED`** (depends on `P6-020` and P6-025 acceptance).
- `P6-040` — TLS monitor multi-certificate refactor: **`PLANNED`** (depends on `P6-030`).
- `P6-050` — teacher pilot go-live verification: **`PLANNED`** (depends on `P5-020`, `P5-030`, `P5-057`, `P6-030`).

### Trigger-gated / decision-blocked
- `P0-002` — stale PR #11 hosting-portability direction: **`BLOCKED_DECISION`**.
- `P0-004` — GitHub main branch protection/ruleset: **`BLOCKED_DECISION`**.
- `P6-020` — trigger fired 2026-10-12; now IN_PROGRESS for read-only evidence only. Formal PASS 1/PASS 2 outstanding.

## Production VPS topology

The Product Owner selected **`SHARED_VPS`** on 2026-10-01 and P6-005 is now formally closed.

Target host evidence used for the decision:

- Windows Server 2022;
- 6 logical processors;
- 16 GB RAM;
- system drive approximately 49.9 GB total with 31.07 GB free at the read-only audit time;
- retained Nginx/PostgreSQL evidence for the 2026-09-30 19:00–20:00 high-load window;
- no historical PerfMon CPU/RAM capture existed for that hour, so no unmeasured historical saturation claim is made.

`SHARED_VPS` means host sharing only. Báo giảng retains separate authority for application/runtime, database/role, secrets, logs/backups, Nginx managed configuration and TLS lifecycle. DamSanV5 / Quản lí nội trú remain protected neighbours.

The capacity audit is decision evidence, not production-readiness evidence. Official Stage 1 passive discovery/preflight remains separately registered under P6-020.

## Implemented foundation relevant to pilot

Canonical `main` contains reviewed implementation for identity/auth, authorization/audit, retained calendar and teaching responsibility history, HomeroomAssignment, timetable/native TKB ingestion, component-aware PPCT, operational overlays, SpecialActivity, GDĐP/HĐTN planning/import/lifecycle/workload, execution evidence, progress/debt/late, Reporting Statement, Business Configuration/operational-start, school-wide effective teaching schedule, P4-061 official workload/adjustment runtime, the P5-010 FULL BUSINESS cross-domain regression/evidence freeze, the P5-020 installable PWA production baseline and the hardened Windows production deployment control plane.

`P2-020` additionally delivers the native PPCT_V1 workbook parser/importer and Vietnamese administration UI and is formally CLOSED by `SYNC-P2-020`.

Detailed domain closure evidence remains in `PRE-PILOT-TASK-REGISTER.md`, ADRs, requirements, PR/CI and Git history.

## Critical pre-pilot gaps

The project is **NOT READY FOR TEACHER PILOT YET**. Remaining registered gaps include:
0. Product operability has been reopened under `P5-050`: missing/reachable UI and persona-workflow gaps must close through `P5-051`..`P5-057`; in particular the native TKB backend lacks a complete Web administration surface, navigation is overly capability-shaped, and the original in-app notification/Web Push requirement is not yet closed.

1. `P3-030`, `P3-031`, `P4-060`, `P4-061` and `P5-010` are CLOSED by their non-recursive sync closures; the complete FULL BUSINESS cross-domain freeze is established.
2. Public make-up scheduling T08 and adjusted-workload T23 re-entry paths are fulfilled by the closed P3-031 and P4-061 chains and were re-verified in P5-010.
3. PWA production baseline (`P5-020`) is **`CLOSED` by `SYNC-P5-020`** after PR #195, exact-head CI #644 SUCCESS, merge/main `fa54eaea5c2055517428d18559f652001999d0e4` and authoritative post-merge CI #645 SUCCESS.
4. Dedicated Telegram integration (`P5-030`) is **`CLOSED` by `SYNC-P5-030`** after PR #200, exact-head CI #653 SUCCESS, merge/main `3bcd0d7fc1ffd0eedb8f2186271e2596a1581e5a` và authoritative post-merge CI #654 (run `37576373644`) SUCCESS.
5. Pre-deploy full-repository consistency audit (`P5-040`) is **`CLOSED` by `SYNC-P5-040`** (PR #202; exact-head CI #657 SUCCESS; merge/main `1282f24a5300da88c155c7dc5523644d14bd53c8`; authoritative post-merge CI #658 SUCCESS; remediating confirmed findings CX-01..CX-06 across Corrections 001..009; independent GitHub review PASS).
6. P6 governance reconciliation remains outstanding: later authorized production work established canonical pointers/identity, Nginx stable-root authority and successful code-only GitHub CD, but P6-020/P6-025/P6-030 lifecycle rows have not yet been formally closure-synchronized to that evidence.
7. Controlled production deploys **have occurred successfully** (#8, #9, #10); this corrects the older pre-cutover status text and does not by itself authorize teacher pilot.
8. Teacher pilot go-live verification (`P6-050`) has not occurred.

## Production state

Production remains **PRE-OPERATIONAL with respect to teacher/pilot authorization**, but the official site and isolated code-only CD path are live. The current runtime is GitHub-release controlled; the latest verified release at this sync baseline is `e393cbd3ba1167e19c5e4bfb67efd7f6233f4c29`. P6-005/P6-010 themselves remain historical design/authority tasks and must not be misdescribed as having performed the later production mutations.

## Protected external-system boundary

Pre-pilot work must not modify or infer ownership over protected neighbour resources unless a separately authorized exact-scope infrastructure task permits it:

- `D:\Quan_li_noi_tru`;
- `D:\Edu_DamSan`;
- DamSanV5 / Quản lí nội trú application processes;
- their databases/roles;
- their Scheduled Tasks/services;
- their application configuration;
- current Nội trú Nginx/TLS/monitoring state.

## Current governance authority

Current canonical authority surfaces:

1. `PRE-PILOT-TASK-REGISTER.md`;
2. this `CURRENT-PROJECT-STATUS.md`;
3. `PRE-PILOT-TRACEABILITY-MATRIX.md`;
4. `PRE-PILOT-PRODUCT-BASELINE.md`;
5. `MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md`.

Applicable accepted architecture/decision authorities include ADR-044 through ADR-058 as registered by their parent tasks. Exact task/closure state follows the canonical task register and this current-status snapshot; exact Git state follows Git/GitHub directly.


### P5-058 — Cập nhật lát cắt 4 (24/10/2026)

Tiếp tục trên `feat/p5-058-frontend-vietnamese-ux`, PR #249 DRAFT, HEAD bắt đầu `8ae0e9ebed0c1a880a0023d804008b2f36f7d6d0`; main xác minh trực tiếp `ea80f078c8a1297c562c8f4319540e3417d6e651`; GitHub CI baseline #832 (`40079434301`) SUCCESS. Lát cắt 3 đã có trên baseline này; đoạn ghi “chưa commit/push” trước đây chỉ là lịch sử phiên trước.

Lát cắt 4 đã đọc toàn file EffectiveSchedule, TeachingOperations, MakeupScheduling, HistoricalTeaching và Profile; xử lý lỗi HTTP, nhãn enum/finding lịch sử, UUID thay tên, Telegram UNKNOWN/FAILED, và phân biệt tải/lỗi/rỗng của lịch dạy bù. Không đổi route/API/payload/auth/RBAC/read model hoặc trạng thái nghiệp vụ. Bổ sung unit và Playwright; phạm vi từng đường đã review và còn mở ghi tại `docs/phase-reports/P5-058-PAGE-LABEL-AUDIT.md`, kết quả kiểm tra/trạng thái xuất bản tại `docs/phase-reports/P5-058-SLICE-4-REPORT.md`.

Giữ P5-058 IN_PROGRESS: 20 module còn cần audit toàn file, năm trang mới vẫn cần nghiệm thu dữ liệu động/persona đã liệt kê. Không chuyển task sang IN_REVIEW vì đây là checkpoint một phần trên PR draft; chưa đủ A/C/D, CI cho thay đổi mới hoặc independent review. Chưa merge/deploy/đóng task; không thay authority baseline/ADR hoặc claim nghiệp vụ của T51/T52.

## P5-057 WS1-B B2 independent oracle checkpoint (10/11/2026)

After PR #279 deployed B1 preflight in ADVISORY_ONLY mode, the next test-only B2 source-union gate adds an independent deterministic oracle: 500 generated rounds, over 300 valid verified synthetic models, all half-open boundaries, independent-source retention, future expiry and fail-closed legacy cases. Local targeted Jest 14/14 and strict TypeScript PASS. See docs/phase-reports/P5-057-WS1-B2-INDEPENDENT-COVERAGE-ORACLE-20261110.md. This does not authenticate production provenance, enable writer or close WS1. P5-057/T56 remains IN_PROGRESS, P6-050 remains gated.
