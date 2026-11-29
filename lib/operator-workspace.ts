/**
 * Operator workspace — read-only projections of what the harness left
 * pending and where the close stands (odd/tasks/operator-workspace.md S2, S3).
 *
 * Pi operates; it never authorizes (AGENTS.md rule 1). These projections only
 * read persisted mission snapshots and report them. Wait reasons and terminal
 * states come from the pinned kernel (`waitReasonFor`, `isTerminal`); the
 * suggested human action is a pointer to an existing command, never an action.
 *
 * Fiscal convention: this module carries no money. Counts and progress are
 * JSON integers, never floats.
 */

import {
  AccountingMissionStatus,
  WaitReason,
  isTerminal,
  waitReasonFor,
  type MissionSnapshot,
  type MissionStep,
} from "drenyra-ai/missions";
import { EDA_PHASE_ORDER, type EdaPhase } from "./accounting-status.js";

/** The company + fiscal period a view is scoped to. */
export interface WorkspaceScope {
  company: string;
  fiscalPeriod: string;
}

/** One unresolved mission blocker, as the operator needs to read it. */
export interface PendingBlocker {
  id: string;
  reason: string;
  severity: "WARNING" | "ERROR" | "CRITICAL";
}

/** One non-terminal mission and the human action it waits for. */
export interface PendingMissionItem {
  missionId: string;
  intent: string;
  status: AccountingMissionStatus;
  currentStep: string;
  waitReason: WaitReason | null;
  humanAction: string;
  blockers: PendingBlocker[];
  progressDone: number;
  progressTotal: number;
  updatedAt: string;
}

export interface PendingCounts {
  total: number;
  awaitingApproval: number;
  awaitingEvidence: number;
  blocked: number;
}

/** The pending view: every non-terminal mission in scope, freshest first. */
export interface PendingView {
  company: string;
  fiscalPeriod: string;
  missions: PendingMissionItem[];
  counts: PendingCounts;
}

const BLOCKED_STATUSES: ReadonlySet<AccountingMissionStatus> = new Set([
  AccountingMissionStatus.BLOCKED,
  AccountingMissionStatus.BLOCKED_BY_GATE,
]);

function isStepDone(step: MissionStep): boolean {
  return step.status === "COMPLETED" || step.status === "SKIPPED";
}

/** Point the operator at the existing command that resolves a wait. */
function humanActionFor(mission: MissionSnapshot, wait: WaitReason | null): string {
  switch (wait) {
    case WaitReason.APPROVAL:
      return mission.intent === "monthly-close"
        ? "a professional approves (R2): /drenyra:close <approverId>"
        : `approve with /drenyra:approve ${mission.id}, or reject with /drenyra:reject ${mission.id} <reason>`;
    case WaitReason.EVIDENCE:
      return `attach evidence with /drenyra:evidence, then /drenyra:continue ${mission.id}`;
    case WaitReason.POLICY_GATE:
      return "a policy gate stopped the mission — review its blockers; the harness never overrides a gate";
    case WaitReason.EXTERNAL_SYSTEM:
      return "waiting on an external system — check /drenyra:status";
    case WaitReason.MANUAL_INTERVENTION:
      return "manual intervention required — review the blockers";
    default:
      if (mission.status === AccountingMissionStatus.REJECTED) {
        return `rejected by the approver — revise it with /drenyra:revise ${mission.id}`;
      }
      if (mission.status === AccountingMissionStatus.REVISION_REQUESTED) {
        return `revision interrupted — finish it with /drenyra:revise ${mission.id}`;
      }
      return BLOCKED_STATUSES.has(mission.status)
        ? "blocked — review the blockers"
        : `advance with /drenyra:continue ${mission.id}`;
  }
}

/**
 * Project the pending view for one company + fiscal period. Missions outside
 * the scope and terminal missions are excluded; nothing is written.
 */
export function buildPendingView(
  missions: readonly MissionSnapshot[],
  scope: WorkspaceScope,
): PendingView {
  const items: PendingMissionItem[] = missions
    .filter(
      (mission) =>
        mission.companyId === scope.company &&
        mission.fiscalPeriod === scope.fiscalPeriod &&
        !isTerminal(mission.status),
    )
    .map((mission) => {
      const wait = waitReasonFor(mission.status);
      return {
        missionId: mission.id,
        intent: mission.intent,
        status: mission.status,
        currentStep: mission.currentStep,
        waitReason: wait,
        humanAction: humanActionFor(mission, wait),
        blockers: mission.blockers
          .filter((blocker) => blocker.resolvedAt === undefined)
          .map(({ id, reason, severity }) => ({ id, reason, severity })),
        progressDone: mission.steps.filter(isStepDone).length,
        progressTotal: mission.steps.length,
        updatedAt: mission.updatedAt,
      };
    })
    .sort((a, b) =>
      a.updatedAt === b.updatedAt
        ? a.missionId.localeCompare(b.missionId)
        : b.updatedAt.localeCompare(a.updatedAt),
    );

  return {
    company: scope.company,
    fiscalPeriod: scope.fiscalPeriod,
    missions: items,
    counts: {
      total: items.length,
      awaitingApproval: items.filter((i) => i.waitReason === WaitReason.APPROVAL).length,
      awaitingEvidence: items.filter((i) => i.waitReason === WaitReason.EVIDENCE).length,
      blocked: items.filter((i) => BLOCKED_STATUSES.has(i.status)).length,
    },
  };
}

/** Human summary of the pending view. */
export function renderPendingSummary(view: PendingView): string {
  const header = `drenyra:pending — company ${view.company} · period ${view.fiscalPeriod}`;
  if (view.missions.length === 0) {
    return `${header}\nnothing pending — no open mission for this company and period`;
  }
  const c = view.counts;
  const lines = [
    header,
    `${c.total} pending · ${c.awaitingApproval} awaiting approval · ${c.awaitingEvidence} awaiting evidence · ${c.blocked} blocked`,
  ];
  for (const item of view.missions) {
    lines.push(
      `• ${item.missionId} · ${item.status} · phase ${item.currentStep || "—"} · ${item.progressDone}/${item.progressTotal}`,
    );
    for (const blocker of item.blockers) {
      lines.push(`    ! ${blocker.severity} ${blocker.reason}`);
    }
    lines.push(`    → ${item.humanAction}`);
  }
  return lines.join("\n");
}

/** How one EDA phase reads on the checklist. */
export type ChecklistMark = "done" | "current" | "failed" | "skipped" | "pending";

export interface ChecklistItem {
  phase: EdaPhase;
  name: string;
  mark: ChecklistMark;
}

/** The close checklist: the 13 EDA phases of one mission, in canonical order. */
export interface CloseChecklist {
  missionId: string;
  intent: string;
  status: AccountingMissionStatus;
  items: ChecklistItem[];
  done: number;
  total: number;
}

function markFor(step: MissionStep | undefined, isCurrent: boolean): ChecklistMark {
  switch (step?.status) {
    case "COMPLETED":
      return "done";
    case "SKIPPED":
      return "skipped";
    case "FAILED":
      return "failed";
    case "IN_PROGRESS":
      return "current";
    default:
      return isCurrent ? "current" : "pending";
  }
}

/** Project the close checklist for one mission (read-only). */
export function buildCloseChecklist(mission: MissionSnapshot): CloseChecklist {
  const stepsById = new Map(mission.steps.map((step) => [step.id, step]));
  const items = EDA_PHASE_ORDER.map((phase) => {
    const step = stepsById.get(phase);
    return {
      phase,
      name: step?.name ?? phase,
      mark: markFor(step, mission.currentStep === phase),
    };
  });
  return {
    missionId: mission.id,
    intent: mission.intent,
    status: mission.status,
    items,
    done: items.filter((i) => i.mark === "done" || i.mark === "skipped").length,
    total: items.length,
  };
}

const MARK_GLYPH: Record<ChecklistMark, string> = {
  done: "[x]",
  current: "[>]",
  failed: "[!]",
  skipped: "[-]",
  pending: "[ ]",
};

/** Checklist as plain lines: a header, then one line per phase. */
export function renderChecklistLines(checklist: CloseChecklist): string[] {
  return [
    `Close checklist · ${checklist.missionId} · ${checklist.intent} · ${checklist.status} · ${checklist.done}/${checklist.total}`,
    ...checklist.items.map((item) => `${MARK_GLYPH[item.mark]} ${item.phase}`),
  ];
}
