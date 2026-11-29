# Changelog

> Fiscal convention: monetary values in the Drenyra ecosystem are BigInt cents; no float is ever used for money; version/sequence numbers are JSON integers, never floats.

All notable changes to Drenyra Shell will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to the version policy in [RELEASING.md](RELEASING.md).

## Unreleased — runtime pin → 0.4.1 (release event, pre-alpha)

### Added — decide a mission awaiting approval

- **`/drenyra:approve <mission-id>`** and **`/drenyra:reject <mission-id> <reason>`**
  let the operator decide an EDA mission in `AWAITING_APPROVAL` from Pi. Until
  now only another kernel client could, and Pi's local stores have none. Each
  sends the kernel's `approve` or `reject` command bound to the mission's
  proposal; the kernel owns the transition (REQ-CMD-012).
- The decider is the bound scope's actor. Both commands require the complete
  scope and a mode that permits the `APPROVE` family (`PREPARE` or higher), and
  fail closed, writing nothing, otherwise.
- `/drenyra:approve` refuses a monthly close and names `/drenyra:close
  <approverId>`, so the close's R2 gate is never bypassed. Rejecting is allowed
  for every intent.
- The kernel does not record the rejection, so Pi records its reason, decider,
  time, and proposal version on the mission. `/drenyra:revise` then re-queues
  it. No new receipt type: the kernel emits `APPROVAL_DECIDED`.
- `/drenyra:pending` points a non-close approval wait at both commands, and
  `/drenyra:palette` lists them.

### Fixed — continue after the kernel approves an EDA mission

- `/drenyra:continue` on a mission the kernel moved to `APPROVED` failed with
  `INVALID_TRANSITION: APPROVED -> AWAITING_APPROVAL`: the approve step was
  still in progress, so Pi proposed the approval again. It now records the
  approve phase as done (the kernel already decided it) and continues phase by
  phase to `COMPLETED` through the kernel's `APPROVED -> COMPLETED` edge.

### Fixed — the live workspace refreshes after commands

- Checked in a real Pi 1.6.0 session (RPC mode): the status entry and the
  checklist widget only refreshed on `session_start` and `agent_end`, so after
  `/drenyra:scope set` or `/drenyra:mission` they kept showing "scope
  incomplete" until the next agent run. The commands that bind the scope or
  change a mission now refresh the workspace when they finish. The refresh is
  best effort and never throws.

### Added — revise a rejected mission

- **`/drenyra:revise <mission-id>`** re-queues a mission the approver rejected.
  The kernel allows `REJECTED → REVISION_REQUESTED → QUEUED`; Pi proposes both
  edges through `MissionRuntime.apply` and the kernel validates them. The
  mission resumes at `bind-scope` with its blockers and proposal kept. It
  requires the complete scope and fails closed otherwise (REQ-CMD-011).
- **Behavior change.** Pi no longer treats `REJECTED` as terminal: the active
  mission lookups use the kernel's `isTerminal`. `/drenyra:continue`,
  `/drenyra:close`, and the chain runs refuse a rejected mission and name
  `/drenyra:revise <id>`, where a rejected close used to start a new mission.
  `/drenyra:status` and `/drenyra:pending` point at the same command, and
  `/drenyra:checklist` and the workspace widget show the rejected mission as
  the active one.
- **No receipt.** A revision is a lifecycle step like `/drenyra:continue`, not
  a fiscal mutation, so it emits the kernel's events and no new receipt type.
- A rejection comes from `/drenyra:reject` (see above) or from another client
  of the same kernel.

### Changed — runtime-dependency contract v0.3 (approved by the owner, 2026-11-28)

- **Rule 3** names the bundled package as the primary install route and the
  postinstall as a repair path, matching the packed-install fix below.
- **Rule 5** states where verification happens: at release
  (`verify-packed-install`), on use (`doctor` at activation, `/drenyra:doctor`,
  pre-flight), and on install only when install scripts run. It records that
  `doctor` checksums the entry artifact, not every file.
- **Rule 2** shows `node_modules/drenyra-ai`, the path `runtime/resolve.ts`
  already uses; the old `runtime/` tree was stale.
- Guarantees unchanged: exact pin, package-local, never `PATH`,
  checksum-verified, fail closed. `contracts/SHA256SUMS.json` updated through
  `verify-package-files --update`. The program lock facts still record the
  program-level `runtime-dependency@0.1` consumed contract; that program
  master version is outside this change.

### Fixed — the packed package installs with scripts blocked

- **Root cause.** npm 12 blocks install scripts by default (`allowScripts`),
  and Pi installs packages through `npm install … --prefix`. The postinstall
  that placed `drenyra-ai` never ran, `dist/` imports the runtime at load, and
  the installed extension failed with `ERR_MODULE_NOT_FOUND: Cannot find
  package 'drenyra-ai'`. `verify-packed-install` failed on `main` too.
- **Fix.** `drenyra-ai` moves from `devDependencies` to `dependencies` (still
  `file:./vendored/drenyra-ai-<v>.tgz`) and is listed in `bundleDependencies`.
  The packed tarball carries the runtime and its transitive packages, which
  install at `<package>/node_modules/drenyra-ai`: the package-local path
  `runtime/resolve.ts` already consults. `doctor` still verifies version and
  entry-artifact checksum and fails closed.
- **Postinstall.** It now runs `doctor` first and leaves a verified runtime
  alone; it reinstalls only a missing or failing one.
- **Gate.** `verify-packed-install` installs with `--ignore-scripts`, so it
  proves the no-scripts path on every npm version. It refuses to run when a
  `node_modules` above its temp dir could mask an undeclared dependency.
- **`typebox` peer.** The compiled extension imports `typebox` at load, and it
  used to arrive only as a side effect of the old postinstall reinstall. It is
  now a required `peerDependencies` entry (`"*"`), as Pi's package docs ask for
  host-provided packages: Pi maps it to its own copy, and a plain npm install
  fetches it.
- **Migration.** The package description no longer claims zero runtime
  dependencies: the pinned runtime is one, bundled. Pin bumps update the
  `dependencies` entry (`RELEASING.md` step 4). The `package-lock.json` alert
  mirror now lists the runtime and its transitive packages as production
  dependencies, so Dependabot treats their advisories as shipped.

### Added — operator workspace and period bench

- **`/drenyra:pending`** lists every open mission in the bound company and
  period with its status, phase, unresolved blockers, and the existing command
  that resolves its wait. Read-only; requires a complete scope.
- **`/drenyra:checklist`** shows the active mission's 13 EDA phases as a close
  checklist. Read-only; requires a complete scope.
- **`/drenyra:palette`** groups every command by method phase and puts the
  chosen one in the editor (pre-scope).
- **Live workspace.** With `ctx.ui`, the pending count renders as a status
  entry and the checklist as a widget, refreshed on `session_start` and
  `agent_end`. Missing UI, scope, or a corrupt store never throws.
- **`bun run bench:periods`** runs six fixture periods through the reconcile
  and verify parsers and checks, reports pass/fail, ms, and a score in basis
  points, and exits 1 on a wrong outcome.
- Terminal states for the pending view come from the kernel: `REJECTED` is
  pending (it can move to `REVISION_REQUESTED`). The active-mission lookup used
  by `/drenyra:status` and `/drenyra:checklist` still treats `REJECTED` as
  terminal; that divergence predates this change and is tracked as a follow-up.

### Security — a Dependabot alert source for the installed tree

- **Root cause.** GitHub's dependency graph cannot read `bun.lock`, and this
  repository had no `package-lock.json`. No transitive dependency was visible
  to Dependabot, so its 0 open alerts covered nothing.
- **Mirror.** `package-lock.json` is now generated from `bun.lock` by
  `bun run deps:mirror` (`scripts/sync-alert-mirror.mjs`, carried from
  arkelythex/drenyra-ai#165 and #167). It lists the same exact versions,
  including the vendored `drenyra-ai` tarball, whose version is read from the
  archive and whose integrity is verified. CI fails when the mirror is stale.
- **Advisories it revealed, now fixed.** In the development tree: `fast-uri`
  3.1.5 → 3.1.9 (10 advisories, 5 high, through the vendored runtime's `ajv`),
  `vite` 8.3.0 → 8.3.5 (6, 1 high), `source-map-js` 1.2.1 → 1.2.2 (1 high), and
  `vitest`/`@vitest/mocker` 5.0.1 → 5.0.5 (2 moderate).
  `npm audit --package-lock-only` now reports 0. A consumer's fresh install
  resolves its own versions, so the published package is unaffected.
- **Dependabot uses the `bun` ecosystem.** Version updates now edit
  `bun.lock`, which `bun install --frozen-lockfile` reads. A Dependabot PR still
  needs `bun run deps:mirror` before CI passes.

### Changed — runtime pin `drenyra-ai` 0.7.0 → 0.8.0 (release event)

- **Pin.** `runtime/pin.ts` `DEFAULT_PIN` = `drenyra-ai@0.8.0`. The vendored
  `vendored/drenyra-ai-0.8.0.tgz` (SHA-256 `e80ab35c…d546`) is the GitHub Release
  `v0.8.0` asset from a signed tag. It matches the npm `dist.integrity` byte for
  byte and carries SLSA v1 provenance. It verified against the release
  `checksums.txt` with zero failures. The entry artifact (`dist/cmd/cli.js`) is
  unchanged (`a40ba4c7…2f65`), so the lock-facts trust anchor does not move.
- **`propose_journal_entry` supplies the reference instant.** 0.8.0 requires `asOf`
  on every journal entry (arkelythex/drenyra-ai#162). The tool sets it from the
  harness clock at call time, ignores any `asOf` the agent sends, and does not
  expose it in its schema. An agent that could choose "now" could move it past any
  capture date. `JournalProposalRequest` gains `asOf`, which `proposeJournalEntry`
  forwards unchanged. Pi adds no clock check of its own.
- **Control mutation scoreboard: 23/25 → 24/25 (9200 → 9600 bps), 0/3 false
  alarms.** The kernel now kills `future-capture-date` (`future-evidence`). The
  corpus baseline fixes `asOf`, so the scoreboard never depends on the wall clock.
  The only survivor is `ruc-wrong-check-digit`, which is deferred upstream and
  already rejected by `runtime/context.ts`.
- **Migration note.** A proposal whose evidence was captured after the moment of
  the call is now rejected with `future-evidence`. Every other kernel verdict is
  unchanged.

### Changed — runtime pin `drenyra-ai` 0.6.0 → 0.7.0 (release event)

- **Pin.** `runtime/pin.ts` `DEFAULT_PIN` = `drenyra-ai@0.7.0`. The vendored
  `vendored/drenyra-ai-0.7.0.tgz` (SHA-256 `fe003fab…370e`) is the GitHub Release
  `v0.7.0` asset from a signed tag. It matches the npm `dist.integrity` byte for
  byte, carries SLSA v1 provenance, and was verified against the release
  `checksums.txt` with zero failures. The entry artifact (`dist/cmd/cli.js`) is
  unchanged from 0.6.0 (`a40ba4c7…2f65`), so the lock-facts trust anchor does not move.
- **Control mutation scoreboard: 18/25 → 23/25 (7200 → 9200 bps), 0/3 false
  alarms.** The kernel now kills `zero-amount`, `empty-account-code`,
  `empty-entry-id`, `no-evidence-items`, and `duplicate-evidence-ids`
  (arkelythex/drenyra-ai#131). The ratchet in `__tests__/control-mutation.test.ts`
  and `docs/evals/control-mutation.md` move in this release. Two survivors remain,
  deferred upstream on purpose: the RUC check digit (the Shell already rejects it
  before storing a scope) and a future `capturedAt` (the kernel reads no clock).
  No check was added in Pi.
- **Migration note — stricter kernel, no shape change.** `propose_journal_entry`
  now gets a rejection, where it used to get a recorded entry, for: a zero amount
  (`invalid-amount`), a blank account code (`invalid-account`), a missing or blank
  `entryId` (`invalid-entry-id`; the tool still defaults a missing id to `""`,
  which the kernel now refuses), an evidence artifact with no items
  (`missing-evidence`), or a repeated evidence item id (`INVALID_ITEM`). Every
  kernel entry point the Shell consumes keeps its shape, and the error codes are
  additive.

### Changed — runtime pin `drenyra-ai` 0.5.0 → 0.6.0 (release event)

- **Pin.** `runtime/pin.ts` `DEFAULT_PIN` = `drenyra-ai@0.6.0`. The vendored
  `vendored/drenyra-ai-0.6.0.tgz` (SHA-256 `fbd9e23b…9031`) is the GitHub Release
  `v0.6.0` asset, the npm artifact byte for byte, and was verified against the
  release `checksums.txt` with zero failures. The entry artifact
  (`dist/cmd/cli.js`) is unchanged from 0.5.0
  (`a40ba4c79024d95d46ef26b1586d2f76a0dbe88b1e16185881634268edb92f65`), so the
  lock-facts trust anchor does not move.
- **First pinned runtime with verifiable provenance.** 0.6.0 is the first
  drenyra-ai release published by its release workflow with npm Sigstore
  provenance (`npm audit signatures` verifies it). It ships no stale `dist/` files
  (arkelythex/drenyra-ai#126): 695 files, no nested tarball.
- **Migration note — contract impact: none.** 0.6.0 adds the `./agents` subpath and
  the `pe.renta-anual` skill card; every kernel entry point the Shell consumes keeps
  its shape.

### Changed — Drenyra Engram pin: snapshot → tagged `v0.9.0` (release event)

- **Pin.** `runtime/engram-pin.ts` `ENGRAM_PIN_BUILD` = `0.9.0`, replacing the
  untagged `0.2.1-SNAPSHOT-6a371a9`. The four vendored tarballs
  (linux/darwin × amd64/arm64, ~21 MB) are the GitHub Release `v0.9.0` assets.
  Each passed `sha256sum -c` against the release `checksums.txt` and
  `gh attestation verify` (SLSA provenance): this is the first Engram pin with
  verifiable provenance.
- **Migration note — consumed surface unchanged.** `engram_context` and
  `engram_search` keep their call shape. Verified through `spawnEngramClient`
  against the vendored release binary: healthy handshake, both reads
  `isError=false`. Upstream, the observation lifecycle moved from the 0.1 to the
  frozen 0.5 model, but that touches write paths the Shell never calls
  (`contracts/engram-dependency.md` rule 6).
- **One source of truth, now tested.** `__tests__/engram-pin.test.ts` asserts that
  the contract's checksum table, `ENGRAM_PIN_CHECKSUMS`, and the vendored bytes
  agree. Before this, only a code comment kept them aligned.

### Changed — runtime pin `drenyra-ai` 0.4.1 → 0.5.0 (release event)

- **Pin.** `runtime/pin.ts` `DEFAULT_PIN` = `drenyra-ai@0.5.0`, entry-artifact
  (`dist/cmd/cli.js`) checksum
  `a40ba4c79024d95d46ef26b1586d2f76a0dbe88b1e16185881634268edb92f65`. The vendored
  `vendored/drenyra-ai-0.5.0.tgz` (SHA-256 `3188ea01…a625`) is the GitHub Release
  `v0.5.0` asset. It was verified against that release's `checksums.txt` with zero
  failures, and it is the npm-published tarball byte for byte.
- **Migration note — contract impact: none.** The kernel entry points the Shell
  consumes (`missions`, `candidates`, `gates`, `receipts`, `journal`, `evidence`,
  `tenant`, `configurator`, `routing`) keep their shapes. 0.5.0 adds the
  bank-reconciliation and close-calculations engines, the monthly-close wiring, the
  authorization gate, and the audit log. The full suite passes unchanged apart from
  the pin assertions.
- **Control mutation scoreboard unchanged.** Against 0.5.0: 18/25 defects rejected
  (7200 bps), 0/3 false alarms, with the same seven survivors
  (arkelythex/drenyra-ai#123).
- **Known upstream defects of the 0.5.0 artifact.** It ships stale build files
  (`dist/drenyra-ai-0.4.0.tgz`, an unexported `dist/tenant/`) and has no Sigstore
  provenance (arkelythex/drenyra-ai#126). The compiled code matches the tag. The
  Shell's pin verifies the entry artifact and the vendored tarball, not provenance.

### Added

- **Control mutation suite (`bun run eval:controls`).** Mutation testing
  adapted to accounting. A synthetic journal proposal is mutated with 25 known
  bookkeeping defects and 3 valid variants, and the pinned kernel's verdicts are
  classified into a scoreboard in integer basis points. Against
  `drenyra-ai@0.4.1`: 18/25 defects rejected (7200 bps), 0/3 false alarms.
  The 7 survivors (zero amount, empty account code, no evidence items,
  duplicate evidence ids, future capture date, wrong RUC check digit, empty
  entry id) are kernel gaps reported upstream, never fixed in Pi. The suite
  only classifies verdicts, and `__tests__/control-mutation.test.ts` pins the
  scoreboard as a ratchet (REQ-CONF-009). The corpus is synthetic and not
  professional-validated. Background: `docs/research/2026-10-agentic-accounting-landscape.md`.

- **Institutional memory reaches the proposing agents.** `invoice-sire-agent`,
  `reconciliation-agent`, and `tax-controller-pe` now declare
  `drenyra_institutional_memory` (read-only `engram_search`), joining
  `journal-candidate-agent`. Each carries a role-adapted contract: a precedent
  may change what it proposes, never review depth or authority, and is never
  cited as sufficient evidence. `guardian-angel`, `anomaly-refuter`,
  `evidence-builder`, `close-controller`, `accounting-scout`, and
  `ledger-analyst` are excluded on purpose. A reviewer or refuter anchored by
  precedent stops being independent, memory is not evidence, and the rest
  propose nothing a precedent shapes. Because the tool is registered globally,
  `__tests__/agents.test.ts` now pins both sets and forbids any `accounting_*`
  or `engram_*` tool in any agent (REQ-ENG-005/006).

- **`books` operation mode (`/drenyra:mode`).** A reduced-capability session in
  which every tool call is denied unless its name is on a fixed allowlist
  (`read`, `grep`, `glob`, `list_fiscal_phases`, `verify_fiscal_phase`,
  `run_fiscal_lens`, `record_receipt`). `bash`, `write`, `edit`, and any tool the
  harness does not know — including an MCP or database client the host exposes —
  are blocked at the `tool_call` hook, with a reason naming the mode, the tool,
  and `/drenyra:mode open`. The mode is per-process state that starts `open`, so
  no existing session is restricted implicitly. The policy is a pure function
  (`lib/operation-mode.ts`, REQ-AUTH-010) tested independently of the extension.
  This constrains which tools exist for a session; it is not an authority level,
  a fiscal gate, or a replacement for the guards.

- `propose_journal_entry`, the first typed fiscal tool. It maps the bound canonical scope onto the pinned kernel's `validateTenantScope`, accepts evidence through `acceptEvidence`, and records the entry through `journal.record`, reporting the kernel's own verdict code when it refuses (`unbalanced`, `missing-evidence`, `invalid-ruc`, `MEMORY_SHAPED`, `INVALID_ITEM`). The wrapper (`lib/journal-proposal.ts`) does not sum, round, convert, balance-check, or validate anything; every verdict belongs to the kernel (REQ-AUTH-011).
- The entry is **recorded, never posted**. Posting issues a signed receipt and needs a `JournalReceiptIssuer`; the harness has none, because `lib/receipt-store.ts` speaks mission-receipt vocabulary (`previousStatus`/`newStatus`), not the journal's. This is the proposal half of the typed fiscal surface, not the whole of it: there is no `close_period` because `drenyra-ai/fiscal` exposes a candidate-ordering adapter rather than a close entry point.

### Documentation

- **`record_receipt` no longer calls itself the "RED (Receipt-Driven Execution)
  primitive".** Its label and description now say what it is: an unsigned
  receipt note, a log entry rather than proof, with the signed RDA path named
  (`ReceiptStore`, `/drenyra:receipt`). The tool name and behaviour are unchanged.
  Docs link the upstream issues: CDA formalization (drenyra-ai#124) and the seven
  kernel gaps (drenyra-ai#123). The journal proposal test fixtures now use a
  check-digit-valid RUC (`20123456786`). The old value is still used on purpose
  as the invalid example in the scope tests.

- **The Drenyra method replaces ODD in the README.** The product workflow is now
  presented as **EDA (Evidence-Driven Accounting)**, the name the kernel already
  uses for its 13 mission phases, next to **CDA (Control-Driven Accounting)**,
  which puts the control before the entry and mutation-tests the controls, and
  **RDA (Receipt-Driven Accounting)**: no receipt, no mutation. The full reference
  is `docs/method.md`. ODD stays as the way this repository is built
  (`AGENTS.md`). The workflow diagram is relabelled and renamed to
  `docs/diagrams/drenyra-eda-workflow.{light,dark}.svg`. The Ecosystem section
  now mirrors the Gentle AI shape (drenyra-ai, drenyra-shell, drenyra-engram,
  plus the Command Center) and no longer calls the shipped Engram integration
  "planned". CDA is Shell-defined until Drenyra AI formalizes it.

- **ODD for the books and focused accounting agents.** The README gains two
  "How it works" sections with light and dark diagrams under `docs/diagrams/`:
  Organic Driven Development mapped onto accounting work (scope, evidence,
  Core-decided materiality forking light work from durable missions, proposal,
  refutation, approval, and signed receipt), and the ten Shell agents grouped by
  authority ceiling with the Core and the professional as the only deciders.
  Every step links to the command, spec, or module that implements it.
  Both variants use only the canonical Dreamcoder OS tokens: Dreamcoder Light
  (Cocoa/Lúcuma) and Dreamcoder Dark (OLED canvas, indigo and lavender accents).

- **README and documentation quality pass.** The README is restructured around a
  hero, an explicit status section, per-topic sections that link to their deep
  document, collapsible detail, and a documentation index — following the
  structural quality of `gentle-shell`.
- **Two overstatements corrected.** The fiscal guards are now documented as
  development-hygiene guards with their exact trigger and scope
  (`extensions/fiscal-guard.ts:133`, `:171`, `:211`) instead of "broad-deny,
  narrow-allow tool permissions for fiscal actions", and `docs/intended-usage.md`
  no longer claims a signed receipt for every material action.
- **`record_receipt` disclosed as a known limitation.** The fail-open path
  (`extensions/fiscal-guard.ts:398-409`: `Date.now()` + `Math.random()` id,
  caller-supplied before/after state, `hash: ""` with a TODO) is documented next
  to the signed `ReceiptStore` path it does not replace.

### Changed

- **Renamed Drenyra Pi to Drenyra Shell** (product identity rename, mirroring
  the sibling `gentle-pi` → `gentle-shell` rename): package identity, runtime
  identifiers, docs, and branding assets renamed throughout.
  - `contracts/package-contract.md` and `contracts/runtime-dependency.md`
    bumped `v0.1` → `v0.2` (naming-only, no schema/field changes).
  - 8 branding assets renamed from `drenyra-pi-*` to `drenyra-shell-*`.
  - The on-disk host-id string in `lib/configurator.ts` intentionally
    **stays** `"drenyra-pi"` — it's a closed `HostName` union owned by the
    pinned external `drenyra-ai@0.4.1` kernel, not this package's call; not a
    bug, tracked as a future `drenyra-ai` release requirement.

### Added

- **Fiscal harness extraction complete** — the harness that lived in
  `drenyra-command-center/packages/pi` now ships from this repository, the
  single source of truth for the Drenyra Shell accounting harness:
  - Packaged skills: `lens-audit-trail`, `lens-ledger-integrity`,
    `lens-sunat-compliance`, `lens-tenant-isolation`, `ruc-scope`,
    `fiscal-compliance`, `fiscal-review`, `drenyra-sdd`, `drenyra-chained-pr`.
  - FSD lifecycle prompts (`fsd-init` … `fsd-archive`) plus `preflight.md` and
    the new `/drenyra:preflight` command (fail-closed scope + pinned-runtime
    check).
  - RED contract schemas under `contracts/` (receipt, evidence, mission,
    authority) with regenerated `SHA256SUMS.json`.
  - `extensions/fiscal-guard.ts`: the five fiscal tools
    (`verify_fiscal_phase`, `list_fiscal_phases`, `record_receipt`,
    `run_fiscal_lens`, `forecast_fiscal_review`), the `/drenyra:persona`
    command, and the money/SQL/RUC write guards — registered from the single
    `register.js` entrypoint. The money guard evaluates only introduced text
    (newText), never replaced oldText (false-positive fix).
  - `themes/fiscal-operator/fiscal-operator-light.json` and
    `themes/fiscal-operator/fiscal-operator-dark.json` (the two Pi themes declared in
    `package.json#pi.themes`); `typebox` added as a devDependency for tool schemas.
  - Verification: `verify:package` entry list extended for `fiscal-guard.js`;
    capability-manifest and program-lock-facts refreshed (703 tests, 44 files).

### Changed

- **Runtime pin bumped to `drenyra-ai@0.4.1`** (release event per
  `contracts/runtime-dependency.md` "Upgrade is explicit"; version stays
  pre-alpha per the current verification-only release posture):
  - Vendored tarball `vendored/drenyra-ai-0.4.1.tgz`; entry-artifact checksum
    `09df8d696204337a9b62ddd28c354b414b62e81924caaf68a50b61131d5b7600`
    (`dist/cmd/cli.js`), reconciled by `verify:package`.
  - v0.4.1 is a MINOR backward-compatible addition (released 2026-08-15):
    configurator host integration (PinnedComposition, PINNED_AI_COMPOSITION,
    drenyra-pi as the fourth managed host) and the routing preflight router
    (`routing/router.ts`, deterministic `route()` over the eight §5 axes). The
    fiscal-authority kernel surface Drenyra Shell consumes is unchanged — no
    breaking API change.
  - `runtime/pin.ts`, `contracts/runtime-dependency.md`,
    `contracts/package-contract.md`, `docs/architecture/program-lock-facts.json`
    updated to the new pin; doctor + conformance + full suite re-run.

### Added

- **SDD-040 adapter boundary slice** (Drenyra Shell is a replaceable RDA host):
  - `docs/architecture/rda-adapter-boundary-audit.md` — 10/10 boundary rules
    PASS with executable evidence (no Pi-local violation).
  - `__tests__/adapter-boundary-replacement.test.ts` + fixtures — harness
    replacement test: same mission through Drenyra Shell and an independent substitute
    host yields equivalent canonical authority projections (candidates, gates,
    receipts); five negative controls fail on any authority difference.
  - `docs/architecture/rda-adapter-boundary.md` — adapter contract
    (operator → prepare → call → present → human decision → verify receipt →
    project result), per-step ownership, fail-closed behaviors.
  - Master closure reference: `drenyra-ai` sdd-040-rda-v2 @ `c4d2b6a` (#42).

### Migration note

The pin change is a release event: re-run `/drenyra:doctor` and the
conformance suite after updating; consumers must install the vendored
`drenyra-ai-0.4.1.tgz` (exact pin + checksum). No breaking API change from the
0.2.0 kernel surface; the new configurator/routing modules are additions for
upcoming SDD-020/030 slices.

### Removed

- **The SDD workflow and its `openspec/` corpus are gone — ODD is the only
  delivery workflow.** The requirements corpus moved to `specs/` unchanged (one
  spec per capability, same `REQ-*` identifiers) and feature work is tracked in
  `odd/tasks/<feature>.md`.
  - Deleted `openspec/`: `config.yaml`, `README.md`, and the 128-file
    `changes/archive/`.
  - Deleted the `drenyra-sdd` packaged skill; the packaged skills are now the
    eleven foundation/operator skills under `skills/`.
  - The canonical current snapshot record moved from `openspec/config.yaml` to
    `docs/architecture/current-test-state.yaml`; `verify:capability`,
    `refresh:lock-facts`, and `compute-candidate-identity.mjs` read it there.
  - `program-lock-facts.json#/activeChanges` is now derived from the
    `odd/tasks/*.md` feature documents that still carry an unchecked task,
    instead of `openspec/changes/` folders.
  - `scripts/compute-candidate-identity.mjs` no longer normalizes an
    apply-progress section; only the current snapshot record and the generated
    lock facts are normalization-exempt.

### Changed

- **`specs/` is the living requirements baseline and `odd/tasks/` is the
  workflow.** `AGENTS.md` documents the ODD protocol — authorize, explore, size,
  track, implement test-first, close — plus the requirement-change rule: a
  changed requirement appends a verbatim log entry, rewrites only the affected
  requirement, and reopens only its linked task. No capability, command,
  contract, or behavior changed.

## 0.1.0 — 2026-09-12

### Changed

- **Package version is now `0.1.0`** (decision D2 of
  `openspec/changes/pi-recovery-release-readiness`). Both Pi-local produced
  contracts (`package-contract`, `runtime-dependency`) are frozen at v0.1, which
  is the point the version policy in [RELEASING.md](RELEASING.md) names for
  leaving `0.0.1-prealpha.x`. The version is carried by `package.json#/version`,
  `capability-manifest.yaml#/repository/version`, the generated
  `docs/architecture/program-lock-facts.json#/packageVersion`, and the two
  harness-version constants (`extensions/register.ts` `DRENYRA_PI_VERSION` and
  `extensions/fiscal-guard.ts` `FISCAL_GUARD_VERSION`); a new guard
  (`__tests__/harness-version.test.ts`) couples those two constants to
  `package.json#/version` so the drift cannot recur silently. The derived lock
  facts were regenerated through the sanctioned generator
  (`bun run refresh:lock-facts`), never hand-edited.
- **Publication remains off.** This entry records a version bump and the release
  readiness around it — **not** a published artifact. Nothing was published to
  any registry: there is no `publishConfig`, no publish step or job, and the
  roadmap's npm item stays unchecked.

### Notes

- This entry **supersedes** the earlier "verification-only release posture,
  version stays pre-alpha" note in the `## Unreleased` section above. That
  reasoning is the one D2 overrode: both produced contracts are frozen at v0.1,
  so `RELEASING.md`'s own policy names `0.1.0`.

## 0.0.1-prealpha.1 — 2026-08-01

### Added

- Repository identity scaffolding: README, LICENSE, SECURITY, CONTRIBUTING, CODEOWNERS, architecture and roadmap docs.
- Draft contract index (`contracts/`):
  - `package-contract` — install surface and provided capabilities.
  - `runtime-dependency` — pinned, verified, package-local Drenyra AI runtime strategy.
- **PR 1 — Pinned runtime verification core:**
  - `runtime/` — pin, package-local resolution (never PATH), checksum, fail-closed doctor, status.
  - Pi extension registration (`extensions/register.ts`) against the gentle-shell model.
  - CLI-exposed doctor/status machinery; fail-closed matrix tests (30 tests).
- **Release hardening:**
  - Build to `dist/` (tsc, NodeNext, declarations), `engines >= 22`, complete `files` manifest, `pi` manifest pointing at `dist/extensions`, optional Pi peer dependency, subpath `exports`.
  - Private Drenyra AI installer (`runtime/installer.ts` + postinstall wrapper).
  - **End-to-end install vertical:** the postinstall now installs the pinned
    `drenyra-ai@0.2.0` from its **GitHub Release tarball URL** (`installUrlFor`,
    `npm install <tarball>` — the registry is not used until drenyra-ai publishes)
    and verifies with doctor; the packed-install test proves the full chain
    (pack → install → postinstall → runtime verified). Extension registration
    tested against a structural Pi API (39 tests total).
  - **Company + period context vertical:** `runtime/context.ts` (RUC via SUNAT
    Módulo 11 checksum — ported from Drenyra; verified against known-valid RUCs —
    plus YYYYMM period validation) with an atomic JSON scope store; extension
    commands `/drenyra:company`, `/drenyra:period`, `/drenyra:context` wired and
    tested (51 tests total).
  - **Monthly-close RDA chain:** `chains/monthly-close.ts` runs a
    monthly-close mission through the pinned Drenyra AI runtime (in-memory
    stores, protocol-legal transitions), enforces the **R2 approval gate**
    (explicit single approver — never automatic), and produces a **signed
    receipt** as the immutable close proof. `/drenyra:close <approverId>`
    command wired; fail-closed without scope or approver (54 tests total).
  - **Pin released:** `DEFAULT_PIN` points at `drenyra-ai@0.2.0` (git tag `v0.2.0`, entry-artifact checksum `e4e81914…`; all six contracts frozen — mission-protocol, candidate, receipt, gate, ledger, recovery). `doctor` fail-closed verification is live against the released artifact.
  - `verify:package` + `verify-packed-install` (pack → install → extension factory loads under Node) + prepack/prepublishOnly gates + CI package job.
  - Placeholder asset dirs (assets/, prompts/, skills/, agents/, chains/, themes/) per the README layout.

    ### Notes

    - The DEFAULT_PIN is **`released`**: `drenyra-ai@0.2.0` (git tag `v0.2.0`) is pinned with the
      entry-artifact checksum `e4e81914…`, the vendored tarball ships in `vendored/`, and the
      postinstall installs it package-local and verifies it with doctor (the GitHub Release URL
      remains the fallback install source). The `pending-release` path is exercised only in tests.
    - Pre-alpha: nothing is production-ready; contracts are not frozen.
    - Version policy: `0.0.1-prealpha.x` until the first frozen contract, then `0.1.0`.
