# Feature: mission-decision

**Objective:** the operator can decide an EDA mission that awaits approval from Pi — `/drenyra:approve <id>` and `/drenyra:reject <id> <reason>` send the human decision to the pinned kernel's `approve` / `reject` commands, which own the transition (AGENTS.md rule 1). Today such a mission can only be decided by another kernel client, which Pi's local stores never have.
**Branch:** `feat/mission-decision` · **Delivery:** `ask-on-risk` · **Runner:** `vitest` (`bun run test`)
**Gates:** `typecheck`, `test`, `verify:style`, `verify:capability`, `verify:package`, `refresh:lock-facts --check`.
**Risk:** item 2 (a new authority decision surface: who may approve or reject, and under which mode). Gets an independent verifier.

## Specs

- **S1** — Owner choice (L2), answering "Pi has no way to decide an EDA mission sitting in AWAITING_APPROVAL: there is no /drenyra:approve or /drenyra:reject, and only /drenyra:close approves, inside the monthly close. What should I do?": "Add approve + reject (Recommended)". The option read: "Two commands that send the operator's decision to the kernel's approve/reject commands. They require APPROVE mode and a complete scope, the kernel validates them, and reject requires a reason. Pi never decides on its own."
- **S2** — `/drenyra:approve <missionId>` requires a complete scope (REQUIRES_SCOPE) and a bound authority mode that permits the `APPROVE` action family (`requiredModeFor(ACTION_FAMILY.APPROVE)`; "APPROVE mode" in S1 means this family — the four modes are ASK/ANALYZE/PREPARE/EXECUTE). It fails closed and writes nothing when the scope is missing, the id is missing or unknown, the mission is outside the bound company and period, the mode is too low, the mission is not `AWAITING_APPROVAL`, or it carries no proposal. A `monthly-close` mission is refused with guidance to `/drenyra:close <approverId>`, because the close owns the R2 materiality gate and approve must not bypass it. Otherwise Pi calls `MissionRuntime.apply({ type: "approve" })` bound to the proposal id, version, and evidence hash; the kernel validates `AWAITING_APPROVAL → APPROVED`. The approve step is then recorded `COMPLETED`, and `/drenyra:continue` carries the mission on to `COMPLETED`.
- **S3** — `/drenyra:reject <missionId> <reason>` has the same scope, mode, scope-boundary, status, and proposal checks, and also requires a non-empty reason. It applies to every intent (rejecting never bypasses a gate). Pi calls `MissionRuntime.apply({ type: "reject" })` with the proposal id, version, and reason; the kernel validates `AWAITING_APPROVAL → REJECTED`. The kernel does not record the rejection, so Pi records `rejection = { reason, rejectedBy, rejectedAt, proposalVersion }` on the snapshot through a progress update, without touching the status. The mission is then resumed with `/drenyra:revise <id>`.
- **S4** — The decider is the bound scope's `actor`: the human operator the canonical scope (and its scope hash) names. Neither command takes a free-form identity.
- **S5** — Operator surfaces follow: `/drenyra:pending` points a non-close approval wait at `/drenyra:approve <id>` or `/drenyra:reject <id> <reason>`; `/drenyra:palette` lists both in the EDA group; the descriptor grows to 27 commands; scope-guard policy lists both as requiring scope. Both commands refresh the live widget. Output: human summary plus machine JSON (REQ-CMD-008).
- **S6** — Assumption, not an owner statement: approve and reject emit the kernel's `APPROVAL_DECIDED` event and no new receipt type, matching the chain pipeline's approve, which emits none either; the completion receipt is still sealed at close. Documented as a decision.
- **S7** — Docs: `specs/commands/spec.md` gets the requirement, README command table, `docs/operator-workspace.md`, CHANGELOG, capability evidence.
- **Out of scope:** relaxing the mode needed to finish the approve phase after a kernel approval (kept conservative).

## Tasks

- [x] **T1** — Coordinator `approve` / `reject` with every S2–S4 check; RED then GREEN. *(S2, S3, S4, S6)* · inline — `288c85e`
- [x] **T2** — Commands, scope policy, palette, pending action, descriptor and surface tests. *(S5)* · inline — `288c85e`
- [x] **T3** — Spec requirement, README, `docs/operator-workspace.md`, CHANGELOG, capability evidence, lock facts; independent verification. *(S7)* · inline + verifier — `288c85e` and the close commit

Route: inline (no writer reason: one behavior, sequential); independent verifier at the end (Risk line names item 2).

## Log

### L1 — 2026-11-29 — request (verbatim)

> continua

Context: it followed the closing report that listed "Un comando `/drenyra:reject`" as an optional follow-up.

### L2 — 2026-11-29 — owner decision (verbatim)

> Add approve + reject (Recommended)

### L3 — 2026-11-29 — exploration

- The kernel's `approve` / `reject` only validate the edge (`runtime.js` `resolveTarget`); they neither check the proposal nor record the rejection, so Pi validates the proposal and records `rejection` itself.
- `ACTION_FAMILY.APPROVE` requires `PREPARE` (`lib/authority-gates.ts`).
- The monthly close approves through `ApprovalGate` with an R2 floor (`chains/monthly-close.ts`), hence the S2 refusal for `monthly-close` missions.

### L4 — 2026-11-29 — RED / GREEN

- RED: the 13 tests in `__tests__/mission-decision.test.ts` failed (no `approve` / `reject`, commands not registered), as did the pending-action and surface tests. GREEN after T1–T2; full suite 962 passed; typecheck, style, capability, and package gates pass.
- Only the `correction` intent has the approve phase REQUIRED; the tests use it, since the other intents skip approve without a proposal or blocker.

### L5 — 2026-11-29 — independent verification

- Verdict: S1–S7 PASS. Refusals leave the whole store tree, idempotency records included, byte-identical; no path bypasses the monthly-close R2 gate; an approve whose step update fails recovers through `/drenyra:continue`.
- Blocker B1 (fixed): `/drenyra:approve <id> extra text` approved and silently dropped the text. Approve now refuses anything after the id with the usage message and writes nothing; regression test added.
- Advisories applied: the `docs/operator-workspace.md` APPROVAL row no longer says R2 for every mission; a misnamed test was renamed.
- Advisories recorded, not acted on: (A1) if the kernel reject succeeds and the rejection record write then fails, the reason is lost — it needs a storage failure; (A2) `rejection` holds one entry, so a later rejection replaces an earlier one; (A3) a reconcile-chain mission interrupted between its two kernel calls could be approved with `/drenyra:approve` — its gate already passed; (A4) like the chain pipeline, approve does not re-check the proposal evidence hash against current evidence.
