/**
 * Period bench (odd/tasks/operator-workspace.md S6): the shipped fixture
 * periods all reach their known outcome, and the bench catches every kind of
 * wrong answer instead of passing by construction.
 *
 * Fiscal convention: money is BigInt cents (integer decimal strings in
 * fixtures); counts, ms, and bps are JSON integers.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  formatBenchReport,
  loadPeriodFixtures,
  runPeriodBench,
  type PeriodFixture,
} from "../lib/period-bench.js";

const FIXTURES = loadPeriodFixtures(join(process.cwd(), "bench", "periods"));

function tick(): () => number {
  let t = 0;
  return () => (t += 2);
}

function withExpected(name: string, patch: (f: PeriodFixture) => PeriodFixture): PeriodFixture {
  const fixture = structuredClone(FIXTURES.find((f) => f.name === name)!);
  return patch(fixture);
}

describe("shipped fixture periods", () => {
  it("every period reaches its known correct outcome", () => {
    const report = runPeriodBench(FIXTURES);
    expect(report.cases.filter((c) => !c.pass)).toEqual([]);
    expect(report.total).toBeGreaterThanOrEqual(6);
    expect(report.scoreBps).toBe(10000);
  });

  it("covers a clean month, each control that must fire, and the float boundary", () => {
    expect(FIXTURES.map((f) => f.name)).toEqual([
      "01-balanced-month",
      "02-bank-fee-not-booked",
      "03-transposed-amount",
      "04-igv-leg-missing",
      "05-deposit-in-transit",
      "06-float-money-rejected",
    ]);
  });
});

describe("runPeriodBench catches wrong answers", () => {
  it("a wrong discrepancy list or total fails the period", () => {
    const report = runPeriodBench([
      withExpected("02-bank-fee-not-booked", (f) => {
        f.reconcile!.expected = { references: ["DEP-001"], totalDifferenceCents: "-2499" };
        return f;
      }),
    ]);
    expect(report.cases[0]!.pass).toBe(false);
    expect(report.cases[0]!.mismatches).toEqual([
      "reconcile: discrepancies [COM-003] != expected [DEP-001]",
      "reconcile: total difference -2500 cents != expected -2499 cents",
    ]);
    expect(report.scoreBps).toBe(0);
  });

  it("a wrong verdict or failing-check set fails the period", () => {
    const report = runPeriodBench([
      withExpected("04-igv-leg-missing", (f) => {
        f.verify!.expected = { verdict: "verified", failedChecks: [] };
        return f;
      }),
    ]);
    expect(report.cases[0]!.mismatches).toEqual([
      "verify: verdict issues != expected verified",
      "verify: failed checks [ledger-equations] != expected []",
    ]);
  });

  it("an accepted manifest that should be rejected, and an unexpected rejection, both fail", () => {
    const shouldReject = withExpected("01-balanced-month", (f) => {
      f.reconcile!.expected = { rejectedWith: "float" };
      return f;
    });
    const unexpected = withExpected("06-float-money-rejected", (f) => {
      f.verify!.expected = { verdict: "verified" };
      delete f.reconcile;
      return f;
    });
    const report = runPeriodBench([shouldReject, unexpected]);
    expect(report.cases[0]!.mismatches[0]).toContain('expected rejection containing "float"');
    expect(report.cases[1]!.mismatches[0]).toContain("verify: unexpected rejection — verify: float money rejected");
    expect(report.passed).toBe(0);
  });

  it("a fixture that declares no chain fails instead of passing empty", () => {
    const report = runPeriodBench([{ name: "empty", description: "nothing" }]);
    expect(report.cases[0]!.mismatches).toEqual(["fixture declares neither reconcile nor verify"]);
  });

  it("reports timing and score as JSON integers", () => {
    const report = runPeriodBench(FIXTURES.slice(0, 3), tick());
    for (const value of [report.elapsedMs, report.scoreBps, ...report.cases.map((c) => c.elapsedMs)]) {
      expect(Number.isInteger(value)).toBe(true);
    }
    expect(report.cases[0]!.elapsedMs).toBe(2);
  });

  it("scores partial results in floor basis points", () => {
    const wrong = withExpected("04-igv-leg-missing", (f) => {
      f.verify!.expected = { verdict: "verified" };
      return f;
    });
    const report = runPeriodBench([FIXTURES[0]!, FIXTURES[1]!, wrong]);
    expect(report.scoreBps).toBe(6666);
    expect(formatBenchReport(report)).toContain("2/3 periods correct · score 6666 bps");
  });
});
