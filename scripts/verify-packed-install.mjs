/**
 * drenyra-shell packed-install verification.
 *
 * Proves the PUBLISHED artifact works, not just the source tree:
 *   1. npm pack → produces the .tgz exactly as npm would publish it
 *   2. npm installs the .tgz into a clean temp dir with install scripts
 *      ignored (npm 12 and Pi block them by default); the pinned runtime must
 *      arrive bundled, not through the postinstall
 *   3. the installed package.json carries the pi manifest with the extension
 *      entrypoint pointing at ./dist/extensions
 *   4. the installed extension factory resolves under plain Node and
 *      default-exports a function
 *   5. the installed postinstall artifact runs cleanly under Node and finds
 *      the bundled runtime already verified
 *
 * This is the test that catches "source works, packaged artifact broken"
 * regressions (missing files, wrong manifest wiring, unresolved imports).
 *
 * Fiscal convention: monetary values in the Drenyra ecosystem are BigInt cents;
 * no float is ever used for money; version/checksum/exit codes are JSON integers
 * or hex strings, never floats.
 */

import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
// The repository's own manifest is an input to this gate. A missing or
// malformed one is a named failure rather than an unhandled throw, so the
// reader learns what broke instead of reading a stack trace.
let pkg;
try {
  pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
} catch (error) {
  console.error("verify-packed-install: FAILED");
  console.error(
    `  - repository package.json is missing or malformed: ${error.message}`,
  );
  process.exit(1);
}
// The build has already run when this script executes, so the compiled pin is
// readable; its state decides what the postinstall must print.
const { DEFAULT_PIN, RUNTIME_VERSION } = await import(
  pathToFileURL(join(root, "dist", "runtime", "pin.js")).href
);
const tgzName = `drenyra-shell-${pkg.version}.tgz`;
const work = mkdtempSync(join(tmpdir(), "drenyra-shell-pack-"));
const installDir = mkdtempSync(join(tmpdir(), "drenyra-shell-install-"));
const failures = [];

// Node resolves bare imports up the directory tree, so a node_modules above
// the install dir (for example ~/node_modules when TMPDIR is under $HOME)
// would satisfy a dependency the package forgot to declare. Refuse to run
// rather than report a pass that a clean consumer would not get.
for (let dir = dirname(installDir); ; dir = dirname(dir)) {
  if (existsSync(join(dir, "node_modules"))) {
    console.error(
      `verify-packed-install: ${join(dir, "node_modules")} sits above the install dir and ` +
        "would mask undeclared dependencies. Rerun with TMPDIR pointing outside it (for example TMPDIR=/tmp).",
    );
    rmSync(work, { recursive: true, force: true });
    rmSync(installDir, { recursive: true, force: true });
    process.exit(1);
  }
  if (dirname(dir) === dir) break;
}

try {
  console.log("pack: npm pack");
  execSync(`npm pack --pack-destination ${work}`, {
    cwd: root,
    stdio: "inherit",
  });

  // --ignore-scripts on purpose: npm 12 blocks install scripts by default and
  // Pi installs packages through npm, so the extension must load with the
  // postinstall never run. The bundled runtime (bundleDependencies) is what
  // makes that work; check (c) still runs the postinstall artifact directly.
  console.log("install: npm install --no-save --ignore-scripts the tgz into a clean dir");
  try {
    execSync(
      `npm install --no-save --no-package-lock --ignore-scripts --prefix ${installDir} ${join(work, tgzName)}`,
      { cwd: root, stdio: "pipe" },
    );
  } catch (error) {
    failures.push(
      "npm install of the packed tgz failed (postinstall or dependency error)",
    );
    // npm's own diagnostics are the only way to tell a postinstall failure
    // from a dependency error or a registry problem. The captured streams are
    // surfaced verbatim, because a gate that reports a cause it cannot name
    // sends the reader chasing its own consequence instead.
    for (const stream of [error?.stdout, error?.stderr]) {
      const text = stream ? stream.toString().trim() : "";
      if (text) console.error(text);
    }
  }

  // (a) the pi manifest is present in the INSTALLED package.json.
  const installedPkgPath = join(
    installDir,
    "node_modules",
    "drenyra-shell",
    "package.json",
  );
  try {
    const installedPkg = JSON.parse(readFileSync(installedPkgPath, "utf8"));
    if (
      !installedPkg.pi ||
      !Array.isArray(installedPkg.pi.extensions) ||
      !installedPkg.pi.extensions.some((e) => e.startsWith("./dist/extensions"))
    ) {
      failures.push(
        "installed package.json lacks a pi.extensions entry under ./dist/extensions",
      );
    } else {
      console.log(
        "packed-install: pi manifest present with a ./dist/extensions entry — OK",
      );
    }
  } catch {
    failures.push("installed package.json not readable");
  }

  // (b) the extension factory resolves under plain Node and default-exports a
  // function.
  const extPath = join(
    installDir,
    "node_modules",
    "drenyra-shell",
    "dist",
    "extensions",
    "register.js",
  );
  try {
    const probe = `node -e "import('file://${extPath}').then(m => { if (typeof m.default !== 'function') process.exit(1); console.log('packed-install: extension factory resolves — OK'); }).catch(e => { console.error(e); process.exit(1); })"`;
    execSync(probe, { cwd: installDir, stdio: "inherit" });
  } catch {
    failures.push("packed extension factory did not resolve under Node");
  }

  // (c) the compiled postinstall artifact runs cleanly under plain Node in the
  // installed package and behaves per the pin state. Executing it directly makes
  // the check independent of npm's install-script gating (npm 11+ may skip
  // postinstall until scripts are approved); it proves the artifact the guard
  // would spawn actually works from the installed location.
  const postinstallPath = join(
    installDir,
    "node_modules",
    "drenyra-shell",
    "dist",
    "scripts",
    "install-drenyra-ai.js",
  );
  if (existsSync(postinstallPath)) {
    try {
      const out = execSync(`node ${postinstallPath}`, {
        cwd: installDir,
        stdio: "pipe",
      }).toString();
      if (DEFAULT_PIN.state === "pending-release") {
        if (
          !out.includes("pending-release") ||
          !out.includes(`drenyra-ai@${RUNTIME_VERSION}`)
        ) {
          failures.push(
            `installed postinstall did not print the pending-release notice (state ${DEFAULT_PIN.state})`,
          );
        } else {
          console.log(
            "packed-install: postinstall ran under Node, pending-release notice printed — OK",
          );
        }
      } else if (out.includes("verified")) {
        console.log(
          "packed-install: postinstall ran under Node, runtime verified — OK",
        );
      } else {
        failures.push(
          `installed postinstall did not confirm a verified runtime (state ${DEFAULT_PIN.state})`,
        );
      }
    } catch {
      failures.push("installed postinstall exited non-zero under Node");
    }
  } else {
    failures.push("installed package lacks dist/scripts/install-drenyra-ai.js");
  }

  if (DEFAULT_PIN.state === "released") {
    const installedPkg = join(installDir, "node_modules", "drenyra-shell");

    // (d) doctor, run directly on the installed package, verifies the bundled
    // runtime — independent of whatever the postinstall printed.
    try {
      const { doctor } = await import(
        pathToFileURL(join(installedPkg, "dist", "runtime", "doctor.js")).href
      );
      const report = await doctor({ pin: DEFAULT_PIN, packageRoot: installedPkg });
      if (report.verdict === "verified") {
        console.log("packed-install: doctor on the installed package — verified — OK");
      } else {
        failures.push(
          `doctor on the installed package returned "${report.verdict}": ${report.issues.join("; ")}`,
        );
      }
    } catch (error) {
      failures.push(`doctor on the installed package threw: ${error.message}`);
    }

    // (e) the bundled runtime is byte-identical to the vendored tarball. The
    // bundle is packed from the packer's node_modules, and doctor hashes only
    // the entry artifact, so this closes the gap for every other file.
    const vendored = join(root, "vendored", `${DEFAULT_PIN.package}-${DEFAULT_PIN.version}.tgz`);
    const extractDir = join(work, "vendored-extract");
    try {
      mkdirSync(extractDir, { recursive: true });
      execFileSync("tar", ["xzf", vendored, "-C", extractDir]);
      const expected = hashTree(join(extractDir, "package"));
      const actual = hashTree(join(installedPkg, "node_modules", DEFAULT_PIN.package));
      const differences = [...new Set([...expected.keys(), ...actual.keys()])]
        .filter((file) => expected.get(file) !== actual.get(file))
        .sort();
      if (differences.length === 0) {
        console.log(
          `packed-install: bundled runtime matches the vendored tarball (${expected.size} files) — OK`,
        );
      } else {
        failures.push(
          `bundled runtime differs from the vendored tarball in ${differences.length} file(s): ${differences.slice(0, 5).join(", ")}`,
        );
      }
    } catch (error) {
      failures.push(`could not compare the bundled runtime with the vendored tarball: ${error.message}`);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}

if (failures.length > 0) {
  console.error("verify-packed-install: FAILED");
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log("verify-packed-install: OK");

/** sha256 of every file under a directory, keyed by its relative path. */
function hashTree(dir, prefix = "", out = new Map()) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (rel === "node_modules") continue; // nested deps are not part of the tarball
      hashTree(full, rel, out);
    } else if (entry.isFile()) {
      out.set(rel, createHash("sha256").update(readFileSync(full)).digest("hex"));
    }
  }
  return out;
}
