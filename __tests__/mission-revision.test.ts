/**
 * Mission revision (odd/tasks/mission-revision.md, S2-S6).
 *
 * A mission an approver rejected is not terminal in the pinned kernel:
 * `REJECTED -> REVISION_REQUESTED -> QUEUED`. Pi proposes both edges through
 * `MissionRuntime.apply({ type: "execute" })` and the kernel validates them
 * (AGENTS.md rule 1). Every lifecycle lookup uses the kernel's `isTerminal`, so
 * a REJECTED mission stays active, and continue / the chains / the close refuse
 * to advance it, write nothing, and name `/drenyra:revise <id>`.
 *
 * Fiscal convention: monetary values are BigInt cents; version and sequence
 * numbers are JSON integers.
 */

import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	AccountingMissionStatus,
	MissionRuntime,
	type MissionIntent,
	type MissionSnapshot,
} from "drenyra-ai/missions";
import {
	registerDrenyraShellExtension,
	type PiCommandContext,
	type PiExtensionApi,
} from "../extensions/register.js";
import { ScopeContextStore } from "../runtime/context.js";
import {
	EdaMissionCoordinator,
	buildEdaIntentRegistry,
	findActiveEdaMission,
} from "../lib/mission-commands.js";
import { runChainStep, type ChainDefinition } from "../lib/chain-pipeline.js";
import { CLOSE_MATERIALITY, MonthlyCloseChain } from "../chains/monthly-close.js";
import { AUTHORITY_MODE } from "../runtime/context.js";
import type { ScopeBinding } from "../lib/canonicalization.js";
import {
	makeCanonicalScope,
	makeScopeBinding,
} from "./helpers/authority-fixtures.js";

const DIRS: string[] = [];

function tempRoot(): string {
	const dir = mkdtempSync(join(tmpdir(), "drenyra-mission-revision-"));
	DIRS.push(dir);
	return dir;
}

afterEach(() => {
	for (const dir of DIRS.splice(0)) {
		rmSync(dir, { recursive: true, force: true });
	}
});

interface RejectedFixture {
	binding: ScopeBinding;
	coordinator: EdaMissionCoordinator;
	mission: MissionSnapshot;
}

/**
 * Drive a mission to AWAITING_APPROVAL one bounded phase at a time, then have
 * the kernel reject it (the REJECTED fixture always comes from the kernel).
 */
async function rejectedMission(
	root: string,
	intent: MissionIntent = "monthly-close",
): Promise<RejectedFixture> {
	const binding = makeScopeBinding();
	const coordinator = new EdaMissionCoordinator(binding, { storesRoot: root });
	let mission = await coordinator.start({
		intent,
		sourceRefs: ["src-1", "src-2"],
	});
	for (
		let index = 0;
		index < 16 && mission.status !== AccountingMissionStatus.AWAITING_APPROVAL;
		index += 1
	) {
		mission = (await coordinator.advance({ missionId: mission.id })).mission;
	}
	expect(mission.status).toBe(AccountingMissionStatus.AWAITING_APPROVAL);
	expect(mission.proposal).not.toBeNull();
	const runtime = new MissionRuntime({
		store: coordinator.stores.store,
		events: coordinator.stores.events,
		idempotency: coordinator.stores.idempotency,
		registry: buildEdaIntentRegistry(),
	});
	const rejected = await runtime.apply(
		{
			type: "reject",
			missionId: mission.id,
			payload: {
				proposalId: mission.proposal?.id ?? "",
				proposalVersion: mission.proposal?.version ?? 0,
				reason: "missing supporting invoices",
				expectedMissionVersion: mission.version,
			},
		},
		{ expectedMissionVersion: mission.version },
	);
	expect(rejected.snapshot.status).toBe(AccountingMissionStatus.REJECTED);
	return { binding, coordinator, mission: rejected.snapshot };
}

/** The durable footprint used to prove a refusal wrote nothing. */
async function footprint(
	coordinator: EdaMissionCoordinator,
	missionId: string,
): Promise<{
	snapshot: MissionSnapshot | undefined;
	events: number;
	missions: number;
}> {
	return {
		snapshot: await coordinator.stores.store.findById(missionId),
		events: (await coordinator.stores.events.list(missionId)).length,
		missions: (await coordinator.stores.store.list()).length,
	};
}

interface RegisteredCommand {
	name: string;
	handler: (args: string, ctx: PiCommandContext) => Promise<void>;
}

function makeHarness(root: string, withScope = true) {
	const registered: RegisteredCommand[] = [];
	const pi: PiExtensionApi = {
		registerCommand(name, options) {
			registered.push({ name, handler: options.handler });
		},
		on(): void {},
		registerTool(): void {},
	};
	const store = new ScopeContextStore(join(root, "context.json"));
	if (withScope) {
		store.setCanonicalScope(makeCanonicalScope());
	}
	registerDrenyraShellExtension(pi, { contextStore: store, storesRoot: root });
	return { registered, store };
}

async function run(
	harness: { registered: RegisteredCommand[] },
	name: string,
	args: string,
): Promise<string> {
	const command = harness.registered.find((c) => c.name === name);
	expect(command, `command ${name} registered`).toBeDefined();
	let output = "";
	const originalLog = console.log;
	console.log = (line: unknown) => {
		output += `${String(line)}\n`;
	};
	try {
		await command!.handler(args, { cwd: process.cwd() });
	} finally {
		console.log = originalLog;
	}
	return output;
}

function machineOf(output: string): Record<string, unknown> {
	const lines = output.split("\n");
	const start = lines.findIndex((line) => line.startsWith("{"));
	expect(start).toBeGreaterThanOrEqual(0);
	return JSON.parse(lines.slice(start).join("\n")) as Record<string, unknown>;
}

describe("EdaMissionCoordinator.revise (S2, S6)", () => {
	it("proposes REJECTED -> REVISION_REQUESTED -> QUEUED to the kernel and resets the step plan", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const eventsBefore = (await coordinator.stores.events.list(mission.id))
			.length;

		const result = await coordinator.revise(mission.id);

		expect(result.previousStatus).toBe(AccountingMissionStatus.REJECTED);
		expect(result.mission.status).toBe(AccountingMissionStatus.QUEUED);
		// Two kernel-validated edges: two versions, two STATE_TRANSITION events.
		expect(result.mission.version).toBe(mission.version + 2);
		const events = await coordinator.stores.events.list(mission.id);
		expect(events).toHaveLength(eventsBefore + 2);
		expect(events.slice(-2).map((event) => event.snapshot.status)).toEqual([
			AccountingMissionStatus.REVISION_REQUESTED,
			AccountingMissionStatus.QUEUED,
		]);
		expect(events.slice(-2).map((event) => event.eventType)).toEqual([
			"STATE_TRANSITION",
			"STATE_TRANSITION",
		]);

		const persisted = await coordinator.stores.store.findById(mission.id);
		expect(persisted?.status).toBe(AccountingMissionStatus.QUEUED);
		expect(persisted?.version).toBe(mission.version + 2);
		expect(persisted?.currentStep).toBe("bind-scope");
		const statusOf = (id: string) =>
			persisted?.steps.find((step) => step.id === id)?.status;
		expect(statusOf("intake")).toBe("COMPLETED");
		for (const step of persisted?.steps ?? []) {
			if (step.id !== "intake") {
				expect(step.status, `step ${step.id}`).toBe("PENDING");
				expect(step.completedAt, `step ${step.id}`).toBeUndefined();
			}
		}
		// Audit trail: blockers and proposal are kept.
		expect(persisted?.blockers).toEqual(mission.blockers);
		expect(persisted?.proposal).toEqual(mission.proposal);
	});

	it("finishes an interrupted revision left in REVISION_REQUESTED, which continue refuses", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const runtime = new MissionRuntime({
			store: coordinator.stores.store,
			events: coordinator.stores.events,
			idempotency: coordinator.stores.idempotency,
			registry: buildEdaIntentRegistry(),
		});
		// Simulate a revise interrupted after its first kernel edge.
		const half = await runtime.apply(
			{
				type: "execute",
				missionId: mission.id,
				payload: { expectedMissionVersion: mission.version },
			},
			{ expectedMissionVersion: mission.version },
		);
		expect(half.snapshot.status).toBe(
			AccountingMissionStatus.REVISION_REQUESTED,
		);
		const before = await footprint(coordinator, mission.id);
		await expect(
			coordinator.advance({ missionId: mission.id }),
		).rejects.toThrow(`/drenyra:revise ${mission.id}`);
		expect(await footprint(coordinator, mission.id)).toEqual(before);

		const result = await coordinator.revise(mission.id);
		expect(result.previousStatus).toBe(
			AccountingMissionStatus.REVISION_REQUESTED,
		);
		expect(result.mission.status).toBe(AccountingMissionStatus.QUEUED);
		expect(result.mission.version).toBe(half.snapshot.version + 1);
		expect(result.mission.currentStep).toBe("bind-scope");
	});

	it("fails closed and writes nothing for an unknown mission id", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		await expect(coordinator.revise("mission-does-not-exist")).rejects.toThrow(
			/not found/,
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed and writes nothing for a mission outside the bound scope", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const other = new EdaMissionCoordinator(
			makeScopeBinding({ fiscalPeriod: "202608" }),
			{ storesRoot: root },
		);
		await expect(other.revise(mission.id)).rejects.toThrow(
			/outside the bound scope/,
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed and writes nothing when the mission is not REJECTED", async () => {
		const root = tempRoot();
		const binding = makeScopeBinding();
		const coordinator = new EdaMissionCoordinator(binding, { storesRoot: root });
		const mission = await coordinator.start({ intent: "monthly-close" });
		const before = await footprint(coordinator, mission.id);
		await expect(coordinator.revise(mission.id)).rejects.toThrow(
			/only a REJECTED mission can be revised/,
		);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});
});

describe("/drenyra:continue on a rejected mission (S3)", () => {
	it("refuses a REJECTED mission with /drenyra:revise guidance and writes nothing", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);

		await expect(
			coordinator.advance({ missionId: mission.id }),
		).rejects.toThrow(`/drenyra:revise ${mission.id}`);
		const output = await run(makeHarness(root), "drenyra:continue", mission.id);
		expect(output).toContain(`/drenyra:revise ${mission.id}`);

		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("after a revise, continue advances bind-scope (QUEUED -> RUNNING)", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		await coordinator.revise(mission.id);

		const output = await run(makeHarness(root), "drenyra:continue", mission.id);
		const machine = machineOf(output);
		expect(machine.phase).toBe("bind-scope");
		expect(machine.status).toBe(AccountingMissionStatus.RUNNING);
		const persisted = await coordinator.stores.store.findById(mission.id);
		expect(persisted?.status).toBe(AccountingMissionStatus.RUNNING);
		expect(
			persisted?.steps.find((step) => step.id === "bind-scope")?.status,
		).toBe("COMPLETED");
	});
});

describe("lifecycle lookups use the kernel's isTerminal (S3)", () => {
	it("a REJECTED mission is the active mission for its scope", async () => {
		const root = tempRoot();
		const { binding, coordinator, mission } = await rejectedMission(root);
		expect((await coordinator.findActiveMission())?.id).toBe(mission.id);
		expect((await findActiveEdaMission(binding, root))?.id).toBe(mission.id);
	});

	it("a chain run refuses a REJECTED mission with /drenyra:revise guidance and writes nothing", async () => {
		const root = tempRoot();
		const { binding, coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const chain: ChainDefinition<Record<string, never>, null> = {
			name: "fixture-chain",
			intent: "monthly-close",
			requiredMode: AUTHORITY_MODE.ANALYZE,
			runStep: async () => ({ output: null }),
		};
		const result = await runChainStep(chain, {
			binding,
			input: {},
			storesRoot: root,
		});
		expect(result.blocked?.stage).toBe("mission");
		expect(result.blocked?.reason).toContain(`/drenyra:revise ${mission.id}`);
		expect(result.mission?.id).toBe(mission.id);
		expect(result.phase).toBeNull();
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("the monthly close refuses a REJECTED mission with /drenyra:revise guidance and writes nothing", async () => {
		const root = tempRoot();
		const { binding, coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const close = new MonthlyCloseChain(binding, { storesRoot: root });
		await expect(
			close.run({
				approverId: "contador-01",
				sourceRefs: [],
				materiality: CLOSE_MATERIALITY.input,
			}),
		).rejects.toThrow(`/drenyra:revise ${mission.id}`);
		expect(await footprint(coordinator, mission.id)).toEqual(before);

		const output = await run(makeHarness(root), "drenyra:close", "contador-01");
		expect(output).toContain(`/drenyra:revise ${mission.id}`);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});
});

describe("/drenyra:revise command (S2)", () => {
	it("fails closed without a complete canonical scope and writes nothing", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const output = await run(
			makeHarness(root, false),
			"drenyra:revise",
			mission.id,
		);
		expect(output).toContain("requires a complete 10-element canonical scope");
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed when the mission id is missing and writes nothing", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const output = await run(makeHarness(root), "drenyra:revise", "  ");
		expect(output).toContain("usage");
		const machine = machineOf(output);
		expect(machine.command).toBe("revise");
		expect(machine.revised).toBe(false);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed for an unknown id and writes nothing", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const output = await run(makeHarness(root), "drenyra:revise", "nope-123");
		expect(output).toContain("not found");
		const machine = machineOf(output);
		expect(machine.revised).toBe(false);
		expect(machine.missionId).toBe("nope-123");
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed for a mission outside the bound scope and writes nothing", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const before = await footprint(coordinator, mission.id);
		const harness = makeHarness(root, false);
		harness.store.setCanonicalScope(makeCanonicalScope({ fiscalPeriod: "202608" }));
		const output = await run(harness, "drenyra:revise", mission.id);
		expect(output).toContain("outside the bound scope");
		expect(machineOf(output).revised).toBe(false);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("fails closed for a mission that is not REJECTED and writes nothing", async () => {
		const root = tempRoot();
		const coordinator = new EdaMissionCoordinator(makeScopeBinding(), {
			storesRoot: root,
		});
		const mission = await coordinator.start({ intent: "monthly-close" });
		const before = await footprint(coordinator, mission.id);
		const output = await run(makeHarness(root), "drenyra:revise", mission.id);
		expect(output).toContain("only a REJECTED mission can be revised");
		expect(machineOf(output).revised).toBe(false);
		expect(await footprint(coordinator, mission.id)).toEqual(before);
	});

	it("revises a REJECTED mission: human summary plus machine JSON", async () => {
		const root = tempRoot();
		const { coordinator, mission } = await rejectedMission(root);
		const output = await run(makeHarness(root), "drenyra:revise", mission.id);
		expect(output).toContain(`drenyra:revise: mission ${mission.id}`);
		expect(output).toContain(`/drenyra:continue ${mission.id}`);
		const machine = machineOf(output);
		expect(machine).toMatchObject({
			command: "revise",
			missionId: mission.id,
			revised: true,
			previousStatus: AccountingMissionStatus.REJECTED,
			status: AccountingMissionStatus.QUEUED,
			version: mission.version + 2,
			currentStep: "bind-scope",
		});
		expect(Number.isInteger(machine.version)).toBe(true);
		const persisted = await coordinator.stores.store.findById(mission.id);
		expect(persisted?.status).toBe(AccountingMissionStatus.QUEUED);
	});
});
