import { describe, expect, it } from "vitest";
import type { WorkItem } from "../shared/work-items.js";
import { buildTaskGroups, type TaskAgent } from "./tasks.js";

const T = (m: number) => new Date(Date.UTC(2026, 11, 5, 10, m)).toISOString();

function agent(input: Partial<TaskAgent> & { id: string }): TaskAgent {
  return {
    title: input.id,
    provider: "claude",
    workspaceId: "ws-1",
    status: "idle",
    updatedAt: T(0),
    pendingPermissions: [],
    ...input,
  };
}

function item(input: Partial<WorkItem> & { id: string }): WorkItem {
  return {
    title: input.id,
    kind: "feature",
    status: "in_progress",
    agentId: null,
    workspaceId: "ws-1",
    note: null,
    progress: null,
    currentStep: null,
    pr: null,
    createdAt: T(0),
    updatedAt: T(0),
    completedAt: null,
    ...input,
  };
}

describe("buildTaskGroups", () => {
  it("sorts waiting agents by how long they have waited and names the reason", () => {
    const { waiting, running } = buildTaskGroups(
      [
        agent({
          id: "perm",
          status: "running",
          attentionTimestamp: T(9),
          pendingPermissions: [
            {
              id: "r1",
              name: "Bash",
              kind: "tool",
              detail: { type: "shell", command: "rm -rf x" },
            },
          ],
        }),
        agent({ id: "err", status: "error", attentionTimestamp: T(3), lastError: "boom" }),
        agent({
          id: "asks",
          requiresAttention: true,
          attentionReason: "finished",
          attentionTimestamp: T(5),
        }),
        agent({ id: "idle" }),
      ],
      [],
    );
    expect(waiting.map((row) => [row.key, row.reason])).toEqual([
      ["err", "error"],
      ["asks", "reply"],
      ["perm", "permission"],
    ]);
    expect(waiting[0]?.error).toBe("boom");
    expect(waiting[2]?.permission).toEqual({
      tool: "Bash",
      target: "rm -rf x",
      risk: 3,
      requestId: "r1",
    });
    expect(running).toEqual([]);
  });

  it("takes title and progress from the agent's open work item", () => {
    const { running } = buildTaskGroups(
      [agent({ id: "a", status: "running", title: "Session" })],
      [
        item({ id: "old", agentId: "a", status: "done", title: "Old", updatedAt: T(8) }),
        item({
          id: "cur",
          agentId: "a",
          title: "Current",
          progress: { done: 2, total: 5 },
          currentStep: "Testing",
        }),
      ],
    );
    expect(running[0]).toMatchObject({
      itemId: "cur",
      title: "Current",
      progress: { done: 2, total: 5 },
      step: "Testing",
    });
  });

  it("marks a finished turn on a done item as ready for review", () => {
    const { waiting } = buildTaskGroups(
      [agent({ id: "a", requiresAttention: true, attentionReason: "finished" })],
      [item({ id: "i", agentId: "a", status: "done" })],
    );
    expect(waiting[0]?.reason).toBe("review");
  });

  it("skips background, archived and closed agents", () => {
    const groups = buildTaskGroups(
      [
        agent({ id: "bg", status: "running", background: true }),
        agent({ id: "arch", status: "running", archivedAt: T(1) }),
        agent({
          id: "closed",
          status: "closed",
          requiresAttention: true,
          attentionReason: "error",
        }),
      ],
      [],
    );
    expect(groups).toEqual({ waiting: [], running: [] });
  });

  it("keeps a waiting work item whose agent is no longer listed, but not a stale running one", () => {
    const { waiting, running } = buildTaskGroups(
      [agent({ id: "gone", status: "closed" })],
      [
        item({ id: "review", agentId: "gone", status: "needs_review" }),
        item({ id: "stale", agentId: "gone", status: "in_progress" }),
      ],
    );
    expect(waiting.map((row) => row.key)).toEqual(["review"]);
    expect(waiting[0]).toMatchObject({ agentId: null, itemId: "review", reason: "review" });
    expect(running).toEqual([]);
  });

  it("lists open work items logged from outside Paseo", () => {
    const { waiting, running } = buildTaskGroups(
      [],
      [
        item({ id: "terminal" }),
        item({ id: "review", status: "needs_review" }),
        item({ id: "later", status: "todo" }),
        item({ id: "done", status: "done" }),
      ],
    );
    expect(running.map((row) => row.key)).toEqual(["terminal"]);
    expect(waiting.map((row) => [row.key, row.reason])).toEqual([["review", "review"]]);
  });
});
