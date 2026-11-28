# Feature: packed-install-runtime-resolution

**Objective:** an installed `drenyra-shell` loads and verifies its pinned runtime even when the package manager blocks install scripts (npm 12 by default, `pi install` on npm 12, `--ignore-scripts`). Today the extension fails to load: `ERR_MODULE_NOT_FOUND: Cannot find package 'drenyra-ai'`.
**Branch:** `fix/packed-install-runtime-resolution` · **Delivery:** `ask-on-risk` · **Runner:** `vitest` (`bun run test`)
**Gates:** `typecheck`, `test`, `verify:style`, `verify:capability`, `verify:package`, `verify-packed-install`, `deps:mirror` freshness, `refresh:lock-facts --check`.
**Risk:** items 3 and 5 (published package shape, install path, runtime pin delivery). Gets an independent verifier.

## Specs

- **S1** — Owner: "yes continue", accepting the proposal "¿Arranco con el arreglo del packed install?". Root cause (L3): the postinstall that places the pinned runtime is blocked by npm 12's `allowScripts` default, and `dist/` imports `drenyra-ai` at module load.
- **S2** — The pinned runtime ships inside the package: `drenyra-ai` moves from `devDependencies` to `dependencies` (`file:./vendored/drenyra-ai-<v>.tgz`) and is listed in `bundleDependencies`. It installs at `<package>/node_modules/drenyra-ai`, the package-local path `runtime/resolve.ts` already consults. The vendored tarball stays the single source; `doctor` still verifies version and entry-artifact checksum and fails closed.
- **S3** — An install with scripts blocked loads the extension factory and `doctor` reports `verified`. `verify-packed-install` installs with `--ignore-scripts` so the gate proves this path on every npm version, then still runs the compiled postinstall artifact directly.
- **S4** — The postinstall stays as a repair path: when the package-local runtime already verifies, it reports success without reinstalling; when it is missing or fails verification, it installs from the vendored tarball (or the release URL) and verifies, as before.
- **S5** — Docs and records follow: `package.json` description, `RELEASING.md` pin bump step, README install notes, CHANGELOG, `bun.lock` and the `package-lock.json` alert mirror.

## Tasks

- [x] **T1** — Installer skips a reinstall when the runtime verifies; RED then GREEN. *(S4)* · inline — `7a758b4`
- [x] **T2** — Bundle the runtime, verifier with `--ignore-scripts`, lock and mirror. *(S2, S3)* · inline — `4f4848e`
- [x] **T3** — Docs, CHANGELOG, independent verification, its corrections and probes, lock facts. *(S5)* · inline + verifier — see the close commits

## Log

### L1 — 2026-11-28 — request (verbatim)

> yes continue

### L2 — 2026-11-28 — proposal it accepts (verbatim)

> ¿Arranco con el arreglo del packed install?

### L3 — 2026-11-28 — root cause

- `npm install` of the packed tarball (npm 12.2.3, Node 26.13.1): `npm warn install-scripts 1 package had install scripts blocked because they are not covered by allowScripts: drenyra-shell@0.1.0 (postinstall: …)`. Without `--prefix` and with an open stdin, the install hangs.
- Pi 1.1.0 installs packages with `npm install <specs> --prefix <root>` (`core/package-manager.js`), so `pi install npm:drenyra-shell` hits the same block.
- Trial: with `bundleDependencies` the tarball carries `node_modules/drenyra-ai` plus its 20 transitive packages (ajv, pg, …). `npm install --ignore-scripts` of that tarball: extension factory `function`, `doctor` `verified []`.

### L4 — 2026-11-28 — independent verification (verdict per S#)

- S1–S4 pass. Reproduced the baseline failure at `65aeeb3`; with the change, factory `function` and doctor `verified []` under npm 12 defaults and `--ignore-scripts`. Tamper of the entry artifact → `checksum-mismatch`. With scripts approved (`npm install-scripts approve drenyra-shell` + `npm rebuild`) the postinstall prints "already present package-local and verified".
- S5 partial → corrected in one batch: `.github/workflows/ci.yml` comment, `specs/release-readiness/spec.md` REQ-REL-005 (field path `#/dependencies/drenyra-ai`), `__tests__/extension.test.ts` comment, `docs/architecture/rda-adapter-boundary-audit.md` wording. Recheck: `grep devDependency` over those files → 0.
- Probes adopted: a package-shape test (`dependencies` = vendored tarball, `bundleDependencies` = `["drenyra-ai"]`, no devDependency; fails on the baseline manifest), and two `verify-packed-install` checks: doctor on the installed package must return `verified`, and the bundled runtime must be byte-identical to the vendored tarball (695 files). This closes the advisory that the bundle came from the packer's `node_modules` unchecked.
- Not verified: a successful online repair by the postinstall after a tamper (offline it fails closed with `ENOTCACHED`; pre-existing network need).
- Open human decision (AGENTS rule 6): `contracts/runtime-dependency.md` rule 3 names the installer + postinstall as the install route and rule 5 promises "verification on install". The runtime now arrives bundled and is verified by doctor at use, not at install, when scripts are blocked. The contract was not edited; clarifying it needs a version bump and the owner's approval.
- Advisory kept: doctor hashes only the entry artifact (pre-existing). A tamper elsewhere in an already-installed runtime is not detected at runtime; the packed-install gate now proves the shipped bytes.

### L5 — 2026-11-28 — gates

`typecheck` clean; `test` 924/924; `verify:style`, `verify:capability`, `sync-alert-mirror --check` OK; `verify-packed-install` OK (manifest, factory, postinstall, doctor, bundle identity); `refresh:lock-facts --check` current before the close commit.

### L6 — 2026-11-28 — CI failure on PR #117, reopened and fixed under S3

- CI `package` job: `Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'typebox' imported from …/node_modules/drenyra-shell/dist/extensions/register.js`, then `packed extension factory did not resolve under Node`.
- Root cause: `typebox` is imported by shipped code but was only a devDependency. Before this feature the postinstall reinstall walked the package's devDependency tree and installed it as a side effect; T1 skips that reinstall. Locally the gate passed because `~/node_modules/typebox` sits above `TMPDIR=~/.tmp`, so Node resolved it up the tree.
- Fix: `typebox` is a required `peerDependencies` entry with `"*"`, as Pi `docs/packages.md` asks for host-provided packages (Pi aliases `typebox` in its extension loader). npm installs required peers, so the bare-Node load works. A package-shape test pins it (RED observed). The gate now refuses to run when a `node_modules` sits above its temp dir.
- Gates: `typecheck` clean; `test` 925/925; `TMPDIR=/tmp node scripts/verify-packed-install.mjs` OK (factory resolves); with the default `TMPDIR` the gate refuses with the masking message.
