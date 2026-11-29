/**
 * Operator workspace — pending viewer, close checklist, live widget, and the
 * grouped command palette (odd/tasks/operator-workspace.md S2–S5).
 *
 * Thin handlers only (AGENTS.md "Where Changes Belong"): projections live in
 * lib/operator-workspace.ts and read the durable mission snapshots. Nothing
 * here writes mission state, authorizes, or approves. The live widget is a
 * best-effort mirror: a host without `ctx.ui`, a missing scope, or a store
 * error clears it and never throws into Pi.
 *
 * Fiscal convention: no money is handled here; counts are JSON integers.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { MissionSnapshot } from "drenyra-ai/missions";
import { createDurableMissionStores } from "../lib/mission-store.js";
import { findActiveEdaMission } from "../lib/mission-commands.js";
import {
  buildCloseChecklist,
  buildPendingView,
  renderChecklistLines,
  renderPendingSummary,
} from "../lib/operator-workspace.js";
import type { ScopeGuard } from "./scope-guard.js";

// ─── Structural slice of the Pi ExtensionAPI (register.ts idiom) ────────────

/** The `ctx.ui` methods this module uses; every one is optional at runtime. */
export interface WorkspaceUi {
  setWidget?(key: string, content: string[] | undefined): void;
  setStatus?(key: string, text: string | undefined): void;
  select?(title: string, options: string[]): Promise<string | undefined>;
  setEditorText?(text: string): void;
  notify?(message: string, type?: "info" | "warning" | "error"): void;
}

export interface WorkspaceContext {
  cwd?: string;
  ui?: WorkspaceUi;
}

export interface WorkspaceExtensionApi {
  registerCommand(
    name: string,
    options: {
      description?: string;
      handler: (args: string, ctx: WorkspaceContext) => Promise<void>;
    },
  ): void;
  on(event: string, handler: (event: unknown, ctx: unknown) => void): void;
}

export interface OperatorWorkspaceDeps {
  scopeGuard: ScopeGuard;
  /** Durable mission store root (`.local/missions/...`). */
  storesRoot: string;
  /** Machine output serializer shared with register.ts (BigInt-safe). */
  stringifyMachine(value: unknown): string;
}

/** Widget and status keys owned by this module. */
export const WORKSPACE_WIDGET_KEY = "drenyra-close";
export const WORKSPACE_STATUS_KEY = "drenyra-pending";

/** One palette entry: the slash command and what it does. */
export interface PaletteEntry {
  command: string;
  description: string;
}

export interface PaletteGroup {
  group: string;
  entries: PaletteEntry[];
}

/**
 * Every `/drenyra:*` command grouped by the Drenyra method (docs/method.md).
 * CDA has no chain yet, so the palette shows no CDA group rather than invent
 * one. A test pins that every registered command appears exactly once.
 */
export const PALETTE_GROUPS: readonly PaletteGroup[] = [
  {
    group: "Setup",
    entries: [
      { command: "/drenyra:company", description: "Set the company (RUC)" },
      { command: "/drenyra:period", description: "Set the fiscal period (YYYYMM)" },
      { command: "/drenyra:scope", description: "Read or set the 10-element canonical scope" },
      { command: "/drenyra:context", description: "Show company, period, and institutional context" },
      { command: "/drenyra:persona", description: "Toggle the fiscal persona" },
      { command: "/drenyra:mode", description: "Show or switch the operation mode" },
      { command: "/drenyra:install", description: "Install the harness assets" },
      { command: "/drenyra:sync", description: "Sync the installed assets" },
    ],
  },
  {
    group: "EDA · missions",
    entries: [
      { command: "/drenyra:mission", description: "Start an EDA mission for an intent" },
      { command: "/drenyra:continue", description: "Advance a mission one phase" },
      { command: "/drenyra:approve", description: "Approve a mission awaiting approval" },
      { command: "/drenyra:reject", description: "Reject a mission awaiting approval, with a reason" },
      { command: "/drenyra:revise", description: "Revise a rejected mission so it can resume" },
      { command: "/drenyra:resume", description: "Resume a mission after a restart" },
      { command: "/drenyra:pending", description: "What is waiting on a human in this period" },
      { command: "/drenyra:checklist", description: "The active mission's 13-phase close checklist" },
      { command: "/drenyra:evidence", description: "Run the evidence chain" },
    ],
  },
  {
    group: "RDA · chains and receipts",
    entries: [
      { command: "/drenyra:close", description: "Run the monthly close (R2 approver required)" },
      { command: "/drenyra:reconcile", description: "Run the reconcile chain" },
      { command: "/drenyra:verify", description: "Run the verify chain" },
      { command: "/drenyra:receipt", description: "Show or verify a signed receipt" },
    ],
  },
  {
    group: "Diagnostics",
    entries: [
      { command: "/drenyra:status", description: "Runtime, scope, and mission status" },
      { command: "/drenyra:doctor", description: "Verify the pinned runtime" },
      { command: "/drenyra:preflight", description: "Runtime plus scope pre-flight" },
      { command: "/drenyra:capabilities", description: "Engine and harness capabilities" },
      { command: "/drenyra:models", description: "Agent model registry" },
      { command: "/drenyra:palette", description: "This palette" },
    ],
  },
];

/** The palette as `select` options: `Group · /command — description`. */
export function paletteOptions(groups: readonly PaletteGroup[] = PALETTE_GROUPS): string[] {
  return groups.flatMap((group) =>
    group.entries.map((entry) => `${group.group} · ${entry.command} — ${entry.description}`),
  );
}

/** The command a palette option names, or undefined for foreign text. */
export function commandFromOption(option: string): string | undefined {
  const match = /\s(\/drenyra:[a-z-]+)\s—\s/.exec(option);
  return match?.[1];
}

function renderPaletteText(): string {
  const lines = ["drenyra:palette — every command, by method phase"];
  for (const group of PALETTE_GROUPS) {
    lines.push("", group.group);
    for (const entry of group.entries) {
      lines.push(`  ${entry.command.padEnd(22)} ${entry.description}`);
    }
  }
  return lines.join("\n");
}

function asWorkspaceContext(ctx: unknown): WorkspaceContext {
  return typeof ctx === "object" && ctx !== null ? (ctx as WorkspaceContext) : {};
}

/**
 * Register the workspace commands and the live widget refresh. Returns the
 * refresh so commands that change the scope or a mission can call it after
 * they run (it never rejects).
 */
export function registerOperatorWorkspace(
  pi: WorkspaceExtensionApi,
  deps: OperatorWorkspaceDeps,
): (ctx: unknown) => Promise<void> {
  const { scopeGuard, storesRoot } = deps;

  async function listMissions(): Promise<MissionSnapshot[]> {
    if (!existsSync(join(storesRoot, ".local", "missions", "snapshots"))) {
      return [];
    }
    return createDurableMissionStores(storesRoot).store.list();
  }

  async function pendingHandler(_args: string, _ctx: WorkspaceContext): Promise<void> {
    const outcome = scopeGuard.evaluate("drenyra:pending");
    if (!outcome.ok || outcome.binding === undefined) {
      console.log(`drenyra:pending: ${outcome.error ?? "canonical scope invalid — re-bind via /drenyra:scope"}`);
      return;
    }
    const view = buildPendingView(await listMissions(), {
      company: outcome.binding.scope.company,
      fiscalPeriod: outcome.binding.scope.fiscalPeriod,
    });
    console.log(renderPendingSummary(view));
    console.log(deps.stringifyMachine(view));
  }

  async function checklistHandler(_args: string, _ctx: WorkspaceContext): Promise<void> {
    const outcome = scopeGuard.evaluate("drenyra:checklist");
    if (!outcome.ok || outcome.binding === undefined) {
      console.log(`drenyra:checklist: ${outcome.error ?? "canonical scope invalid — re-bind via /drenyra:scope"}`);
      return;
    }
    const mission = (await listMissions()).length === 0
      ? undefined
      : await findActiveEdaMission(outcome.binding, storesRoot);
    if (mission === undefined) {
      console.log(
        "drenyra:checklist: no active mission for the bound company + fiscal period — start one with /drenyra:mission <intent>",
      );
      console.log(deps.stringifyMachine({ mission: null }));
      return;
    }
    const checklist = buildCloseChecklist(mission);
    console.log(renderChecklistLines(checklist).join("\n"));
    console.log(deps.stringifyMachine(checklist));
  }

  async function paletteHandler(_args: string, ctx: WorkspaceContext): Promise<void> {
    const ui = ctx.ui;
    if (ui?.select !== undefined && ui.setEditorText !== undefined) {
      const choice = await ui.select("Drenyra commands", paletteOptions());
      const command = choice === undefined ? undefined : commandFromOption(choice);
      if (command !== undefined) {
        ui.setEditorText(`${command} `);
      }
      return;
    }
    console.log(renderPaletteText());
  }

  /**
   * Mirror the pending count and the active checklist into the host UI.
   * Best effort: any failure clears both and is swallowed, so the workspace
   * never blocks Pi or a command.
   */
  async function refreshWorkspace(ui: WorkspaceUi | undefined): Promise<void> {
    if (ui === undefined || (ui.setWidget === undefined && ui.setStatus === undefined)) {
      return;
    }
    try {
      const outcome = scopeGuard.evaluate("drenyra:pending");
      if (!outcome.ok || outcome.binding === undefined) {
        ui.setWidget?.(WORKSPACE_WIDGET_KEY, undefined);
        ui.setStatus?.(WORKSPACE_STATUS_KEY, "drenyra: scope incomplete");
        return;
      }
      const missions = await listMissions();
      const view = buildPendingView(missions, {
        company: outcome.binding.scope.company,
        fiscalPeriod: outcome.binding.scope.fiscalPeriod,
      });
      const c = view.counts;
      ui.setStatus?.(
        WORKSPACE_STATUS_KEY,
        c.total === 0
          ? "drenyra: nothing pending"
          : `drenyra: ${c.total} pending · ${c.awaitingApproval} approval · ${c.awaitingEvidence} evidence`,
      );
      const active = missions.length === 0 ? undefined : await findActiveEdaMission(outcome.binding, storesRoot);
      ui.setWidget?.(
        WORKSPACE_WIDGET_KEY,
        active === undefined ? undefined : renderChecklistLines(buildCloseChecklist(active)),
      );
    } catch {
      try {
        ui.setWidget?.(WORKSPACE_WIDGET_KEY, undefined);
        ui.setStatus?.(WORKSPACE_STATUS_KEY, "drenyra: workspace unavailable");
      } catch {
        // The host UI itself failed; there is nothing left to report to.
      }
    }
  }

  pi.registerCommand("drenyra:pending", {
    description:
      "List every open mission in the bound company and period with what it waits for (read-only; structured JSON + human summary).",
    handler: pendingHandler,
  });
  pi.registerCommand("drenyra:checklist", {
    description:
      "Show the active mission's 13 EDA phases as a close checklist (read-only; structured JSON + human summary).",
    handler: checklistHandler,
  });
  pi.registerCommand("drenyra:palette", {
    description: "Every Drenyra command grouped by method phase; pick one to put it in the editor.",
    handler: paletteHandler,
  });

  for (const event of ["session_start", "agent_end"]) {
    // Returns the refresh promise: a host that awaits handlers waits for it,
    // one that ignores the result loses nothing (refresh never rejects).
    pi.on(event, (_event, ctx) => refreshWorkspace(asWorkspaceContext(ctx).ui));
  }
  return (ctx: unknown) => refreshWorkspace(asWorkspaceContext(ctx).ui);
}
