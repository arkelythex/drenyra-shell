/**
 * Period bench — fixture periods with a known correct outcome, run through the
 * chains' own parsers and deterministic checks (odd/tasks/operator-workspace.md
 * S6).
 *
 * The bench measures; it never decides. Each fixture states what a correct
 * reconcile and verify must find (discrepancies, their total, failing checks,
 * or a boundary rejection); the bench runs the production functions and
 * reports every mismatch. The stateful stages (evidence graph, scope binding,
 * receipt binding) need durable stores and are covered by the chain tests.
 *
 * Fiscal convention: money is BigInt cents and travels through fixtures as
 * integer decimal strings. Counts, elapsed milliseconds, and the score in basis
 * points are JSON integers — never floats.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { computeReconcileDifferences, parseReconcileManifest } from "../chains/reconcile.js";
import {
  checkLedgerEquations,
  checkNormalization,
  checkReconciliationCorrectness,
  parseVerifyInput,
  type VerifyCheckId,
} from "../chains/verify.js";

/** What a correct reconcile run finds for the fixture's manifest. */
export interface ExpectedReconcile {
  /** Discrepant references, in any order. */
  references?: string[];
  /** Sum of differences as an integer decimal string of cents. */
  totalDifferenceCents?: string;
  /** Substring of the boundary error when the manifest must be rejected. */
  rejectedWith?: string;
}

/** What a correct verify run finds for the fixture's manifest. */
export interface ExpectedVerify {
  verdict?: "verified" | "issues";
  /** Every check that must fail, in any order. */
  failedChecks?: VerifyCheckId[];
  rejectedWith?: string;
}

export interface PeriodFixture {
  name: string;
  description: string;
  reconcile?: { manifest: unknown; expected: ExpectedReconcile };
  verify?: { manifest: unknown; expected: ExpectedVerify };
}

export interface BenchCaseResult {
  name: string;
  pass: boolean;
  elapsedMs: number;
  mismatches: string[];
}

export interface BenchReport {
  cases: BenchCaseResult[];
  passed: number;
  total: number;
  /** passed / total in basis points (10000 = every period correct). */
  scoreBps: number;
  elapsedMs: number;
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join("\u0000") === [...b].sort().join("\u0000");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function benchReconcile(manifest: unknown, expected: ExpectedReconcile): string[] {
  const mismatches: string[] = [];
  let differences;
  try {
    differences = computeReconcileDifferences(parseReconcileManifest(JSON.stringify(manifest)));
  } catch (error) {
    if (expected.rejectedWith !== undefined && errorText(error).includes(expected.rejectedWith)) {
      return [];
    }
    return [`reconcile: unexpected rejection — ${errorText(error)}`];
  }
  if (expected.rejectedWith !== undefined) {
    return [`reconcile: expected rejection containing "${expected.rejectedWith}", but the manifest was accepted`];
  }
  const references = differences.map((d) => d.reference);
  if (expected.references !== undefined && !sameSet(references, expected.references)) {
    mismatches.push(
      `reconcile: discrepancies [${references.join(", ")}] != expected [${expected.references.join(", ")}]`,
    );
  }
  const total = differences.reduce((sum, d) => sum + d.differenceCents, 0n);
  if (expected.totalDifferenceCents !== undefined && total !== BigInt(expected.totalDifferenceCents)) {
    mismatches.push(
      `reconcile: total difference ${total} cents != expected ${expected.totalDifferenceCents} cents`,
    );
  }
  return mismatches;
}

function benchVerify(manifest: unknown, expected: ExpectedVerify): string[] {
  let input;
  try {
    input = parseVerifyInput(JSON.stringify(manifest));
  } catch (error) {
    if (expected.rejectedWith !== undefined && errorText(error).includes(expected.rejectedWith)) {
      return [];
    }
    return [`verify: unexpected rejection — ${errorText(error)}`];
  }
  if (expected.rejectedWith !== undefined) {
    return [`verify: expected rejection containing "${expected.rejectedWith}", but the manifest was accepted`];
  }
  const source = input.manifest!;
  // Every computing check runs, even after a failure, so the bench sees the
  // whole picture; the chain itself stops at the first failing check.
  const checks = [
    checkNormalization(source),
    checkLedgerEquations(source.ledger),
    checkReconciliationCorrectness(source),
  ];
  const failed = checks.filter((c) => c.verdict === "fail").map((c) => c.check);
  const verdict = failed.length === 0 ? "verified" : "issues";
  const mismatches: string[] = [];
  if (expected.verdict !== undefined && verdict !== expected.verdict) {
    mismatches.push(`verify: verdict ${verdict} != expected ${expected.verdict}`);
  }
  if (expected.failedChecks !== undefined && !sameSet(failed, expected.failedChecks)) {
    mismatches.push(
      `verify: failed checks [${failed.join(", ")}] != expected [${expected.failedChecks.join(", ")}]`,
    );
  }
  return mismatches;
}

/** Run every fixture and report pass/fail, timing, and the overall score. */
export function runPeriodBench(
  fixtures: readonly PeriodFixture[],
  now: () => number = () => performance.now(),
): BenchReport {
  const started = now();
  const cases = fixtures.map((fixture) => {
    const t0 = now();
    const mismatches = [
      ...(fixture.reconcile === undefined
        ? []
        : benchReconcile(fixture.reconcile.manifest, fixture.reconcile.expected)),
      ...(fixture.verify === undefined
        ? []
        : benchVerify(fixture.verify.manifest, fixture.verify.expected)),
    ];
    if (fixture.reconcile === undefined && fixture.verify === undefined) {
      mismatches.push("fixture declares neither reconcile nor verify");
    }
    return {
      name: fixture.name,
      pass: mismatches.length === 0,
      elapsedMs: Math.round(now() - t0),
      mismatches,
    };
  });
  const passed = cases.filter((c) => c.pass).length;
  return {
    cases,
    passed,
    total: cases.length,
    scoreBps: cases.length === 0 ? 0 : Math.floor((passed * 10000) / cases.length),
    elapsedMs: Math.round(now() - started),
  };
}

/** Load every `*.json` fixture in a directory, sorted by file name. */
export function loadPeriodFixtures(dir: string): PeriodFixture[] {
  return readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .sort()
    .map((name) => {
      const parsed = JSON.parse(readFileSync(join(dir, name), "utf8")) as PeriodFixture;
      if (typeof parsed.name !== "string" || parsed.name.length === 0) {
        throw new Error(`period bench: ${name} has no name`);
      }
      return parsed;
    });
}

/** Human scoreboard: one line per period, then the score. */
export function formatBenchReport(report: BenchReport): string {
  const lines = ["Period bench — reconcile + verify against known outcomes", ""];
  for (const c of report.cases) {
    lines.push(`${c.pass ? "PASS" : "FAIL"}  ${c.name.padEnd(36)} ${String(c.elapsedMs).padStart(5)} ms`);
    for (const mismatch of c.mismatches) {
      lines.push(`      ${mismatch}`);
    }
  }
  lines.push(
    "",
    `${report.passed}/${report.total} periods correct · score ${report.scoreBps} bps · ${report.elapsedMs} ms`,
  );
  return lines.join("\n");
}
