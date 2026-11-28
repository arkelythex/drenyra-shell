/**
 * Run the period bench (odd/tasks/operator-workspace.md S6).
 *
 *   bun run bench:periods          human scoreboard
 *   bun run bench:periods --json   machine report (JSON integers only)
 *
 * Exits 1 when any period's outcome differs from its known correct outcome:
 * unlike survivors of the control mutation suite, a wrong period is a defect
 * in this repository's chains.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatBenchReport, loadPeriodFixtures, runPeriodBench } from "../lib/period-bench.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const report = runPeriodBench(loadPeriodFixtures(join(root, "bench", "periods")));
console.log(process.argv.includes("--json") ? JSON.stringify(report, null, 2) : formatBenchReport(report));
process.exit(report.passed === report.total ? 0 : 1);
