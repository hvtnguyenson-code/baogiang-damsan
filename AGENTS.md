# Repository Agent Rules

## Product Owner override — P5-057 / T56 (12/12/2026)

Báo giảng is a single-school internal tool. Highest product priority: sufficient real school workflows, simplicity, usability and stability; no enterprise architecture or rigid ceremony without a demonstrated business/safety need. For this task, read and implement `docs/requirements/P5-057-INTERNAL-SCHOOL-OPERABILITY-20261212.md` before applying older conflicting ordinary-workflow instructions. PO explicitly directs ChatGPT to implement and test directly and Codex to independently review read-only at xhigh (task-specific exception to default agent execution rules below). Keep one existing business core and capability store; do not introduce a parallel system, schema, unnecessary gates or production cutover. Existing security, data/history integrity, unrelated system boundaries, release/CI requirements and separate production authorization remain mandatory. Use the existing P5-057 task and one branch/PR. Do not declare completion without practical Admin/PHT and persona evidence.

## Authority and assignment

Every execution prompt must begin with exactly one of these lines:

```text
CÔNG CỤ THỰC THI: CODEX
CÔNG CỤ THỰC THI: ANTIGRAVITY IDE
```

- ChatGPT is the task orchestrator and independent reviewer: it audits the exact current repository state, chooses the next registered task, writes the execution prompt, reviews the resulting GitHub diff/CI evidence, and decides whether correction or merge is justified. It must never accept an implementation agent's PASS claim without direct evidence.
- **Antigravity IDE is the default implementation tool for the P5-050 operability programme and subsequent registered product tasks.** It may change backend, Web UI, tests and documentation only inside the exact scope granted by the task prompt. It must not broaden scope from titles, issue labels or nearby code.
- Codex is an optional escalation tool chosen by ChatGPT for unusually complex/high-risk work, especially schema/migration, authentication/session/authorization, capability/scope, security, CI/CD, broad cross-domain refactors, concurrency, recovery, or difficult integration/E2E defects.
- Schema/migration, authentication/authorization, capability, security, deployment or CI/CD work always requires an execution prompt that explicitly names the allowed surface, invariants, tests, rollback/compatibility requirements and forbidden changes, regardless of whether Antigravity or Codex executes it.
- The implementation agent never merges or deploys on its own. ChatGPT reviews first; merge/deploy follow the repository gates and explicit production authority.

## Current product authority and task registration

Before any major task, read these current-state authorities in addition to the applicable specification/ADRs:

1. `docs/governance/CURRENT-PROJECT-STATUS.md`;
2. `docs/governance/PRE-PILOT-PRODUCT-BASELINE.md`;
3. `docs/governance/PRE-PILOT-TRACEABILITY-MATRIX.md`;
4. `docs/governance/PRE-PILOT-TASK-REGISTER.md`;
5. `docs/governance/MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md`.

A major task must already have a stable ID in `PRE-PILOT-TASK-REGISTER.md` before implementation begins. Its execution prompt must state that ID, exact dependencies, relevant traceability row IDs, exact canonical main SHA, allowed/forbidden scope, required tests/evidence and required documentation synchronization.

**Exact current Git state must always be read directly from Git/GitHub at task start.** A SHA copied into `CURRENT-PROJECT-STATUS.md` is evidence for the last closed major task, not authority for the latest docs-only `main` commit.

If the work is not registered, stop and register/audit it first. Do not implement first and document it later.

Plain untracked `deferred`, `later`, `future slice`, `not assessed` or equivalent language is prohibited for current-product/pilot requirements. A deferred item must have a registered `DEFERRED_WITH_TRIGGER` task with an explicit re-entry trigger.

Current implementation proves what exists; it does not, by itself, prove that the broader product requirement is complete. A minimum-core ADR must not be extended into broader product semantics when the traceability matrix marks that area `RESTORE`, `REALIGN` or `NEW_PRODUCT_AUTHORITY`.

## Branch and scope discipline

- One task uses one dedicated branch. Do not mix unrelated work into it.
- Read the task's allowed and forbidden scope before editing. Preserve user changes and stop if ownership of an overlapping change cannot be determined safely.
- Do not read or print `.env` content, credentials, tokens, database dumps, or SSH keys. Never commit secrets.
- Do not modify the folders, services, processes, databases, Nginx configuration, or ports of DamSanV5 or the boarding-management system.
- Do not reset, clean, stash, rebase, amend, squash, or force-push.
- Do not merge, deploy, or run a production migration without a separate explicit authorization.

## Branch and CI hygiene

- A task gets **one active branch**. Keep review corrections, CI fixes, and documentation adjustments for that unmerged task on the same branch; never create a new branch merely because CI failed or review found a defect.
- Create a follow-up branch only after the previous task branch has been merged/closed and the follow-up is a genuinely separate registered task or production defect. Do not create throwaway, experiment, retry, or "correction-N" branches when the existing task branch can be repaired safely.
- Batch related edits into the smallest reviewable set before pushing. Run applicable local/static checks first; do not use GitHub Actions as an interactive debugger for one-line trial-and-error commits.
- A failed CI run must be diagnosed from its complete logs before the next push. Consolidate all identified fixes into one push whenever practical instead of serial single-file pushes.
- Do not create no-op commits, empty commits, force reruns, or branch churn merely to trigger CI. Re-run an unchanged SHA only when there is evidence of runner/infrastructure/transient failure, and record that reason in the task/PR.
- Expected PR automation is one `CI` run per pushed review checkpoint, plus `P6-021 off-host compatibility` only when compatibility-sensitive paths change. Newer pushes may cancel stale in-progress PR runs. A merge to `main` may legitimately produce the authoritative main CI followed by auto-CD and the deployment workflow; those are the only normal post-merge production runs.
- Before creating a branch, search existing open branches/PRs for the same task or scope. Reuse the existing branch when ownership is clear. After merge, delete the remote task branch unless it is an explicitly documented archive branch.
- Do not create a separate `SYNC-*` branch unless the mandatory governance closure protocol actually requires that distinct post-merge authority; minor evidence/copy corrections that belong to an open task stay on its existing branch.

## UI authority

- Before every UI task, read `.codex/skills/damsan-ui/SKILL.md` and root `DESIGN.md` completely.
- `DESIGN.md` is the project visual authority. Do not choose a different theme, token palette, font, or primitive system without an explicitly approved design decision.
- Antigravity IDE may implement registered UI tasks inside the approved system, including multi-page/product-integration work when the execution prompt explicitly grants that scope. It must not redefine the design system or introduce another primitive library without an approved design decision.

## Required workflow

1. Verify repository path, branch, exact HEAD, canonical `origin/main` fetched directly from Git/GitHub, `git status -sb`, remote divergence, and untracked files.
2. Verify the task exists in `PRE-PILOT-TASK-REGISTER.md`, all dependencies are `CLOSED`, and no required predecessor is `MERGED_AWAITING_DOC_SYNC`.
3. Read the current product/status/traceability authorities plus the applicable specification, addendum, ADRs and handover before implementation.
4. Move the registered task to `IN_PROGRESS` on its task branch and keep the branch scoped to that task.
5. Make only task-scoped changes. Use Prisma Migrate for schema changes and commit migrations; never use `prisma db push` as the official migration path.
6. Run the checks required by the task, plus proportionate lint/type/test checks. Inspect `git diff --check`, the final diff, and the staged file list.
7. Before review, synchronize the task branch's intended current state: task register -> `IN_REVIEW`, current project status, traceability and all other applicable summary/authority documents.
8. Commit only files belonging to the task. Before the first remote push, run the prompt-required local checks and inspect the complete diff. Push only a meaningful review checkpoint; batch all known corrections before the next push so GitHub Actions is not used as an interactive debugger. A push is an input to CI; deployment occurs only through an authorized CD path.
9. Obtain an independent GitHub review before merge. Agent self-review is supporting evidence, not approval.
10. After merge, the task is `MERGED_AWAITING_DOC_SYNC`, not `CLOSED`. Record the major-task merge SHA and authoritative post-merge CI through the non-recursive `SYNC-<task-id>` closure procedure before any dependent major task starts.

## Major-task documentation closure

`docs/governance/MAJOR-TASK-DOCUMENTATION-SYNC-PROTOCOL.md` is mandatory.

For every major task:

- merge alone is not closure;
- exact major-task post-merge evidence must be recorded;
- `PRE-PILOT-TASK-REGISTER.md` and `CURRENT-PROJECT-STATUS.md` must always be synchronized;
- traceability/product-baseline/ADR/roadmap/README/project-context must be synchronized when their claims changed;
- newly deferred work must be registered in the same PR that creates the deferral;
- a parent task cannot be `CLOSED` while it contains an orphan deferral;
- a dependent major task cannot start while its predecessor is `MERGED_AWAITING_DOC_SYNC`.

The administrative `SYNC-<parent-task-id>` closure microtask is deliberately non-recursive: it may update only closure/status evidence, does not receive a permanent task-register row, and does not require another `SYNC-SYNC-...` task. If it discovers new business semantics or a runtime defect, stop and register a normal task instead.

## Correction protocol

When a review finds a defect, audit the surrounding feature and all downstream assumptions instead of patching only the reported line. The next execution prompt must consolidate the full correction scope, acceptance evidence, regression checks, and forbidden actions. Corrections remain on a dedicated task branch and repeat the test, commit, push, independent-review and documentation-sync gates.

A failed/corrected task must remain visible in the task register; do not mark it `CLOSED` until the correction and post-merge documentation sync are complete.

## Delivery and infrastructure safety

- CI runs on branches and pull requests. CD normally runs only from a green `main`; controlled `workflow_dispatch` is an exception requiring explicit authorization.
- VPS source must come from an identified GitHub commit, never from a copied local working tree.
- A Báo giảng deployment may restart only the process whose command line/entry point belongs to Báo giảng. Never reboot the VPS, restart PostgreSQL, stop DamSanV5, kill all `node.exe` processes, or restart all of Nginx without a separately justified need.
- Production schema changes use `prisma migrate deploy` after backup/review gates. Never run `prisma migrate reset` against the official database.
- Green repository CI does not prove VPS readiness. Actual production tasks remain gated by reviewed passive/preflight evidence and explicit mutation authorization.


## P5-050 implementation orchestration

For the product-operability programme, follow `docs/governance/P5-050-EXECUTION-PROTOCOL-ANTIGRAVITY-CODEX.md` in addition to this file.

The normal operating model is:

1. ChatGPT audits and issues one exact task prompt.
2. Antigravity implements the task on the one registered branch and runs local checks.
3. Antigravity reports exact branch/HEAD, changed files, tests, risks and unresolved items.
4. ChatGPT independently reviews GitHub and CI; it may issue one consolidated correction prompt.
5. Codex is used only when ChatGPT explicitly escalates a complex/high-risk slice.
6. No dependent task starts until the predecessor reaches canonical `CLOSED` state.
