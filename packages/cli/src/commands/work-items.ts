import { createInterface } from "node:readline";
import { Command } from "commander";
import { connectToDaemon } from "../utils/client.js";
import { addDaemonHostOption, withGlobalOptions } from "../utils/command-options.js";
import type { DaemonTarget } from "../utils/daemon-target.js";

// A stdio MCP server that gives agents started outside Paseo (e.g. Claude Code in a terminal) the
// work-item tools Paseo agents get from the built-in work-items plugin. It only forwards to the
// plugin's RPCs; the daemon owns the data. One process per agent session, so the session's
// current item lives in this process.
//
//   claude mcp add -s user paseo-work-items -- paseo work-items mcp

const PLUGIN_ID = "work-items";
const STATUSES = ["todo", "in_progress", "needs_review", "blocked", "done"];

const TOOLS = [
  {
    name: "create_work_item",
    description:
      "Create a Paseo work item for the feature or bug fix you are about to work on. It shows in Paseo under this workspace.",
    inputSchema: {
      type: "object",
      properties: {
        title: {
          type: "string",
          minLength: 1,
          maxLength: 120,
          description: "Short title, in the user's language",
        },
        kind: { type: "string", enum: ["feature", "bug"] },
      },
      required: ["title", "kind"],
    },
  },
  {
    name: "update_work_item",
    description:
      "Update a Paseo work item. Omit id to update the item you created in this session. Use needs_review when waiting for the user, blocked (with a note) when stuck, done when finished.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Work item id; defaults to this session's item" },
        status: { type: "string", enum: STATUSES },
        note: {
          type: ["string", "null"],
          maxLength: 200,
          description: "One line: blocker or what to check",
        },
        title: { type: "string", minLength: 1, maxLength: 120 },
      },
    },
  },
  {
    name: "list_work_items",
    description: "List Paseo work items in this workspace.",
    inputSchema: { type: "object", properties: {} },
  },
];

const INSTRUCTIONS =
  "Before you start implementing a new feature or fixing a bug, call create_work_item. Keep it current with update_work_item: needs_review when waiting for the user, blocked with a note when stuck, done when finished. Do not create work items for questions, research or chores.";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: { name?: string; arguments?: Record<string, unknown>; protocolVersion?: string };
}

export function createWorkItemsCommand(): Command {
  const command = new Command("work-items").description("Paseo work items");
  command.addCommand(
    addDaemonHostOption(
      new Command("mcp").description("Run a stdio MCP server with the work-item tools"),
    ).action(
      withGlobalOptions((options: { daemonTarget: DaemonTarget }) => runMcp(options.daemonTarget)),
    ),
  );
  return command;
}

async function invoke(target: DaemonTarget, method: string, input: unknown): Promise<unknown> {
  const client = await connectToDaemon({ target });
  try {
    return await client.invokePluginRpc(PLUGIN_ID, method, input);
  } finally {
    await client.close();
  }
}

async function runMcp(target: DaemonTarget): Promise<void> {
  const cwd = process.cwd();
  let currentId: string | null = null;

  async function callTool(name: string, args: Record<string, unknown>): Promise<unknown> {
    if (name === "create_work_item") {
      const result = (await invoke(target, "work-items.create", { cwd, ...args })) as {
        id: string;
      };
      currentId = result.id;
      return result;
    }
    if (name === "update_work_item") {
      const id = (args.id as string | undefined) ?? currentId;
      if (!id) throw new Error("You have no work item to update; create one first.");
      const result = await invoke(target, "work-items.update", { ...args, id });
      if (args.status === "done" && id === currentId) currentId = null;
      return result;
    }
    if (name === "list_work_items") return invoke(target, "work-items.list", { cwd });
    throw new Error(`Unknown tool ${name}`);
  }

  function send(message: unknown): void {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  }

  async function handle(request: JsonRpcRequest): Promise<void> {
    if (request.id === undefined) return; // notifications need no answer
    const reply = (result: unknown) => send({ jsonrpc: "2.0", id: request.id, result });
    switch (request.method) {
      case "initialize":
        return reply({
          protocolVersion: request.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "paseo-work-items", version: "1.0.0" },
          instructions: INSTRUCTIONS,
        });
      case "ping":
        return reply({});
      case "tools/list":
        return reply({ tools: TOOLS });
      case "tools/call":
        try {
          const result = await callTool(
            request.params?.name ?? "",
            request.params?.arguments ?? {},
          );
          return reply({
            content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
            structuredContent: result,
          });
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          return reply({ content: [{ type: "text", text }], isError: true });
        }
      default:
        send({
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32601, message: `Method not found: ${request.method}` },
        });
    }
  }

  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(line) as JsonRpcRequest;
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      continue;
    }
    await handle(request);
  }
}
