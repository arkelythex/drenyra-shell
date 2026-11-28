# Contract: runtime-dependency

> Version: v0.3 · Status: frozen · Applies to: Drenyra Shell ↔ Drenyra AI.

This contract defines how Drenyra Shell consumes the Drenyra AI runtime. It follows the Gentle Shell ↔ Gentle AI pattern: **exact, verified, package-local** — never an ambient binary.

## Rules

1. **Pinned exact version.** The Drenyra AI version is fixed in the Drenyra Shell package manifest (or a lockfile). Range pins are not allowed for fiscal operations.

2. **Package-local install.** The runtime lives inside Drenyra Shell's own package tree:

   ```text
   drenyra-shell/
   └── node_modules/
       └── drenyra-ai          (the exact pinned version, bundled)
   ```

   The resolver consults `<packageRoot>/runtime/drenyra-ai` first (an explicit
   local override) and then `<packageRoot>/node_modules/drenyra-ai`; nothing
   else.

3. **Install source.** The package ships a **vendored tarball** of the exact
   pinned version at `vendored/drenyra-ai-<version>.tgz`. It is the single
   source of the runtime's bytes, and it reaches the consumer by two routes:
   - **Bundled (primary).** `package.json` declares `drenyra-ai` as a
     dependency on that tarball and lists it in `bundleDependencies`, so the
     published package carries the runtime and its dependencies. The runtime
     arrives with the package even when the package manager blocks install
     scripts (npm 12's default, and how Pi installs packages).
   - **Postinstall (repair).** When install scripts run, the installer
     (`runtime/installer.ts` + postinstall) first verifies the package-local
     runtime and leaves it alone when it verifies. When it is missing or fails
     verification, the installer reinstalls from the vendored tarball, or from
     the **GitHub Release tarball URL**
     (`https://github.com/arkelythex/drenyra-ai/releases/download/v<version>/drenyra-ai-<version>.tgz`,
     via `installUrlFor`) when no vendored tarball is present, and verifies
     again.

   When drenyra-ai reaches the registry, the dependency becomes a plain
   `drenyra-ai@<version>`; the pin contract is unchanged.

4. **Never `PATH`.** Ambient `drenyra-ai` binaries are not trusted. All commands, chains, and subagents resolve the pinned runtime explicitly.

5. **Verification at release, on use, and on install when scripts run.**
   - **Release.** Before publishing, `verify-packed-install` installs the
     packed package with install scripts ignored and proves that the bundled
     runtime is byte-identical to the vendored tarball and that `doctor`
     reports it `verified`.
   - **Use.** `doctor` runs at activation (startup panel), on
     `/drenyra:doctor`, and in the pre-flight: the checksum of the runtime's
     entry artifact matches the pin and the version matches exactly.
   - **Install.** When the package manager runs install scripts, the
     postinstall verifies too (rule 3). Install-time verification is not
     guaranteed, because a package manager may block scripts.
   - If verification fails → harness refuses fiscal operations (fail closed).
   - Known limit: `doctor` checksums the entry artifact, not every file of the
     installed runtime.

6. **Upgrade is explicit.** Changing the pin is a release of Drenyra Shell itself, with:
   - a changelog entry,
   - a migration note describing contract impact,
   - re-run of `doctor` and conformance tests.

7. **Single source of truth.** The pinned runtime's contracts (`mission-protocol`, `candidate`, `receipt`, `gate` from `arkelythex/drenyra-ai/contracts`) are authoritative. Drenyra Shell never forks or redefines them.

## Verification procedure (reference)

```text
1. Read pin: drenyra-ai@<exact.version>
2. Resolve package-local runtime path
3. Verify checksum against published artifact
4. Run: drenyra-ai doctor --expect-version <exact.version>
5. Run conformance vectors for the pinned version
6. Report status to the startup panel; fail closed on any mismatch
```

## What this protects against

- Drift: a newer/older Drenyra AI silently changing fiscal behavior.
- Ambiguity: two runtimes on the machine; results depending on `PATH`.
- Tampering: a replaced binary producing unreceipted or forged results.
- Unreviewed upgrades: a runtime change landing without a migration note.

## Reference implementation

The first verifiable vertical of the pinned-runtime core lives in this package:

| Contract rule | Implementation |
| --- | --- |
| Pinned exact version | `runtime/pin.ts` — `RuntimePin`, `createPin` (validates exact semver, hex checksum, state) and `DEFAULT_PIN` (package `drenyra-ai`, version `0.8.0`, state `released`; `checksumSha256` `a40ba4c79024d95d46ef26b1586d2f76a0dbe88b1e16185881634268edb92f65` — SHA-256 of the release entry artifact `dist/cmd/cli.js`, per `runtime/doctor.ts`; v0.8.0 MINOR addition over v0.5.0: the `./agents` subpath, the `pe.renta-anual` skill card, and clean release builds with Sigstore provenance; the reconciliation and close-calculation engines arrived in v0.5.0, and the configurator host integration and the routing preflight router `routing/router.ts` that Pi's routing adapter consumes arrived in v0.4.1) |
| Bundled install source | `package.json` — `dependencies.drenyra-ai` = `file:./vendored/drenyra-ai-<version>.tgz` and `bundleDependencies: ["drenyra-ai"]`; pinned by `__tests__/extension.test.ts` |
| Postinstall repair | `runtime/installer.ts` — `runInstaller` verifies first and reinstalls only a missing or failing runtime; `__tests__/installer.test.ts` |
| Release proof | `scripts/verify-packed-install.mjs` — `--ignore-scripts` install, extension factory resolves, `doctor` on the installed package, bundled runtime byte-identical to the vendored tarball |
| Package-local install / never PATH | `runtime/resolve.ts` — `resolvePackageLocal` consults only `<packageRoot>/runtime/<package>` then `<packageRoot>/node_modules/<package>`; never PATH, `which`, or env |
| Checksum verification | `runtime/checksum.ts` — `sha256File` (lowercase hex sha256, streamed via `node:crypto`); `runtime/doctor.ts` checksums the resolved runtime's entry artifact |
| Doctor fail-closed | `runtime/doctor.ts` — verdicts `verified`, `missing`, `pending-release`, `version-mismatch`, `checksum-mismatch`; a `pending-release` pin is never `verified` |
| Status / startup panel | `runtime/status.ts` — human + machine status reusing `doctor`; `extensions/register.ts` registers `/drenyra:status` and `/drenyra:doctor` |

Conformance tests: `__tests__/doctor.test.ts` (fail-closed matrix with fixture runtimes in the temp dir), `__tests__/resolve.test.ts` (package-locality incl. PATH immunity), `__tests__/pin.test.ts`, `__tests__/status.test.ts`.

## Conformance

Tests cover: pin resolution, checksum mismatch → fail closed, version mismatch → fail closed, package-locality (runtime not found on `PATH` still works), and explicit upgrade flow.

## Migration notes

- v0.2 (2026-09-21): Project renamed from Drenyra Pi to Drenyra Shell (drenyra-pi → drenyra-shell). No schema or field changes — this is a naming-only update. See CHANGELOG.md.
- v0.3 (2026-11-28): The runtime is bundled with the package (rule 3) because npm 12 blocks install scripts by default and Pi installs through npm; the postinstall becomes a repair path. Rule 5 now names where verification happens (release, use, and install only when scripts run) and states the entry-artifact limit. Rule 2's tree now shows `node_modules/`, matching `runtime/resolve.ts`. The guarantees are unchanged: exact pin, package-local, never `PATH`, checksum-verified, fail closed. Consumer action: none for users; a pin bump updates the `dependencies` entry (`RELEASING.md` step 4). See CHANGELOG.md and `odd/tasks/packed-install-runtime-resolution.md`.
