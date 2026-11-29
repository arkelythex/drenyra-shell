/**
 * Operator workspace projections (odd/tasks/operator-workspace.md S2, S3).
 *
 * The pending view and the close checklist are read-only projections of the
 * durable mission snapshots. They decide nothing: wait reasons come from the
 * pinned kernel (`waitReasonFor`), terminal states from `TERMINAL_STATES`.
 *
 * Fiscal convention: monetary values are BigInt cents; counts are JSON integers.
 */

import { describe, expect, it } from "vitest";
import { AccountingMissionStatus } from "drenyra-ai/missions";
import type { MissionStep } from "drenyra-ai/missions";
import { createEdaSteps, EDA_PHASE_ORDER } from "../lib/accounting-status.js";
import {
  buildCloseChecklist,
  buildPendingView,
  renderChecklistLines,
  renderPendingSummary,
} from "../lib/operator-workspace.js";
import { makeMission } from "./helpers/authority-fixtures.js";

const SCOPE = { company: "20123456786", fiscalPeriod: "202507" };

function stepsWith(statuses: Partial<Record<string, MissionStep["status"]>>): MissionStep[] {
  return createEdaSteps("monthly-close").map((step) =>
    statuses[step.id] === undefined ? step : { ...step, status: statuses[step.id]! },
  );
}

describe("buildPendingView (S2)", () => {
  it("lists only non-terminal missions of the bound company and period", () => {
    const view = buildPendingView(
      [
        makeMission({ id: "m-run" }),
        makeMission({ id: "m-done", status: AccountingMissionStatus.COMPLETED }),
        makeMission({ id: "m-failed", status: AccountingMissionStatus.FAILED }),
        makeMission({ id: "m-rejected", status: AccountingMissionStatus.REJECTED }),
        makeMission({ id: "m-other-period", fiscalPeriod: "202506" }),
        makeMission({ id: "m-other-company", companyId: "20100070970" }),
      ],
      SCOPE,
    );
    // Terminal states come from the kernel: REJECTED can still move to
    // REVISION_REQUESTED, so a rejected mission is pending a human, not done.
    expect(view.missions.map((m) => m.missionId).sort()).toEqual(["m-rejected", "m-run"]);
    expect(view.counts.total).toBe(2);
    const rejected = view.missions.find((m) => m.missionId === "m-rejected")!;
    expect(rejected.humanAction).toContain("rejected");
    expect(rejected.humanAction).toContain("/drenyra:revise m-rejected");
  });

  it("points an interrupted revision at /drenyra:revise, not /drenyra:continue", () => {
    const view = buildPendingView(
      [makeMission({ id: "m-revising", status: AccountingMissionStatus.REVISION_REQUESTED })],
      SCOPE,
    );
    expect(view.missions[0]!.humanAction).toContain("/drenyra:revise m-revising");
    expect(view.missions[0]!.humanAction).not.toContain("/drenyra:continue");
  });

  it("names the human action each wait needs and counts it", () => {
    const view = buildPendingView(
      [
        makeMission({
          id: "m-approval",
          status: AccountingMissionStatus.AWAITING_APPROVAL,
          currentStep: "approve",
          updatedAt: "2026-07-02T00:00:00.000Z",
        }),
        makeMission({
          id: "m-evidence",
          intent: "reconciliation",
          status: AccountingMissionStatus.WAITING_FOR_EVIDENCE,
          currentStep: "ingest",
          updatedAt: "2026-07-01T00:00:00.000Z",
        }),
        makeMission({
          id: "m-gate",
          status: AccountingMissionStatus.BLOCKED_BY_GATE,
          blockers: [
            { id: "b1", reason: "materiality gate denied", severity: "ERROR", occurredAt: "2026-07-01T00:00:00.000Z" },
            { id: "b0", reason: "old", severity: "WARNING", occurredAt: "2026-06-01T00:00:00.000Z", resolvedAt: "2026-06-02T00:00:00.000Z" },
          ],
          updatedAt: "2026-07-03T00:00:00.000Z",
        }),
      ],
      SCOPE,
    );
    const byId = Object.fromEntries(view.missions.map((m) => [m.missionId, m]));
    expect(byId["m-approval"]!.waitReason).toBe("APPROVAL");
    expect(byId["m-approval"]!.humanAction).toContain("/drenyra:close <approverId>");
    expect(byId["m-evidence"]!.waitReason).toBe("EVIDENCE");
    expect(byId["m-evidence"]!.humanAction).toContain("/drenyra:continue m-evidence");
    expect(byId["m-gate"]!.blockers).toEqual([
      { id: "b1", reason: "materiality gate denied", severity: "ERROR" },
    ]);
    expect(view.counts).toEqual({ total: 3, awaitingApproval: 1, awaitingEvidence: 1, blocked: 1 });
    // Most recently updated first: the operator reads the freshest wait first.
    expect(view.missions.map((m) => m.missionId)).toEqual(["m-gate", "m-approval", "m-evidence"]);
  });

  it("points a non-close approval wait at /drenyra:approve or /drenyra:reject", () => {
    const view = buildPendingView(
      [
        makeMission({
          id: "m-fix",
          intent: "correction",
          status: AccountingMissionStatus.AWAITING_APPROVAL,
          currentStep: "approve",
        }),
      ],
      SCOPE,
    );
    expect(view.missions[0]!.humanAction).toBe(
      "approve with /drenyra:approve m-fix, or reject with /drenyra:reject m-fix <reason>",
    );
  });

  it("reports step progress as JSON integers", () => {
    const view = buildPendingView(
      [makeMission({}, stepsWith({ intake: "COMPLETED", "bind-scope": "COMPLETED", ingest: "SKIPPED" }))],
      SCOPE,
    );
    expect(view.missions[0]!.progressDone).toBe(3);
    expect(view.missions[0]!.progressTotal).toBe(13);
    expect(Number.isInteger(view.missions[0]!.progressDone)).toBe(true);
  });

  it("renders a summary that says nothing is pending when the list is empty", () => {
    const summary = renderPendingSummary(buildPendingView([], SCOPE));
    expect(summary).toContain("drenyra:pending — company 20123456786 · period 202507");
    expect(summary).toContain("nothing pending");
  });

  it("renders one line per mission with its status and action", () => {
    const summary = renderPendingSummary(
      buildPendingView(
        [makeMission({ id: "m-approval", status: AccountingMissionStatus.AWAITING_APPROVAL, currentStep: "approve" })],
        SCOPE,
      ),
    );
    expect(summary).toContain("1 pending · 1 awaiting approval · 0 awaiting evidence · 0 blocked");
    expect(summary).toContain("m-approval · AWAITING_APPROVAL · phase approve");
    expect(summary).toContain("→ ");
  });
});

describe("buildCloseChecklist (S3)", () => {
  it("lists the 13 EDA phases in canonical order with their marks", () => {
    const mission = makeMission(
      { currentStep: "reconcile" },
      stepsWith({
        intake: "COMPLETED",
        "bind-scope": "COMPLETED",
        ingest: "COMPLETED",
        normalize: "SKIPPED",
        classify: "COMPLETED",
        reconcile: "IN_PROGRESS",
      }),
    );
    const checklist = buildCloseChecklist(mission);
    expect(checklist.items.map((i) => i.phase)).toEqual([...EDA_PHASE_ORDER]);
    expect(checklist.items.map((i) => i.mark)).toEqual([
      "done", "done", "done", "skipped", "done", "current",
      "pending", "pending", "pending", "pending", "pending", "pending", "pending",
    ]);
    expect(checklist.done).toBe(5);
    expect(checklist.total).toBe(13);
  });

  it("marks the current step as current even before it is IN_PROGRESS, and failures as failed", () => {
    const mission = makeMission(
      { currentStep: "verify" },
      stepsWith({ propose: "FAILED" }),
    );
    const marks = Object.fromEntries(buildCloseChecklist(mission).items.map((i) => [i.phase, i.mark]));
    expect(marks.verify).toBe("current");
    expect(marks.propose).toBe("failed");
  });

  it("renders a header with progress and one line per phase", () => {
    const lines = renderChecklistLines(
      buildCloseChecklist(
        makeMission({ id: "m-1", currentStep: "bind-scope" }, stepsWith({ intake: "COMPLETED" })),
      ),
    );
    expect(lines[0]).toBe("Close checklist · m-1 · monthly-close · RUNNING · 1/13");
    expect(lines).toHaveLength(14);
    expect(lines[1]).toBe("[x] intake");
    expect(lines[2]).toBe("[>] bind-scope");
    expect(lines[3]).toBe("[ ] ingest");
  });
});
