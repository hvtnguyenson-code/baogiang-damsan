# P5-057 / WS1-B1 — HTTP concurrency and browser fixture review (2026-12-01)

Scope: Draft PR #290, parent Draft PR #289. Baseline HEAD bbd724bf310810be716c15fa1d2e36ce95caca76; both exact-head workflows 45041388369 and 45041388455 were green before this change.

Independent baseline review via MCP V28:
- Codex task 363a3886-fb2c-4b26-ae1d-c0f740d2c708 completed in 429 s; no confirmed P0/P1. Confirmed P2: optional browser continuation polluted subsequent G4 fixture.
- Antigravity task 611a3513-16de-4e1f-9ee1-746fd25f73a6 completed; targeted three-file context only. Preview uses both school-wide capabilities through AND guard; service is advisory/read-only. DTO null inputs are rejected by writer operation rules; oversized epoch is compared as a string before mutation. No additional policy changes.

Changes:
- HTTP service maps only Prisma P2034 and P2010 with SQLSTATE 40001/40P01 to B1_CONCURRENT_COMMAND_CONFLICT (409). No automatic replay; preserve other failures and activation gate.
- Add 5 unit cases; move browser continuation to end; add six paired concurrent HTTP command cases (APPOINT, TRANSFER, DISMISS for Principal and PHT) with one winner, grants, personal rights, command count and epoch 12 to 18 checks; add null and oversized epoch negative checks. No migration, activation or workflow changes.
- Promise.all requests do not prove deterministic overlap of database transactions; existing direct-writer barrier suite is separate.

Evidence:
- Initial Jest at 1024 MiB exhausted heap; rerun at 1664 MiB established RED 3 failed / 2 passed before change.
- Post-fix unit 5/5 PASS (34 s); API test-config TypeScript, scoped ESLint and git diff check PASS.
- Codex patch review 28e37923-60cd-4e3f-b3fe-3b3f312cd14d COMPLETED 136 s, no confirmed blockers, no agent changes, no parser failures. Static only.
- Actual PG16/PG17 tests on new HEAD pending CI. Local browser opt-in remains unverified because no certified local TEST_DATABASE_URL session. Do not treat these as PASS.
- User authorized commit/push to draft PR only. Keep all production flags OFF, no bootstrap/merge/deploy. Independent issuer/key, nine grant provenances, technical source authority, production clone restore, real UAT and separate deployment/activation GO remain open. P5-057/T56 IN_PROGRESS; P6-050 BLOCKED.
