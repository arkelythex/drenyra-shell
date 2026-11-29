# Operator workspace — see what the harness left for you

A bare terminal answers "what is waiting on me?" only with scrollback. The operator workspace answers it directly: which missions wait on a human in this company and period, where the close stands, and every command one keystroke away. It also ships a period bench that measures the chains against known outcomes.

Everything here is **read-only and authorizes nothing** (AGENTS.md rule 1). Each view reads the durable mission snapshots under `.local/missions/` and points at the existing command that resolves a wait. It never runs that command for you.

## Quick path

1. Bind the scope: `/drenyra:scope set …` (all 10 elements).
2. `/drenyra:pending` lists what waits on a human.
3. `/drenyra:checklist` shows the active mission's 13 EDA phases.
4. `/drenyra:palette` finds any command; pick one and it lands in the editor.

## Commands

| Command | Scope | What it shows |
| --- | --- | --- |
| `/drenyra:pending` | requires a complete scope | Every open mission in the bound company and period: status, current phase, unresolved blockers, progress, and the action it waits for |
| `/drenyra:checklist` | requires a complete scope | The active mission's 13 EDA phases, each marked `[x]` done, `[>]` current, `[!]` failed, `[-]` skipped, or `[ ]` pending |
| `/drenyra:palette` | pre-scope | Every `/drenyra:*` command grouped as Setup, EDA · missions, RDA · chains and receipts, and Diagnostics |

`/drenyra:pending` and `/drenyra:checklist` print a human summary followed by machine JSON, like every command (REQ-CMD-008). Without a complete scope they fail closed and write nothing.

There is no CDA group in the palette. CDA has no chain yet ([method](method.md#cda--control-driven-accounting)), and the palette does not invent one.

## What "pending" means

A mission is pending while the pinned kernel says it is not terminal. The kernel's terminal states are `COMPLETED` and `FAILED`. A `REJECTED` mission can still move to `REVISION_REQUESTED`, so it shows as pending a human until `/drenyra:revise <id>` re-queues it.

| Wait (from the kernel) | Action the view points to |
| --- | --- |
| `APPROVAL` | A monthly close is approved with `/drenyra:close <approverId>`, which evaluates its R2 gate; any other mission is approved with `/drenyra:approve <id>` or rejected with `/drenyra:reject <id> <reason>` |
| `EVIDENCE` | Attach evidence with `/drenyra:evidence`, then `/drenyra:continue <id>` |
| `POLICY_GATE` | Review the blockers. The harness never overrides a gate |
| none, `BLOCKED` | Review the blockers |
| none, `REJECTED` | `/drenyra:revise <id>` re-queues it through the kernel; `/drenyra:continue` refuses it until then |
| none, `REVISION_REQUESTED` | An interrupted revision: finish it with `/drenyra:revise <id>` |
| none, runnable | `/drenyra:continue <id>` |

## Live workspace

When the Pi host exposes `ctx.ui`, the workspace refreshes on `session_start`, after every agent run (`agent_end`), and right after a command that binds the scope or changes a mission (`/drenyra:company`, `period`, `scope`, `mission`, `continue`, `revise`, `resume`, `close`, `evidence`, `verify`, `reconcile`). Pi has no "after command" event, so those commands refresh it themselves:

- **Status entry** `drenyra-pending`: `drenyra: 2 pending · 1 approval · 1 evidence`, or `drenyra: nothing pending`.
- **Widget** `drenyra-close` above the editor: the active mission's checklist.

The refresh is best effort. A host without `ctx.ui` gets nothing and loses nothing. An incomplete scope shows `drenyra: scope incomplete` and clears the widget. A corrupt store shows `drenyra: workspace unavailable`. None of these throw into Pi or block a command.

## Period bench

```bash
bun run bench:periods          # scoreboard
bun run bench:periods --json   # machine report
```

Each file in `bench/periods/` is one fiscal period with a known correct outcome. The bench runs the chains' own parsers and deterministic checks (`parseReconcileManifest`, `computeReconcileDifferences`, `parseVerifyInput`, and the normalization, ledger-equation, and reconciliation checks) and compares the results.

| Period | What a correct run must find |
| --- | --- |
| `01-balanced-month` | No discrepancy; verify passes |
| `02-bank-fee-not-booked` | An unbooked S/ 25.00 bank fee; reconciliation fails |
| `03-transposed-amount` | S/ 1,180.00 keyed as S/ 118.00; only reconciliation catches it |
| `04-igv-leg-missing` | A sale without its 18% IGV leg; the ledger equation fails |
| `05-deposit-in-transit` | A booked deposit not yet on the statement |
| `06-float-money-rejected` | Float money rejected at the boundary (rule 4) |

The bench exits 1 when any period's outcome is wrong. Money travels as integer cents; elapsed time and the score (basis points) are JSON integers.

**Scope, honestly:** the bench measures the stages that compute numbers. The stateful stages (evidence graph, scope binding, receipt binding) need durable stores and are covered by the chain tests in `chains/__tests__/`. To add a period, drop a JSON file in `bench/periods/` with `reconcile` and/or `verify` blocks, each holding a `manifest` and an `expected` result.

## Where the code lives

| File | Role |
| --- | --- |
| `lib/operator-workspace.ts` | Pending view and checklist projections |
| `extensions/operator-workspace.ts` | Commands, palette, and the live refresh (thin handlers) |
| `lib/period-bench.ts`, `scripts/bench-periods.ts` | Bench runner and CLI |
| `bench/periods/*.json` | Fixture periods |
