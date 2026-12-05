import type { WorkItem } from "../shared/work-items.js";
import {
  summarizePermission,
  type PermissionLike,
  type PermissionSummary,
} from "../shared/risk.js";

/** The parts of a daemon agent snapshot the task list reads. */
export interface TaskAgent {
  id: string;
  title: string | null;
  provider: string;
  workspaceId?: string;
  status: string;
  background?: boolean;
  archivedAt?: string | null;
  requiresAttention?: boolean;
  attentionReason?: "finished" | "error" | "permission" | null;
  attentionTimestamp?: string | null;
  activeTurn?: { startedAt: string | null } | null;
  updatedAt: string;
  lastError?: string;
  pendingPermissions: (PermissionLike & { id: string })[];
}

export type WaitReason = "permission" | "error" | "blocked" | "review" | "reply";

export interface TaskRow {
  key: string;
  agentId: string | null;
  itemId: string | null;
  title: string;
  provider: string | null;
  workspaceId: string | null;
  /** Set on rows in the waiting group. */
  reason: WaitReason | null;
  /** When the row started waiting, or started running. */
  since: string;
  progress: { done: number; total: number } | null;
  step: string | null;
  permission: (PermissionSummary & { requestId: string }) | null;
  error: string | null;
}

export interface TaskGroups {
  waiting: TaskRow[];
  running: TaskRow[];
}

const LIVE = new Set(["running", "initializing"]);

function reasonFor(agent: TaskAgent | null, item: WorkItem | null): WaitReason | null {
  if (agent?.pendingPermissions.length) return "permission";
  if (agent?.status === "error" || (agent?.requiresAttention && agent.attentionReason === "error"))
    return "error";
  if (item?.status === "blocked") return "blocked";
  if (item?.status === "needs_review") return "review";
  if (agent?.requiresAttention && agent.attentionReason === "finished")
    return item?.status === "done" ? "review" : "reply";
  return null;
}

/** Each agent's current work item: an open one wins, then the most recently updated. */
function itemsByAgent(items: readonly WorkItem[]): Map<string, WorkItem> {
  const rank = (entry: WorkItem) => `${entry.status === "done" ? 0 : 1}${entry.updatedAt}`;
  const byAgent = new Map<string, WorkItem>();
  for (const item of items) {
    if (!item.agentId) continue;
    const prev = byAgent.get(item.agentId);
    if (!prev || rank(item) > rank(prev)) byAgent.set(item.agentId, item);
  }
  return byAgent;
}

function isForeground(agent: TaskAgent): boolean {
  return !agent.background && !agent.archivedAt && agent.status !== "closed";
}

/** Title and progress come from the work item; the agent fills what it does not have. */
function itemFields(agent: TaskAgent, item: WorkItem | null) {
  return {
    itemId: item?.id ?? null,
    title: item?.title || agent.title || agent.provider,
    workspaceId: agent.workspaceId ?? item?.workspaceId ?? null,
    progress: item?.progress ?? null,
    step: item?.currentStep ?? null,
  };
}

function sinceOf(agent: TaskAgent, item: WorkItem | null, reason: WaitReason | null): string {
  if (reason) return agent.attentionTimestamp ?? item?.updatedAt ?? agent.updatedAt;
  return agent.activeTurn?.startedAt ?? agent.updatedAt;
}

function agentRow(agent: TaskAgent, item: WorkItem | null): TaskRow | null {
  if (!isForeground(agent)) return null;
  const reason = reasonFor(agent, item);
  if (!reason && !LIVE.has(agent.status)) return null;
  const request = agent.pendingPermissions[0];
  return {
    key: agent.id,
    agentId: agent.id,
    provider: agent.provider,
    ...itemFields(agent, item),
    reason,
    since: sinceOf(agent, item, reason),
    permission: request ? { ...summarizePermission(request), requestId: request.id } : null,
    error: reason === "error" ? (agent.lastError ?? null) : null,
  };
}

const ITEM_REASON: Partial<Record<WorkItem["status"], WaitReason>> = {
  blocked: "blocked",
  needs_review: "review",
};

/**
 * A work item no listed agent speaks for: logged from outside Paseo (a terminal Claude Code over
 * MCP), or left waiting by an agent that has since closed. A closed agent's item that still says
 * in progress is stale, so only its waiting states are shown.
 */
function agentlessRow(item: WorkItem, listed: ReadonlySet<string>): TaskRow | null {
  if (item.status === "done" || item.status === "todo") return null;
  if (item.agentId && (listed.has(item.agentId) || !ITEM_REASON[item.status])) return null;
  return {
    key: item.id,
    agentId: null,
    itemId: item.id,
    title: item.title,
    provider: null,
    workspaceId: item.workspaceId,
    reason: ITEM_REASON[item.status] ?? null,
    since: item.updatedAt,
    progress: item.progress,
    step: item.currentStep,
    permission: null,
    error: null,
  };
}

/**
 * One row per foreground agent that is running or waiting on the user, plus work items logged by
 * agents outside Paseo (no agent). An agent's open work item supplies the title and progress.
 */
export function buildTaskGroups(
  agents: readonly TaskAgent[],
  items: readonly WorkItem[],
): TaskGroups {
  const byAgent = itemsByAgent(items);
  const agentRows = agents
    .map((agent) => agentRow(agent, byAgent.get(agent.id) ?? null))
    .filter((row): row is TaskRow => row !== null);
  const listed = new Set(agentRows.map((row) => row.key));
  const rows = [
    ...agentRows,
    ...items.map((item) => agentlessRow(item, listed)).filter((row): row is TaskRow => !!row),
  ];
  // The longest wait first; the longest run first, so stuck work rises to the top.
  rows.sort((a, b) => a.since.localeCompare(b.since));
  return { waiting: rows.filter((row) => row.reason), running: rows.filter((row) => !row.reason) };
}
