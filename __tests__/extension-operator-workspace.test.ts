/**
 * Operator workspace commands and live widget (odd/tasks/operator-workspace.md
 * S2–S5), exercised through the real extension registration.
 *
 * Fiscal convention: no money here; counts are JSON integers.
 */

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AccountingMissionStatus } from "drenyra-ai/missions";
import {
  drenyraShellExtension,
  registerDrenyraShellExtension,
  type PiExtensionApi,
} from "../extensions/register.js";
import {
  PALETTE_GROUPS,
  WORKSPACE_STATUS_KEY,
  WORKSPACE_WIDGET_KEY,
  commandFromOption,
  paletteOptions,
  type WorkspaceContext,
} from "../extensions/operator-workspace.js";
import { policyForCommand } from "../extensions/scope-guard.js";
import { createEdaSteps } from "../lib/accounting-status.js";
import { createDurableMissionStores } from "../lib/mission-store.js";
import { ScopeContextStore } from "../runtime/context.js";
import { makeCanonicalScope, makeMission } from "./helpers/authority-fixtures.js";

type Handler = (args: string, ctx: WorkspaceContext) => Promise<void>;
type EventHandler = (event: unknown, ctx: unknown) => unknown;

interface Harness {
  commands: Map<string, Handler>;
  events: Map<string, EventHandler[]>;
  store: ScopeContextStore;
  root: string;
}

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function makeHarness(): Harness {
  const root = mkdtempSync(join(tmpdir(), "drenyra-workspace-"));
  roots.push(root);
  const commands = new Map<string, Handler>();
  const events = new Map<string, EventHandler[]>();
  const pi: PiExtensionApi = {
    registerCommand(name, options) {
      commands.set(name, options.handler as Handler);
    },
    on(event, handler) {
      events.set(event, [...(events.get(event) ?? []), handler]);
    },
    registerTool() {},
  };
  const store = new ScopeContextStore(join(root, "context.json"));
  registerDrenyraShellExtension(pi, { contextStore: store, storesRoot: root });
  return { commands, events, store, root };
}

async function run(h: Harness, name: string, ctx: WorkspaceContext = {}): Promise<string> {
  let out = "";
  const original = console.log;
  console.log = (line: unknown) => {
    out += `${String(line)}\n`;
  };
  try {
    await h.commands.get(name)!("", { cwd: h.root, ...ctx });
  } finally {
    console.log = original;
  }
  return out;
}

function machine(out: string): Record<string, unknown> {
  const lines = out.split("\n");
  return JSON.parse(lines.slice(lines.findIndex((l) => l.startsWith("{"))).join("\n"));
}

async function seed(root: string, missions: ReturnType<typeof makeMission>[]): Promise<void> {
  const stores = createDurableMissionStores(root);
  for (const mission of missions) await stores.store.save(mission);
}

function fakeUi() {
  const widgets = new Map<string, string[] | undefined>();
  const statuses = new Map<string, string | undefined>();
  return {
    widgets,
    statuses,
    ui: {
      setWidget: (key: string, content: string[] | undefined) => void widgets.set(key, content),
      setStatus: (key: string, text: string | undefined) => void statuses.set(key, text),
    },
  };
}

async function fire(h: Harness, event: string, ctx: WorkspaceContext): Promise<void> {
  for (const handler of h.events.get(event) ?? []) await handler(undefined, ctx);
}

describe("/drenyra:pending (S2)", () => {
  it("fails closed without a complete canonical scope and writes nothing", async () => {
    const h = makeHarness();
    const out = await run(h, "drenyra:pending");
    expect(out).toContain("drenyra:pending:");
    expect(out).toContain("missing");
    expect(readdirSync(h.root)).toEqual([]);
  });

  it("lists the open missions of the bound scope with summary and machine JSON", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    await seed(h.root, [
      makeMission({
        id: "m-approval",
        status: AccountingMissionStatus.AWAITING_APPROVAL,
        currentStep: "approve",
        steps: createEdaSteps("monthly-close"),
      }),
      makeMission({ id: "m-done", status: AccountingMissionStatus.COMPLETED }),
    ]);
    const out = await run(h, "drenyra:pending");
    expect(out).toContain("1 pending · 1 awaiting approval");
    expect(out).toContain("m-approval · AWAITING_APPROVAL · phase approve");
    const view = machine(out) as { missions: { missionId: string }[]; counts: { total: number } };
    expect(view.missions.map((m) => m.missionId)).toEqual(["m-approval"]);
    expect(view.counts.total).toBe(1);
  });

  it("says nothing is pending on a fresh workspace without creating the store layout", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    const out = await run(h, "drenyra:pending");
    expect(out).toContain("nothing pending");
    expect(readdirSync(h.root)).toEqual(["context.json"]);
  });
});

describe("/drenyra:checklist (S3)", () => {
  it("renders the active mission's 13 phases", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    const steps = createEdaSteps("monthly-close").map((s) =>
      s.id === "intake" ? { ...s, status: "COMPLETED" as const } : s,
    );
    await seed(h.root, [makeMission({ id: "m-1", currentStep: "bind-scope", steps })]);
    const out = await run(h, "drenyra:checklist");
    expect(out).toContain("Close checklist · m-1 · monthly-close · RUNNING · 1/13");
    expect(out).toContain("[x] intake");
    expect(out).toContain("[>] bind-scope");
    expect((machine(out) as { total: number }).total).toBe(13);
  });

  it("reports no active mission with a null machine result", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    const out = await run(h, "drenyra:checklist");
    expect(out).toContain("no active mission");
    expect(machine(out)).toEqual({ mission: null });
  });

  it("fails closed without a complete scope", async () => {
    const out = await run(makeHarness(), "drenyra:checklist");
    expect(out).toContain("drenyra:checklist:");
    expect(out).toContain("missing");
  });
});

describe("live workspace widget (S4)", () => {
  it("mirrors the pending count and checklist on session_start and agent_end", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    const { ui, widgets, statuses } = fakeUi();
    await fire(h, "session_start", { ui });
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: nothing pending");
    expect(widgets.get(WORKSPACE_WIDGET_KEY)).toBeUndefined();

    await seed(h.root, [
      makeMission({
        id: "m-ev",
        status: AccountingMissionStatus.WAITING_FOR_EVIDENCE,
        currentStep: "ingest",
        steps: createEdaSteps("monthly-close"),
      }),
    ]);
    await fire(h, "agent_end", { ui });
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: 1 pending · 0 approval · 1 evidence");
    expect(widgets.get(WORKSPACE_WIDGET_KEY)?.[0]).toContain("Close checklist · m-ev");
  });

  it("refreshes right after a command binds the scope or starts a mission, without waiting for an agent run", async () => {
    const h = makeHarness();
    const { ui, widgets, statuses } = fakeUi();
    await fire(h, "session_start", { ui });
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: scope incomplete");

    const silence = console.log;
    console.log = () => {};
    try {
      await h.commands.get("drenyra:scope")!(
        "set acme acme-accounting 20123456786 202507 general-ledger monthly-close " +
          `${"a".repeat(64)} policies.v1 alice EXECUTE`,
        { cwd: h.root, ui },
      );
      expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: nothing pending");

      await h.commands.get("drenyra:mission")!("monthly-close", { cwd: h.root, ui });
    } finally {
      console.log = silence;
    }
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: 1 pending · 0 approval · 0 evidence");
    expect(widgets.get(WORKSPACE_WIDGET_KEY)?.[1]).toBe("[>] intake");
  });

  it("reports an incomplete scope and clears the widget", async () => {
    const h = makeHarness();
    const { ui, widgets, statuses } = fakeUi();
    widgets.set(WORKSPACE_WIDGET_KEY, ["stale"]);
    await fire(h, "session_start", { ui });
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: scope incomplete");
    expect(widgets.get(WORKSPACE_WIDGET_KEY)).toBeUndefined();
  });

  it("never throws when the host has no ui, or the store is corrupt", async () => {
    const h = makeHarness();
    h.store.setCanonicalScope(makeCanonicalScope());
    await expect(fire(h, "session_start", {})).resolves.toBeUndefined();

    const { mkdirSync, writeFileSync } = await import("node:fs");
    const dir = join(h.root, ".local", "missions", "snapshots");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "broken.json"), "{not json");
    const { ui, statuses } = fakeUi();
    await expect(fire(h, "agent_end", { ui })).resolves.toBeUndefined();
    expect(statuses.get(WORKSPACE_STATUS_KEY)).toBe("drenyra: workspace unavailable");
  });
});

describe("/drenyra:palette (S5)", () => {
  it("lists every registered command exactly once", () => {
    const inPalette = PALETTE_GROUPS.flatMap((g) => g.entries.map((e) => e.command));
    expect([...inPalette].sort()).toEqual([...drenyraShellExtension.commands].sort());
    expect(new Set(inPalette).size).toBe(inPalette.length);
  });

  it("puts the chosen command in the editor when the host can select", async () => {
    const h = makeHarness();
    let editor = "";
    let offered: string[] = [];
    await run(h, "drenyra:palette", {
      ui: {
        select: async (_title, options) => {
          offered = options;
          return options.find((o) => o.includes("/drenyra:pending"));
        },
        setEditorText: (text) => {
          editor = text;
        },
      },
    });
    expect(offered).toEqual(paletteOptions());
    expect(editor).toBe("/drenyra:pending ");
  });

  it("leaves the editor alone when the operator cancels", async () => {
    let touched = false;
    await run(makeHarness(), "drenyra:palette", {
      ui: { select: async () => undefined, setEditorText: () => void (touched = true) },
    });
    expect(touched).toBe(false);
  });

  it("prints the grouped list without a selecting host, and needs no scope", async () => {
    const out = await run(makeHarness(), "drenyra:palette");
    expect(out).toContain("drenyra:palette — every command, by method phase");
    expect(out).toContain("EDA · missions");
    expect(out).toContain("RDA · chains and receipts");
    expect(policyForCommand("drenyra:palette")).toBe("pre-scope");
    expect(policyForCommand("drenyra:pending")).toBe("requires-scope");
    expect(policyForCommand("drenyra:checklist")).toBe("requires-scope");
  });

  it("lists /drenyra:revise, /drenyra:approve and /drenyra:reject in the EDA group, all requiring scope", () => {
    const eda = PALETTE_GROUPS.find((g) => g.group === "EDA · missions");
    for (const name of ["revise", "approve", "reject"]) {
      expect(eda?.entries.map((e) => e.command)).toContain(`/drenyra:${name}`);
      expect(policyForCommand(`drenyra:${name}`)).toBe("requires-scope");
    }
  });

  it("maps an option back to its command", () => {
    expect(commandFromOption("Diagnostics · /drenyra:doctor — Verify the pinned runtime")).toBe("/drenyra:doctor");
    expect(commandFromOption("free text")).toBeUndefined();
  });
});
