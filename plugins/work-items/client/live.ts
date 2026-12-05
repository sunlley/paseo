import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { WorkItem } from "../shared/work-items.js";
import { buildTaskGroups, type TaskAgent, type TaskGroups } from "./tasks.js";

interface LiveState {
  agents: ReadonlyMap<string, TaskAgent>;
  items: readonly WorkItem[];
}

// ponytail: one store per bundle, fed by this installation's host. A view spanning several hosts
// would need one store per host; add that when multi-host workbenches matter.
let state: LiveState = { agents: new Map(), items: [] };
const listeners = new Set<() => void>();

function set(next: LiveState): void {
  state = next;
  for (const listener of listeners) listener();
}

/** Agent snapshots and work items, kept by the plugin's client entry and read by its views. */
export const live = {
  get: (): LiveState => state,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  resetAgents(agents: readonly TaskAgent[]): void {
    set({ ...state, agents: new Map(agents.map((agent) => [agent.id, agent])) });
  },
  upsertAgent(agent: TaskAgent): void {
    set({ ...state, agents: new Map(state.agents).set(agent.id, agent) });
  },
  removeAgent(id: string): void {
    if (!state.agents.has(id)) return;
    const agents = new Map(state.agents);
    agents.delete(id);
    set({ ...state, agents });
  },
  setItems(items: readonly WorkItem[]): void {
    set({ ...state, items });
  },
};

export function useTaskGroups(): TaskGroups {
  const current = useSyncExternalStore(live.subscribe, live.get, live.get);
  return useMemo(() => buildTaskGroups([...current.agents.values()], current.items), [current]);
}

/** Re-renders on an interval so "waiting 12 min" keeps counting. */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
