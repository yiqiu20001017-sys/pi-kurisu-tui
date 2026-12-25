import { stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import { SessionManager, type ExtensionContext, type SessionInfo } from "@earendil-works/pi-coding-agent";

export type Workspace = { cwd: string; sessions: SessionInfo[] };

export async function loadWorkspaces(ctx: ExtensionContext, signal: AbortSignal): Promise<Workspace[]> {
  const current = resolve(ctx.cwd);
  const [global, local] = await Promise.all([
    SessionManager.listAll(undefined, signal),
    SessionManager.listAll(ctx.sessionManager.getSessionDir(), undefined, signal),
  ]);
  const groups = new Map<string, Workspace>([[current, { cwd: current, sessions: [] }]]);
  const seen = new Set<string>();
  for (const session of [...global, ...local]) {
    if (!isAbsolute(session.cwd) || seen.has(session.path)) continue;
    seen.add(session.path);
    const cwd = resolve(session.cwd);
    let workspace = groups.get(cwd);
    if (!workspace) groups.set(cwd, workspace = { cwd, sessions: [] });
    workspace.sessions.push(session);
  }
  const existing = await Promise.all([...groups.values()].map(async (workspace) =>
    workspace.cwd === current || await stat(workspace.cwd).then((info) => info.isDirectory(), () => false)
      ? workspace : undefined));
  signal.throwIfAborted();
  return existing.filter((workspace) => workspace !== undefined);
}
