import { Command } from "commander";
import { connectToDaemon } from "../../utils/client.js";
import {
  withOutput,
  type CommandOptions,
  type ListResult,
  type OutputSchema,
} from "../../output/index.js";
import { addJsonAndDaemonHostOptions } from "../../utils/command-options.js";
import type { DaemonSessionSummary } from "@getpaseo/protocol/daemon-clients";

const CLIENT_TYPES: Record<string, string> = {
  browser: "桌面/浏览器",
  cli: "CLI",
  mobile: "手机",
  mcp: "MCP",
  hub: "Hub",
};

const schema: OutputSchema<DaemonSessionSummary> = {
  idField: "sessionId",
  columns: [
    { header: "SESSION ID", field: (row) => row.sessionId },
    { header: "NAME", field: (row) => row.name ?? "-" },
    { header: "TYPE", field: (row) => CLIENT_TYPES[row.clientType] ?? row.clientType },
    { header: "VERSION", field: (row) => row.appVersion ?? "-" },
    { header: "TRANSPORT", field: (row) => row.transport },
    { header: "CONNECTED", field: (row) => row.connectedAt },
  ],
};

export function daemonClientsCommand(): Command {
  return addJsonAndDaemonHostOptions(
    new Command("clients").description("List clients currently connected to the daemon"),
  ).action(withOutput(runDaemonClientsCommand));
}

export async function runDaemonClientsCommand(
  options: CommandOptions,
  _command: Command,
): Promise<ListResult<DaemonSessionSummary>> {
  const client = await connectToDaemon({ target: options.daemonTarget });
  try {
    const { sessions } = await client.listConnectedClients();
    return {
      type: "list",
      data: sessions,
      schema,
    };
  } finally {
    await client.close();
  }
}
