/**
 * /drenyra:continue after the kernel approved an EDA mission. The approval
 * decision belongs to the kernel (AGENTS.md rule 1); Pi only records that the
 * approve phase is done and carries the mission to COMPLETED through the
 * kernel's APPROVED -> COMPLETED edge at archive.
 *
 * Fiscal convention: no money here; versions and counts are JSON integers.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AccountingMissionStatus, MissionRuntime, type MissionSnapshot } from "drenyra-ai/missions";
import { EdaMissionCoordinator, buildEdaIntentRegistry } from "../lib/mission-commands.js";
import { makeScopeBinding } from "./helpers/authority-fixtures.js";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

async function approvedMission(): Promise<{ coordinator: EdaMissionCoordinator; mission: MissionSnapshot }> {
  const root = mkdtempSync(join(tmpdir(), "drenyra-approved-"));
  roots.push(root);
  const coordinator = new EdaMissionCoordinator(makeScopeBinding(), { storesRoot: root });
  let mission = await coordinator.start({ intent: "monthly-close", sourceRefs: ["src-1"] });
  for (let i = 0; i < 16 && mission.status !== AccountingMissionStatus.AWAITING_APPROVAL; i += 1) {
    mission = (await coordinator.advance({ missionId: mission.id })).mission;
  }
  expect(mission.status).toBe(AccountingMissionStatus.AWAITING_APPROVAL);
  const proposal = mission.proposal!;
  const runtime = new MissionRuntime({
    store: coordinator.stores.store,
    events: coordinator.stores.events,
    idempotency: coordinator.stores.idempotency,
    registry: buildEdaIntentRegistry(),
  });
  const approved = await runtime.apply(
    {
      type: "approve",
      missionId: mission.id,
      payload: {
        proposalId: proposal.id,
        proposalVersion: proposal.version,
        evidenceHash: proposal.evidenceHash,
        expectedMissionVersion: mission.version,
      },
    },
    { expectedMissionVersion: mission.version },
  );
  expect(approved.snapshot.status).toBe(AccountingMissionStatus.APPROVED);
  return { coordinator, mission: approved.snapshot };
}

describe("/drenyra:continue on a kernel-approved EDA mission", () => {
  it("completes the approve phase without proposing another approval", async () => {
    const { coordinator, mission } = await approvedMission();
    const result = await coordinator.advance({ missionId: mission.id });
    expect(result.phase).toBe("approve");
    expect(result.mission.status).toBe(AccountingMissionStatus.APPROVED);
    expect(result.mission.steps.find((s) => s.id === "approve")?.status).toBe("COMPLETED");
    expect(result.mission.version).toBeGreaterThan(mission.version);
  });

  it("then advances one phase at a time to COMPLETED through the kernel's archive edge", async () => {
    const { coordinator, mission } = await approvedMission();
    let current = mission;
    const phases: (string | null)[] = [];
    for (let i = 0; i < 8 && current.status !== AccountingMissionStatus.COMPLETED; i += 1) {
      const result = await coordinator.advance({ missionId: current.id });
      phases.push(result.phase);
      current = result.mission;
    }
    expect(current.status).toBe(AccountingMissionStatus.COMPLETED);
    expect(phases).toEqual(["approve", "execute", "close", "archive"]);
  });
});
