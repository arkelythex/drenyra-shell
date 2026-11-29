/**
 * Mission decision (odd/tasks/mission-decision.md, S2-S6).
 *
 * `/drenyra:approve` and `/drenyra:reject` send the bound operator's decision on
 * an EDA mission awaiting approval to the pinned kernel's `approve` / `reject`
 * commands; the kernel owns the transition (AGENTS.md rule 1). Every refusal
 * writes nothing.
 *
 * Fiscal convention: no money here; versions and counts are JSON integers.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AccountingMissionStatus,
	type MissionIntent,
	type MissionSnapshot,
} from "drenyra-ai/missions";
import {
	registerDrenyraShellExtension,
	type PiExtensionApi,
} from "../extensions/register.js";
import { AUTHORITY_MODE, ScopeContextStore } from "../runtime/context.js";
import { EdaMissionCoordinator } from "../lib/mission-commands.js";
import {
	makeCanonicalScope,
	makeScopeBinding,
} from "./helpers/authority-fixtures.js";

const roots: string[] = [];
afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempRoot(): string {
	const root = mkdtempSync(join(tmpdir(), "drenyra-mission-decision-"));
	roots.push(root);
	return root;
}

async function awaitingApproval(
	intent: MissionIntent = "correction",
	root: string = tempRoot(),
): Promise<{ root: string; coordinator: EdaMissionCoordinator; mission: MissionSnapshot }> {
	const coordinator = new EdaMissionCoordinator(makeScopeBinding(), { storesRoot: root });
	let mission = await coordinator.start({ intent, sourceRefs: ["src-1"] });
	for (let i = 0; i < 16 && mission.status !== AccountingMissionStatus.AWAITING_APPROVAL; i += 1) {
		mission = (await coordinator.advance({ missionId: mission.id })).mission;
	}
	expect(mission.status).toBe(AccountingMissionStatus.AWAITING_APPROVAL);
	expect(mission.proposal).not.toBeNull();
	return { root, coordinator, mission };
}

/** Version and event count: a refusal must leave both unchanged. */
async function footprint(coordinator: EdaMissionCoordinator, id: string) {
	const snapshot = await coordinator.stores.store.findById(id);
	return { version: snapshot?.version, events: (await coordinator.stores.events.list(id)).length };
}

describe("EdaMissionCoordinator.approve (S2, S4)", () => {
	it("sends the kernel approve, records the approve step, and continue then completes the mission", async () => {
		const { coordinator, mission } = await awaitingApproval();
		const result = await coordinator.approve(mission.id);
		expect(result.previousStatus).toBe(AccountingMissionStatus.AWAITING_APPROVAL);
		expect(result.decidedBy).toBe("alice");
		expect(result.mission.status).toBe(AccountingMissionStatus.APPROVED);
		expect(result.mission.steps.find((s) => s.id === "approve")?.status).toBe("COMPLETED");
		const events = await coordinator.stores.events.list(mission.id);
		expect(events.map((e) => e.eventType)).toContain("APPROVAL_DECIDED");

		let current = result.mission;
		for (let i = 0; i < 8 && current.status !== AccountingMissionStatus.COMPLETED; i += 1) {
			current = (await coordinator.advance({ missionId: current.id })).mission;
		}
		expect(current.status).toBe(AccountingMissionStatus.COMPLETED);
	});

	it("refuses a monthly-close mission with /drenyra:close guidance and writes nothing", async () => {
		const { coordinator, mission } = await awaitingApproval("monthly-close");
		const before = await footprint(coordinator, mission.id);
		await expect(coordinator.approve(mission.id)).rejects.toThrow("/drenyra:close <approverId>");
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("refuses a mission that is not awaiting approval and writes nothing", async () => {
		const root = tempRoot();
		const coordinator = new EdaMissionCoordinator(makeScopeBinding(), { storesRoot: root });
		const mission = await coordinator.start({ intent: "reconciliation", sourceRefs: ["src-1"] });
		const before = await footprint(coordinator, mission.id);
		await expect(coordinator.approve(mission.id)).rejects.toThrow(
			`mission ${mission.id} is DRAFT — only a mission AWAITING_APPROVAL can be decided; nothing written`,
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("refuses when the bound mode cannot approve and writes nothing", async () => {
		const { root, coordinator, mission } = await awaitingApproval();
		const analyst = new EdaMissionCoordinator(
			makeScopeBinding({ authorityLevel: AUTHORITY_MODE.ANALYZE }),
			{ storesRoot: root },
		);
		const before = await footprint(coordinator, mission.id);
		await expect(analyst.approve(mission.id)).rejects.toThrow(
			"authority ANALYZE cannot perform a PREPARE action",
		);
		await expect(analyst.reject(mission.id, "wrong totals")).rejects.toThrow(
			"authority ANALYZE cannot perform a PREPARE action",
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("refuses an unknown mission or one outside the bound scope", async () => {
		const { root, mission } = await awaitingApproval();
		const other = new EdaMissionCoordinator(makeScopeBinding({ fiscalPeriod: "202508" }), {
			storesRoot: root,
		});
		await expect(other.approve(mission.id)).rejects.toThrow("is outside the bound scope");
		await expect(other.approve("missing-id")).rejects.toThrow("mission missing-id not found");
	});
});

describe("EdaMissionCoordinator.reject (S3, S4)", () => {
	it("sends the kernel reject, records the rejection, and the mission can then be revised", async () => {
		const { coordinator, mission } = await awaitingApproval();
		const result = await coordinator.reject(mission.id, "  bank totals do not match  ");
		expect(result.mission.status).toBe(AccountingMissionStatus.REJECTED);
		expect(result.decidedBy).toBe("alice");
		expect(result.mission.rejection).toMatchObject({
			reason: "bank totals do not match",
			rejectedBy: "alice",
			proposalVersion: mission.proposal!.version,
		});
		expect(Number.isNaN(Date.parse(result.mission.rejection!.rejectedAt))).toBe(false);
		const persisted = await coordinator.stores.store.findById(mission.id);
		expect(persisted?.rejection?.reason).toBe("bank totals do not match");

		const revised = await coordinator.revise(mission.id);
		expect(revised.mission.status).toBe(AccountingMissionStatus.QUEUED);
	});

	it("rejects a monthly-close mission too: rejecting never bypasses a gate", async () => {
		const { coordinator, mission } = await awaitingApproval("monthly-close");
		const result = await coordinator.reject(mission.id, "missing bank statement");
		expect(result.mission.status).toBe(AccountingMissionStatus.REJECTED);
	});

	it("requires a reason and writes nothing without one", async () => {
		const { coordinator, mission } = await awaitingApproval();
		const before = await footprint(coordinator, mission.id);
		await expect(coordinator.reject(mission.id, "   ")).rejects.toThrow(
			"a rejection needs a reason; nothing written",
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});
});

type Handler = (args: string, ctx: { cwd: string }) => Promise<void>;

function commandHarness(root: string, withScope = true) {
	const commands = new Map<string, Handler>();
	const pi: PiExtensionApi = {
		registerCommand(name, options) {
			commands.set(name, options.handler as Handler);
		},
		on() {},
		registerTool() {},
	};
	const store = new ScopeContextStore(join(root, "context.json"));
	if (withScope) store.setCanonicalScope(makeCanonicalScope());
	registerDrenyraShellExtension(pi, { contextStore: store, storesRoot: root });
	return async (name: string, args: string): Promise<string> => {
		let out = "";
		const original = console.log;
		console.log = (line: unknown) => {
			out += `${String(line)}\n`;
		};
		try {
			await commands.get(name)!(args, { cwd: root });
		} finally {
			console.log = original;
		}
		return out;
	};
}

function machine(out: string): Record<string, unknown> {
	const lines = out.split("\n");
	return JSON.parse(lines.slice(lines.findIndex((l) => l.startsWith("{"))).join("\n"));
}

describe("/drenyra:approve and /drenyra:reject commands (S2, S3, S5)", () => {
	it("approves through the command with a summary and machine JSON", async () => {
		const { root, mission } = await awaitingApproval();
		const out = await commandHarness(root)("drenyra:approve", mission.id);
		expect(out).toContain(
			`drenyra:approve: mission ${mission.id} approved by alice — AWAITING_APPROVAL -> APPROVED`,
		);
		expect(out).toContain(`/drenyra:continue ${mission.id}`);
		expect(machine(out)).toMatchObject({
			command: "approve",
			missionId: mission.id,
			decided: true,
			decision: "approve",
			decidedBy: "alice",
			status: "APPROVED",
		});
	});

	it("rejects through the command, keeping the whole reason, and points at revise", async () => {
		const { root, mission } = await awaitingApproval();
		const out = await commandHarness(root)("drenyra:reject", `${mission.id} totals do not match`);
		expect(out).toContain(
			`drenyra:reject: mission ${mission.id} rejected by alice — AWAITING_APPROVAL -> REJECTED`,
		);
		expect(out).toContain(`/drenyra:revise ${mission.id}`);
		expect(machine(out)).toMatchObject({
			command: "reject",
			decided: true,
			decision: "reject",
			reason: "totals do not match",
			status: "REJECTED",
		});
	});

	it("prints usage and writes nothing without an id, or without a reject reason", async () => {
		const { root, coordinator, mission } = await awaitingApproval();
		const before = await footprint(coordinator, mission.id);
		const run = commandHarness(root);
		expect(await run("drenyra:approve", "")).toContain("usage — /drenyra:approve <mission-id>");
		const reject = await run("drenyra:reject", mission.id);
		expect(reject).toContain("usage — /drenyra:reject <mission-id> <reason>");
		expect(machine(reject)).toMatchObject({ command: "reject", decided: false });
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("refuses approve with text after the id instead of dropping it, and writes nothing", async () => {
		const { root, coordinator, mission } = await awaitingApproval();
		const before = await footprint(coordinator, mission.id);
		const out = await commandHarness(root)("drenyra:approve", `${mission.id} looks good to me`);
		expect(out).toContain("usage — /drenyra:approve <mission-id>");
		expect(machine(out)).toMatchObject({ command: "approve", missionId: mission.id, decided: false });
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("reports a coordinator refusal as machine JSON with decided false", async () => {
		const { root, mission } = await awaitingApproval("monthly-close");
		const out = await commandHarness(root)("drenyra:approve", mission.id);
		expect(machine(out)).toMatchObject({ command: "approve", missionId: mission.id, decided: false });
		expect(out).toContain("/drenyra:close <approverId>");
	});

	it("fails closed without a complete scope", async () => {
		const root = tempRoot();
		const run = commandHarness(root, false);
		expect(await run("drenyra:approve", "m-1")).toContain("drenyra:approve:");
		expect(await run("drenyra:reject", "m-1 reason")).toContain("drenyra:reject:");
	});
});
