# Feature: mission-revision

**Objective:** a mission an approver rejected can be revised and resumed, the way the pinned kernel allows (`REJECTED → REVISION_REQUESTED → QUEUED`), instead of Pi treating `REJECTED` as terminal. Pi proposes each transition; the kernel validates it (AGENTS.md rule 1).
**Branch:** `feat/mission-revision` · **Delivery:** `ask-on-risk` · **Runner:** `vitest` (`bun run test`)
**Gates:** `typecheck`, `test`, `verify:style`, `verify:capability`, `verify:package`, `refresh:lock-facts --check`.
**Risk:** item 3 (changes existing behavior of `/drenyra:continue`, `/drenyra:close`, and the chains for `REJECTED` missions). Gets an independent verifier.

## Specs

- **S1** — Owner choice (L2), answering whether to align Pi with the kernel's `REJECTED` semantics: "Agregar flujo de revisión (Recommended)". The option read: new command `/drenyra:revise <id>` (requires scope) that proposes `REJECTED → REVISION_REQUESTED → QUEUED` to the kernel (Pi proposes, the kernel authorizes); the 4 places switch to the kernel's `isTerminal`; the rejected mission is resumed, keeping its audit trail.
- **S2** — `/drenyra:revise <missionId>` requires a complete scope (REQUIRES_SCOPE). It fails closed and writes nothing when the scope is missing, the id is missing or unknown, the mission is outside the bound company and period, or its status is neither `REJECTED` nor an interrupted `REVISION_REQUESTED` (L4). Otherwise it calls the kernel `MissionRuntime.apply({ type: "execute" })` twice through the existing intent handler: the first proposes `REVISION_REQUESTED` (skipped when the mission is already there), the second proposes `QUEUED` and persists a step plan consistent with `QUEUED`: `intake` stays `COMPLETED`, `bind-scope` and every later step become `PENDING`, `currentStep` is `bind-scope`. Blockers and the proposal are kept (audit trail). The kernel validates both edges against `VALID_TRANSITIONS`; Pi never writes a status the kernel did not accept. Output: human summary plus machine JSON (REQ-CMD-008).
- **S3** — The lifecycle lookups use the kernel's `isTerminal` instead of a Pi-local set: `pickActiveMission` (`lib/mission-commands.ts`), `findActiveChainMission` (`lib/chain-pipeline.ts`), and the monthly-close `findActiveMission` (`chains/monthly-close.ts`). A `REJECTED` or `REVISION_REQUESTED` mission is therefore active, and `/drenyra:continue`, the chain runs, and `/drenyra:close` refuse to advance it, write nothing, and name the command that resolves it: `/drenyra:revise <id>`. After a revise, `/drenyra:continue` advances the mission from `bind-scope` (`QUEUED → RUNNING`).
- **S4** — The routing executor's check (`lib/routing/executor.ts`) is about the observed edge of one port call ("this run stopped"), not about the mission lifecycle. It keeps treating an observed `→ REJECTED` as a stop that requires human action; it is renamed and commented so it is not mistaken for the lifecycle terminal set.
- **S5** — Operator surfaces follow: `/drenyra:pending` gives `REJECTED` the action `/drenyra:revise <id>` (it currently points at a command that does not exist); `/drenyra:palette` lists `/drenyra:revise` in the EDA group; the descriptor grows to 25 commands; scope-guard policy lists it.
- **S6** — Assumption, not an owner statement: a revise is a non-fiscal lifecycle step like `/drenyra:continue`, which produces no receipt today; AGENTS.md rule 5 covers material actions. The revise therefore emits the kernel's events and no new receipt type. Documented as a decision.
- **S7** — Docs: `specs/commands/spec.md` gets the requirement, README command table, `docs/operator-workspace.md`, CHANGELOG, capability evidence.
- **Out of scope:** a `/drenyra:reject` command. No Pi code sends the kernel `reject` today; `REJECTED` missions come from the kernel driven by another client. Reported as a follow-up.

## Tasks

- [x] **T1** — Kernel-legal revise in the coordinator plus `isTerminal` in the three lookups, refusal with guidance in continue/chains/close, executor rename; RED then GREEN. *(S2, S3, S4, S6)* · delegated writer + parent (status view) — see the T1/T2 commit
- [x] **T2** — `/drenyra:revise` command, scope policy, palette, pending action, descriptor and surface tests. *(S2, S5)* · delegated writer — see the T1/T2 commit
- [ ] **T3** — Spec requirement, README, `docs/operator-workspace.md`, CHANGELOG, capability evidence, lock facts; independent verification. *(S7)*

Route: one delegated writer for T1–T2 (context backstop: the parent session is long), parent writes T3 and owns git; independent verifier at the end (Risk line names item 3).

## Log

### L1 — 2026-11-28 — request (verbatim)

> avanza

Context: it answered "¿Querés que siga con la divergencia de `REJECTED`?", the follow-up recorded in `odd/tasks/operator-workspace.md` L4.

### L2 — 2026-11-28 — owner decision (verbatim)

> Agregar flujo de revisión (Recommended)

### L3 — 2026-11-28 — exploration

- The kernel has no revise API; `MissionRuntime.apply` accepts `create | execute | approve | reject | reconcile`. `execute` asks the registered `IntentHandler` for the next snapshot and validates `from → to` (`runtime.js:396-416`). `VALID_TRANSITIONS`: `REJECTED → {REVISION_REQUESTED}`, `REVISION_REQUESTED → {QUEUED}`, `QUEUED → {RUNNING, FAILED}`.
- A mission rejected at approval keeps `currentStep = approve`; without a step reset, `/drenyra:continue` would propose `QUEUED → AWAITING_APPROVAL`, which the kernel refuses.
- `genericIntentHandler` (`lib/mission-commands.ts:178`) returns `null` for a non-RUN prepared step, which the kernel reads as `RUNNING`: the handler must recognize `REJECTED`/`REVISION_REQUESTED` before that path, and `advance` must refuse a `REJECTED` mission before calling `apply`, or `/drenyra:continue` would revise silently.
- The coordinator's registry covers every EDA intent, `monthly-close` included, over the shared durable store.

### L4 — 2026-11-28 — writer deviations accepted

- `revise` also accepts `REVISION_REQUESTED` and runs only the second edge. Otherwise a revise interrupted after its first edge would leave a mission that both `/drenyra:continue` and `/drenyra:revise` refuse. S2 rewritten to say so.
- `revisionRequiredReason` (exported from `lib/mission-commands.ts`) gives continue, the chains, and the close one refusal message. The parent then moved the status check into `awaitsRevision` (`lib/accounting-status.ts`) so the status view can use it without an import cycle.
- `provides` keeps 14 entries: it mirrors the frozen package-contract capability table, and a revise is a command, not a capability.
- Writer follow-up the parent closed: `/drenyra:status` read a `REJECTED` mission as ready to run the approve phase and suggested approval. `derivePreparedStep` now returns null for a mission awaiting revision, and the status view's next authorized action names `/drenyra:revise <id>` (RED observed: `expected { … } to be null`).

### L5 — 2026-11-28 — evidence (T1, T2)

- RED: the 15 tests in `__tests__/mission-revision.test.ts` failed for the expected reasons (no `revise`; `INVALID_TRANSITION: REJECTED -> AWAITING_APPROVAL` on continue; active lookup `expected undefined`; close threw a different error; `drenyra:revise` not registered), as did the surface tests (25 commands, palette, pending action). The executor test pins existing behavior and passed before and after the rename.
- GREEN: 16/16 in `mission-revision.test.ts`; status test 24/24; `typecheck` clean.
