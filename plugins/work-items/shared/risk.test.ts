import { describe, expect, it } from "vitest";
import { commandRisk, summarizePermission } from "./risk.js";

describe("commandRisk", () => {
  it.each([
    ["ls -la", 0],
    ["git diff --stat", 0],
    ["npx vitest run plugins/work-items", 0],
    ["npm run typecheck", 0],
    ["sed -i '' s/a/b/ file.ts", 1],
    ["ls && rm notes.txt", 1],
    ["git push origin dev", 2],
    ["npm install left-pad", 2],
    ["curl https://example.com", 2],
    ["rm -rf dist", 3],
    ["git push --force origin main", 3],
    ["git reset --hard HEAD~1", 3],
    ["sudo launchctl stop x", 3],
  ] as const)("%s → %i", (command, risk) => {
    expect(commandRisk(command)).toBe(risk);
  });
});

describe("summarizePermission", () => {
  it("uses the shell command and strips the MCP prefix from the tool", () => {
    expect(
      summarizePermission({
        name: "mcp__paseo__run",
        kind: "tool",
        detail: { type: "shell", command: "rm -rf /tmp/x" },
      }),
    ).toEqual({ tool: "run", target: "rm -rf /tmp/x", risk: 3 });
  });

  it("treats reads as read-only, edits as file changes and fetches as network", () => {
    const of = (type: string, extra: object) =>
      summarizePermission({ name: "T", kind: "tool", detail: { type, ...extra } }).risk;
    expect(of("read", { filePath: "a.ts" })).toBe(0);
    expect(of("edit", { filePath: "a.ts" })).toBe(1);
    expect(of("fetch", { url: "https://x" })).toBe(2);
  });

  it("falls back to the title and a file-change risk when the request has no detail", () => {
    expect(summarizePermission({ name: "ExitPlanMode", kind: "plan", title: "Plan" })).toEqual({
      tool: "ExitPlanMode",
      target: "Plan",
      risk: 1,
    });
  });
});
