# Commands Specification

## Purpose

Defines the complete `/drenyra:*` command surface — the 14 intended commands plus preserved legacy extras — the scope guard that precedes every command, thin-handler discipline, and the one-step continue and local receipt-verification semantics that make the protocol controllable from Pi without chat inference.

## Requirements

### Requirement: REQ-CMD-001 — Fourteen intended commands

The system MUST register the 14 intended commands: status, doctor, capabilities, scope, period, mission, continue, reconcile, close, evidence, verify, receipt, resume, models.

### Requirement: REQ-CMD-002 — Legacy extras preserved

The system MUST keep company and context registered as backward-compatible extras alongside the 14 intended commands.

### Requirement: REQ-CMD-003 — Scope guard before every command

The system MUST enforce the scope guard before every command: commands that require scope MUST fail closed with an explanatory error when scope is missing, invalid, stale, or inconsistent with persisted company/period selections. The guard MUST run before delegation to protected mission, chain, evidence-mutation, approval, or receipt-target code, and rejection MUST mutate nothing.
(Previously: Commands requiring scope failed closed with an explanatory error when scope was missing or invalid.)

### Requirement: REQ-CMD-004 — Thin handlers

The system MUST keep command handlers thin: validate scope, delegate to lib/ or a chain, then render output; handlers MUST NOT contain accounting or fiscal logic.

### Requirement: REQ-CMD-005 — One-step continue

The system MUST make /drenyra:continue execute exactly one protocol-declared prepared transition and MUST NOT provide a continue-all behavior.

### Requirement: REQ-CMD-006 — Receipt verify subcommand

The system MUST implement /drenyra:receipt verify <id> to verify locally against the trusted-key registry: signature, content hash, scope binding, actor, policy applied, conclusion, executed target, and receipt currency (valid, expired, revoked, or unknown signer).

### Requirement: REQ-CMD-007 — Resume recovery

The system MUST implement /drenyra:resume to recover UNKNOWN or interrupted missions using the engine recovery policy and MUST leave human-wait and terminal missions untouched.

### Requirement: REQ-CMD-008 — Structured output

The system MUST return structured machine-readable output (JSON where appropriate) plus a concise human summary for every command.

### Requirement: REQ-CMD-009 — Status view

The system MUST render in /drenyra:status: active company and period, active mission state and next authorized action, linked sources, pending reconciliations, material anomalies, and required approvals.

### Requirement: REQ-CMD-010 — Capabilities view

The system MUST make /drenyra:capabilities report the engine getCapabilities() plus harness capabilities: authority modes, registered commands, and the 10 scope elements.

### Requirement: REQ-CMD-011 — Mission revision

The system MUST provide /drenyra:revise <mission-id> to resume a mission the approver rejected, through the pinned kernel's REJECTED → REVISION_REQUESTED → QUEUED transitions: Pi proposes each edge with `MissionRuntime.apply` and the kernel validates it. It MUST require the complete canonical scope and MUST fail closed, writing nothing, for a missing or unknown id, an out-of-scope mission, or a mission that is neither REJECTED nor an interrupted REVISION_REQUESTED. The re-queued mission resumes at bind-scope with its blockers and proposal kept. /drenyra:continue, /drenyra:close, and the chain runs MUST refuse a mission awaiting revision and name /drenyra:revise <id>.

### Requirement: REQ-CMD-012 — Mission decision

The system MUST provide /drenyra:approve <mission-id> and /drenyra:reject <mission-id> <reason> so the bound scope's actor can decide an EDA mission AWAITING_APPROVAL. Each sends the pinned kernel's `approve` or `reject` command through `MissionRuntime.apply`, bound to the mission's proposal, and the kernel owns the transition. Both MUST require the complete canonical scope and a bound authority mode that permits the APPROVE action family, and MUST fail closed, writing nothing, for a missing or unknown id, an out-of-scope mission, a mission that is not AWAITING_APPROVAL or has no proposal, or, for reject, an empty reason. /drenyra:approve MUST refuse a monthly-close mission and name /drenyra:close <approverId>, which owns its R2 gate. A rejection records its reason, decider, time, and proposal version on the mission.

## Scenarios

#### Scenario: SC-CMD-001 — Full registration

- GIVEN the installed extension
- WHEN the extension descriptor is inspected
- THEN all 14 intended commands plus company and context are registered and the descriptor passes package-contract conformance

#### Scenario: SC-CMD-002 — Fail closed without scope

- GIVEN a command requiring scope (for example /drenyra:close) and no company or period bound
- WHEN the command runs
- THEN it fails closed with an explanatory scope error and mutates nothing

#### Scenario: SC-CMD-002-A — Rejection after company or period change

- GIVEN a complete canonical scope and a valid subsequent company or fiscal-period selection
- WHEN a protected mission, chain, evidence-mutation, approval, or receipt-target command runs
- THEN the guard rejects the command before protected code executes and no protected state is mutated

#### Scenario: SC-CMD-002-B — Legacy/canonical mismatch is rejected

- GIVEN persisted legacy company or period values that disagree with the canonical binding
- WHEN a protected command runs
- THEN the guard fails closed with an explanatory error and no protected code executes

#### Scenario: SC-CMD-002-C — Changing away and back does not bypass the guard

- GIVEN a canonical binding for an earlier company or fiscal period
- WHEN the selection changes away and then returns to the earlier value without a fresh explicit complete bind
- THEN the protected command remains rejected and the prior binding is not silently reused

#### Scenario: SC-CMD-003 — Continue advances one step

- GIVEN a mission with several prepared transitions
- WHEN /drenyra:continue is invoked
- THEN exactly one transition occurs and the status shows the new next authorized action

#### Scenario: SC-CMD-004 — Receipt verify valid path

- GIVEN a receipt signed by a current, trusted key
- WHEN /drenyra:receipt verify <id> runs
- THEN the command reports content-valid, signature-valid, signer-trusted, and in-currency results with the bound scope and executed target

#### Scenario: SC-CMD-005 — Receipt verify rejection paths

- GIVEN receipts that are tampered, unknown-signer, expired-key, and revoked-key
- WHEN /drenyra:receipt verify <id> runs for each
- THEN each is rejected with the corresponding reason and none is reported valid

#### Scenario: SC-CMD-006 — Resume recovery behavior

- GIVEN an UNKNOWN mission and a WAITING_FOR_EVIDENCE mission
- WHEN /drenyra:resume runs
- THEN the UNKNOWN mission is recovered via evidence-based decision and the wait mission is left untouched

#### Scenario: SC-CMD-007 — Revise a rejected mission

- GIVEN a mission the kernel moved to REJECTED at the approve phase
- WHEN /drenyra:continue runs on it
- THEN it is refused with guidance to run /drenyra:revise <id> and nothing is written
- WHEN /drenyra:revise <id> runs under the mission's scope
- THEN the kernel accepts REJECTED → REVISION_REQUESTED → QUEUED, the steps from bind-scope are PENDING, and the next /drenyra:continue moves the mission to RUNNING

#### Scenario: SC-CMD-008 — Decide a mission awaiting approval

- GIVEN a correction mission AWAITING_APPROVAL with a proposal, under a scope whose mode permits APPROVE
- WHEN /drenyra:approve <id> runs
- THEN the kernel accepts AWAITING_APPROVAL → APPROVED, the approve step is COMPLETED, and /drenyra:continue carries the mission to COMPLETED
- WHEN, instead, /drenyra:reject <id> <reason> runs
- THEN the kernel accepts AWAITING_APPROVAL → REJECTED, the rejection names the reason and the scope's actor, and /drenyra:revise <id> re-queues the mission
- WHEN the scope's mode is ANALYZE, or the mission is a monthly close and the command is approve
- THEN the command is refused and nothing is written

## Out of Scope

Command-line flags and argument parsing beyond the declared subcommands; any command that would mutate accounting state without an approved, receipted mission.
