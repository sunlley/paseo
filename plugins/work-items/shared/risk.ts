/** 0 read-only, 1 changes files, 2 touches the network, 3 destructive. */
export type PermissionRisk = 0 | 1 | 2 | 3;

export interface PermissionLike {
  name: string;
  kind: string;
  title?: string;
  detail?: {
    type: string;
    command?: string;
    filePath?: string;
    url?: string;
    query?: string;
  };
}

export interface PermissionSummary {
  tool: string;
  target: string;
  risk: PermissionRisk;
}

const DANGER =
  /\brm\s+-[a-z]*[rf]|--force\b|\bpush\s+-f\b|reset\s+--hard|\bclean\s+-[a-z]*f|\bdrop\s+(table|database)\b|\bmkfs\b|chmod\s+-r|\bsudo\b/i;
const NETWORK =
  /\b(curl|wget|ssh|scp)\b|\bgit\s+(push|pull|fetch|clone)\b|\b(npm|pnpm|yarn|bun)\s+(i|install|add|publish)\b|\bpip3?\s+install\b|\bgh\s+\w|https?:\/\//i;
const READ =
  /^\s*(cat|ls|pwd|echo|head|tail|wc|grep|rg|find|tree|which|git\s+(status|diff|log|show|branch)|tsc|npx\s+(vitest|tsc)|(npm|pnpm|yarn|bun)\s+(run\s+)?(test|lint|typecheck))\b/i;

/** Ranks a shell command by what running it could cost. */
export function commandRisk(command: string): PermissionRisk {
  if (DANGER.test(command)) return 3;
  if (NETWORK.test(command)) return 2;
  // A chain is only as safe as its riskiest part, so `ls && rm x` is not read-only.
  if (/[;&|>]/.test(command)) return 1;
  return READ.test(command) ? 0 : 1;
}

/** Providers prefix MCP tools (`mcp__server__tool`); the bare name is what people recognize. */
function toolLabel(name: string): string {
  const parts = name.split("__");
  return parts[parts.length - 1] || name;
}

const DETAIL_RISK: Record<string, { field: "filePath" | "query" | "url"; risk: PermissionRisk }> = {
  read: { field: "filePath", risk: 0 },
  search: { field: "query", risk: 0 },
  edit: { field: "filePath", risk: 1 },
  write: { field: "filePath", risk: 1 },
  fetch: { field: "url", risk: 2 },
};

export function summarizePermission(request: PermissionLike): PermissionSummary {
  const tool = toolLabel(request.name);
  const detail = request.detail;
  if (detail?.type === "shell" && detail.command)
    return { tool, target: detail.command, risk: commandRisk(detail.command) };
  const rule = detail ? DETAIL_RISK[detail.type] : undefined;
  const target = rule ? detail?.[rule.field] : undefined;
  if (rule && target) return { tool, target, risk: rule.risk };
  return { tool, target: request.title ?? "", risk: 1 };
}
