# Feature: runtime-dependency-contract-v0.3

**Objective:** bring the frozen `contracts/runtime-dependency.md` in line with the bundled runtime (packed-install-runtime-resolution) through the contract regime: version bump, migration note, owner approval.
**Branch:** `docs/runtime-dependency-contract-v0.3` (stacked on `fix/packed-install-runtime-resolution`) · **Runner:** `vitest` (`bun run test`)
**Risk:** item 3 (frozen contract). AGENTS rule 6: needs the owner's explicit approval before merge.

## Specs

- **S1** — Owner: "yes continue", accepting "¿Querés que prepare la aclaración del contrato `runtime-dependency` (subida de versión + nota de migración) para que la revises?". The change is prepared for review; approval of the contract text itself is the owner's.
- **S2** — v0.3: rule 2 tree shows `node_modules/drenyra-ai`; rule 3 bundled (primary) + postinstall (repair); rule 5 verification at release, on use, and on install when scripts run, plus the entry-artifact limit; reference implementation rows for bundling, repair, release proof; migration note.
- **S3** — `contracts/README.md` index shows 0.3; `contracts/SHA256SUMS.json` updated only through `verify-package-files --update`; CHANGELOG entry.

## Tasks

- [x] **T1** — Contract text, index, checksums, CHANGELOG. *(S2, S3)* · inline — `edb5e07`
- [ ] **T2** — Owner approval of the v0.3 text. *(S1)* · human decision

## Log

### L1 — 2026-11-28 — request (verbatim)

> yes continue

### L2 — 2026-11-28 — proposal it accepts (verbatim)

> ¿Querés que prepare la aclaración del contrato `runtime-dependency` (subida de versión + nota de migración) para que la revises?
