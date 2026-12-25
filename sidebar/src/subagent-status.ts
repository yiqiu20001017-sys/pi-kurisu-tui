import { readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

export type SubagentStatus = {
  id: string;
  agent: string;
  state: string;
  currentTool?: string;
  progress?: string;
};

type StatusFile = {
  runId?: unknown;
  sessionId?: unknown;
  state?: unknown;
  agent?: unknown;
  description?: unknown;
  currentTool?: unknown;
  progressText?: unknown;
  steps?: unknown;
};

function asyncRunsRoot(): string {
  const configured = process.env.PI_SUBAGENTS_TEMP_ROOT?.trim();
  const root = configured ? resolve(configured) : join(tmpdir(), `pi-subagents-uid-${process.getuid?.() ?? "unknown"}`);
  return join(root, "async-subagent-runs");
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function activeState(value: unknown): boolean {
  return value === "running" || value === "queued" || value === "pending";
}

function currentStep(status: StatusFile): Record<string, unknown> | undefined {
  if (!Array.isArray(status.steps)) return undefined;
  const step = status.steps.find((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
    return activeState((entry as Record<string, unknown>).status);
  });
  return step && typeof step === "object" && !Array.isArray(step) ? step as Record<string, unknown> : undefined;
}

export function readActiveSubagents(sessionId?: string): readonly SubagentStatus[] {
  const root = asyncRunsRoot();
  let entries: string[];
  try {
    entries = readdirSync(root);
  } catch {
    return [];
  }

  const result: SubagentStatus[] = [];
  for (const id of entries) {
    let status: StatusFile;
    try {
      const parsed = JSON.parse(readFileSync(join(root, id, "status.json"), "utf8")) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      status = parsed as StatusFile;
    } catch {
      continue;
    }
    if (!activeState(status.state)) continue;
    const owner = text(status.sessionId);
    if (sessionId && owner && owner !== sessionId) continue;
    const step = currentStep(status);
    result.push({
      id: text(status.runId) ?? id,
      agent: text(step?.agent) ?? text(status.agent) ?? text(status.description) ?? "subagent",
      state: text(step?.status) ?? text(status.state) ?? "running",
      ...(text(step?.currentTool) ?? text(status.currentTool) ? { currentTool: text(step?.currentTool) ?? text(status.currentTool) } : {}),
      ...(text(step?.progressText) ?? text(status.progressText) ? { progress: text(step?.progressText) ?? text(status.progressText) } : {}),
    });
  }
  return result.sort((left, right) => left.agent.localeCompare(right.agent) || left.id.localeCompare(right.id));
}

export function createSubagentStatusReader(getSessionId: () => string | undefined): () => readonly SubagentStatus[] {
  let lastReadAt = 0;
  let cached: readonly SubagentStatus[] = [];
  return () => {
    const now = Date.now();
    if (now - lastReadAt < 300) return cached;
    lastReadAt = now;
    cached = readActiveSubagents(getSessionId());
    return cached;
  };
}
