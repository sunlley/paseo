import { defineRpc, defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

export const WorkItemKindSchema = z.enum(["feature", "bug"]);
export const WorkItemStatusSchema = z.enum([
  "todo",
  "in_progress",
  "needs_review",
  "blocked",
  "done",
]);

export const WorkItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  kind: WorkItemKindSchema,
  status: WorkItemStatusSchema,
  /** The agent (session) that created it; the composer pill of that agent shows it. */
  agentId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  /** A blocker, or what the user should check, in one line. */
  note: z.string().nullable(),
  /** Mirrors the creating agent's todo list (the "Tasks" pill), so agents never maintain it. */
  progress: z.object({ done: z.number().int(), total: z.number().int() }).nullable(),
  currentStep: z.string().nullable(),
  pr: z.object({ url: z.string(), number: z.number().nullable(), merged: z.boolean() }).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
});

export type WorkItem = z.infer<typeof WorkItemSchema>;
export type WorkItemKind = z.infer<typeof WorkItemKindSchema>;
export type WorkItemStatus = z.infer<typeof WorkItemStatusSchema>;

export const WorkItemFileSchema = z.object({
  version: z.literal(1),
  items: z.array(WorkItemSchema),
});

/** Every change pushes the whole list; it stays small because done items are pruned. */
export const watchWorkItems = defineSubscription({
  name: "work-items.watch",
  input: z.object({}),
  event: z.object({ items: z.array(WorkItemSchema) }),
});

// Called by `paseo work-items mcp`, the stdio MCP server that gives agents started outside Paseo
// (a Claude Code in a terminal) the same tools. They have no Paseo agent, so they pass their cwd.
export const createExternalWorkItem = defineRpc({
  name: "work-items.create",
  input: z.object({
    cwd: z.string(),
    title: z.string().trim().min(1).max(120),
    kind: WorkItemKindSchema,
  }),
  output: z.object({ id: z.string() }),
});

export const updateExternalWorkItem = defineRpc({
  name: "work-items.update",
  input: z.object({
    id: z.string(),
    status: WorkItemStatusSchema.optional(),
    note: z.string().max(200).nullable().optional(),
    title: z.string().trim().min(1).max(120).optional(),
  }),
  output: z.object({ id: z.string() }),
});

export const listExternalWorkItems = defineRpc({
  name: "work-items.list",
  input: z.object({ cwd: z.string() }),
  output: z.object({ items: z.array(WorkItemSchema) }),
});
