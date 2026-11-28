# Feature: operator-workspace

**Objective:** give the operator a workspace that shows what the harness is doing, the way gentle-shell does for engineering: what is pending, where the close stands, and every command one keystroke away. Add a period bench that measures the chains instead of asserting them. Every view is read-only and authorizes nothing (AGENTS.md rule 1).
**Branch:** `feat/operator-workspace` · **Delivery:** `ask-on-risk` · **Runner:** `vitest` (`bun run test`)
**Gates:** `typecheck`, `test`, `verify:style`, `verify:capability`, `verify:package`, `refresh:lock-facts --check`.

## Specs

- **S1** — Owner: "bien autorizo todo y haslo todo de forma autonoma quiero que todo este 10/10 al 100%". Scope is the gap analysis accepted in L1's context: the pending viewer, the live close checklist, a grouped command palette, and the period bench. npm publishing and the demo video need the owner's credentials and voice, so they stay out of this feature and are reported as next steps.
- **S2** — Pending viewer (`/drenyra:pending`): lists every non-terminal mission in the bound company and period with its status, current EDA phase, blockers, and the human action it waits for (approval, evidence). Summary plus machine JSON, like every command (REQ-CMD-008). It reads the durable stores only and writes nothing. Without a complete scope it fails closed like `/drenyra:status`.
- **S3** — Close checklist (`/drenyra:checklist`): the active mission's 13 EDA phases in order, each marked done, current, failed, skipped, or pending, with progress `done/13`. Read-only.
- **S4** — Live workspace: when the Pi host exposes `ctx.ui`, the checklist renders as a widget above the editor and the pending count as a status entry, refreshed on `session_start` and `agent_end`. A host without `ctx.ui`, a missing scope, or a store error never throws and never blocks a command.
- **S5** — Command palette (`/drenyra:palette`): every `/drenyra:*` command grouped by method phase (Setup, EDA, RDA, Diagnostics), with its description. No CDA group: CDA has no chain yet (`docs/method.md`, L4). With `ctx.ui.select` the chosen command goes into the editor; without it the grouped list prints.
- **S6** — Period bench (`bun run bench:periods`): fixture periods with a known correct outcome run through the chains' own parsers and deterministic checks (the stateful graph, scope, and receipt stages stay covered by `chains/__tests__/`, L5); the bench reports pass/fail, elapsed ms, and an overall score as JSON integers, and exits non-zero on any mismatch.
- **S7** — Docs: README section, `docs/operator-workspace.md`, CHANGELOG, capability manifest, and the command descriptor list the new commands.

## Tasks

- [x] **T1** — Pending view and checklist projections, RED then GREEN. *(S2, S3)* · inline — `b8b3346`
- [x] **T2** — Commands, palette, live widget, wiring, surface tests. *(S4, S5)* · inline — `7f6376c`
- [x] **T3** — Period bench, six fixtures, `bench:periods`. *(S6)* · inline — `548846c`
- [x] **T4** — `docs/operator-workspace.md`, README, CHANGELOG, capability evidence, lock facts. *(S7)* · inline — see the close commit

Routes are inline: one parent, no parallel units with disjoint surfaces large enough to earn a writer. Risk: none (new read-only commands; adding commands is not item 3; `contracts/` untouched).

## Log

### L1 — 2026-11-28 — request (verbatim)

> hey bro que le falta a drenyra-shell para que tenga la calidad que tiene gentle-shell https://github.com/Gentleman-Programming/gentle-shell , que es para la ingeneria de softwart pero adaptado para la contabilidad

### L2 — 2026-11-28 — authorization (verbatim)

> bien autorizo todo y haslo todo de forma autonoma quiero que todo este 10/10 al 100%

### L3 — 2026-11-28 — exploration

Pi 1.1.0 `ExtensionUIContext` exposes `setWidget(key, string[])`, `setStatus`, `select`, `setEditorText`, `notify`. Journal proposals are not persisted (kernel-only RECORDED entries), so "pending" is mission state: non-terminal snapshots under `.local/missions/snapshots`, their `steps`, `blockers`, and status.

### L4 — 2026-11-28 — decisions during implementation

- Terminal states come from the kernel (`isTerminal`: `COMPLETED`, `FAILED`). `REJECTED` can move to `REVISION_REQUESTED`, so the pending view lists it. Pre-existing divergence, left as a follow-up: `pickActiveMission` (`lib/mission-commands.ts`) treats `REJECTED` as terminal.
- The palette has no CDA group because CDA has no chain yet.
- `contracts/package-contract.md` lists 16 commands and the descriptor already had 21; the new commands extend the descriptor the same way `persona` and `mode` did, without a contract change.
- `capability-manifest.yaml` capabilities come from an ecosystem master list, so the workspace evidence joins `drenyra-commands` and the bench joins `rda-chains` instead of adding a capability.

### L5 — 2026-11-28 — evidence

- T1: RED observed (module missing), then 8/8 GREEN. One test was corrected to the kernel's terminal set (L4).
- T2: tests written alongside the implementation, not before it; 14/14 GREEN. The surface tests in `__tests__/extension.test.ts` were extended to 24 commands.
- T3: the bench caught its own placeholder expectation (5/6) before the real message was set; 6/6, 10000 bps. Its tests prove it fails on wrong discrepancies, totals, verdicts, check sets, and rejections.
- Gates: `typecheck` clean; `test` 921/921 (see the capability-manifest note below); `verify:style`, `verify:capability`, `verify-package-files` OK.
- Not verified: the widget in a real Pi session (only against a fake `ctx.ui` typed from Pi 1.1.0).
- Out of scope (S1): npm publish and the demo video need the owner.
- `verify-packed-install` FAILS, and fails identically on `origin/main` (`f3e382b`, clean worktree): `ERR_MODULE_NOT_FOUND: Cannot find package 'drenyra-ai' imported from …/node_modules/drenyra-shell/dist/lib/authority-gates.js`. Pre-existing and outside this feature; it blocks npm publishing (S1 next step) and touches delivery and the runtime pin (high-risk items 5 and 3), so it needs its own feature.
- The earlier "unreproduced" suite failure was `__tests__/capability-manifest.test.ts` reading a candidate identity left stale by an out-of-order `refresh:lock-facts`; following `docs/architecture/program-lock-facts.md` step by step resolved it.
