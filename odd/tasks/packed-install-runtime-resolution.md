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

- [ ] **T1** — Installer skips a reinstall when the runtime verifies; RED then GREEN. *(S4)* · inline
- [ ] **T2** — Bundle the runtime, verifier with `--ignore-scripts`, lock and mirror. *(S2, S3)* · inline
- [ ] **T3** — Docs, CHANGELOG, independent verification, lock facts. *(S5)* · inline + verifier

## Log

### L1 — 2026-11-28 — request (verbatim)

> yes continue

### L2 — 2026-11-28 — proposal it accepts (verbatim)

> ¿Arranco con el arreglo del packed install?

### L3 — 2026-11-28 — root cause

- `npm install` of the packed tarball (npm 12.2.3, Node 26.13.1): `npm warn install-scripts 1 package had install scripts blocked because they are not covered by allowScripts: drenyra-shell@0.1.0 (postinstall: …)`. Without `--prefix` and with an open stdin, the install hangs.
- Pi 1.1.0 installs packages with `npm install <specs> --prefix <root>` (`core/package-manager.js`), so `pi install npm:drenyra-shell` hits the same block.
- Trial: with `bundleDependencies` the tarball carries `node_modules/drenyra-ai` plus its 20 transitive packages (ajv, pg, …). `npm install --ignore-scripts` of that tarball: extension factory `function`, `doctor` `verified []`.
