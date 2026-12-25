import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { sliceByColumn, stripTerminalSequences, truncateToWidth, visibleWidth, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { formatDuration, type RunActivitySnapshot } from "../vendor/ui/extensions/ctx/activity.ts";
import { isToolViewMode, TOOL_VIEW_STATUS_ID } from "../vendor/ui/extensions/tool-view/types.ts";
import { panelBottom, panelContent, panelTop, type PanelColor } from "../vendor/ui/extensions/sidebar/panel.ts";

import { cleanListText, listTextClipped, MoreRows } from "../vendor/ui/extensions/sidebar/more-rows.ts";
import type { SubagentStatus } from "./subagent-status.ts";

export type TodoTask = { id: number; subject: string; status: "pending" | "in_progress" | "completed" | "deleted" };
type StatusRow = { text: string; color: PanelColor } | { preview(width: number): string; detail: string; hasDetails: boolean };

function isTask(value: unknown): value is TodoTask {
  if (!value || typeof value !== "object") return false;
  const task = value as Partial<TodoTask>;
  return Number.isSafeInteger(task.id) && typeof task.subject === "string" &&
    (task.status === "pending" || task.status === "in_progress" || task.status === "completed" || task.status === "deleted");
}

function taskSnapshot(value: unknown): readonly TodoTask[] | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { tasks, nextId } = value as { tasks?: unknown; nextId?: unknown };
  if (Number.isSafeInteger(nextId) && Array.isArray(tasks) && tasks.every(isTask)) return tasks;
  return undefined;
}

export function createTodoReader(session: ExtensionContext["sessionManager"]): () => readonly TodoTask[] {
  let leafId: string | null | undefined;
  let tasks: readonly TodoTask[] = [];
  return () => {
    const currentLeaf = session.getLeafId();
    if (currentLeaf === leafId) return tasks;
    leafId = currentLeaf;
    let fallback: readonly TodoTask[] | undefined;
    const branch = session.getBranch();
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      // rpiv-todo persists these entries even when called via another tool.
      if (entry?.type === "custom" && entry.customType === "rpiv-todo-state") {
        const snapshot = taskSnapshot(entry.data);
        if (snapshot) {
          tasks = snapshot;
          return tasks;
        }
      } else if (!fallback && entry?.type === "message" && entry.message.role === "toolResult" && entry.message.toolName === "todo") {
        fallback = taskSnapshot(entry.message.details);
      }
    }
    tasks = fallback ?? [];
    return tasks;
  };
}

type StatusBox = Component & { readonly rowCount: number };

function statusBox(
  tui: TUI,
  theme: Theme,
  title: string,
  rows: () => readonly StatusRow[],
  getLimit: () => number,
  onRowClick?: (row: StatusRow, event: TuiMouseEvent) => boolean,
): StatusBox {
  const more = new MoreRows(tui, theme, title);
  return {
    get rowCount() { return rows().length; },
    handleMouse(event) {
      if (onRowClick) {
        const index = event.y - 1;
        const visible = rows().slice(0, getLimit());
        const row = index >= 0 ? visible[index] : undefined;
        if (row && onRowClick(row, event)) return { handled: true };
      }
      return more.handleMouse(event);
    },
    render(width) {
      if (width <= 0) return [];
      const contentWidth = Math.max(1, width - 4);
      const full = rows();
      const visible = full.slice(0, getLimit());
      const preview = visible.map((row) => "preview" in row
        ? { text: row.preview(contentWidth), color: undefined }
        : { text: cleanListText(row.text), color: row.color });
      const overflow = more.render(preview.length + 1, full.length, preview.length,
        full.map((row) => "preview" in row ? { styledText: row.detail } : row.text),
        visible.some((row) => "preview" in row && row.hasDetails) ||
        listTextClipped(preview.map((row) => row.text), contentWidth));
      return [
        panelTop(theme, title, width),
        ...preview.map(({ text, color }) => panelContent(
          theme, truncateToWidth(text, contentWidth, "…"), color, contentWidth,
        )),
        ...(overflow ? [panelContent(theme, overflow, "accent", contentWidth)] : []),
        panelBottom(theme, width),
      ].map((line) => truncateToWidth(line, width, ""));
    },
    invalidate() {},
  };
}

// oxlint-disable-next-line no-control-regex -- terminal escape/control filtering is intentional
const statusControl = /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b\]|\x9d)[\s\S]*?(?:\x07|\x1b\\|\x9c|$)|(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[\s\S]*?(?:\x1b\\|\x9c|$)|\x1b[ -/]*[0-~]|[\p{Cc}\p{Zl}\p{Zp}]/gu;

function formatPluginStatus(theme: Theme, value: string): string | undefined {
  let styled = false;
  // Preserve SGR styling, while keeping cursor movement and other terminal controls out of status rows.
  const text = value.replace(statusControl, (token) => {
    // oxlint-disable-next-line no-control-regex -- matching a single SGR sequence
    if (!/^(?:\x1b\[|\x9b)[0-9;:]*m$/.test(token)) return " ";
    styled = true;
    return token.replace(/^\x9b/, "\x1b[");
  }).replace(/ +/g, " ").trim();
  if (!stripTerminalSequences(text).trim()) return;
  return styled ? `${text}\x1b[0m` : theme.fg("muted", text);
}

function pluginStatusRow(theme: Theme, id: string, styled: string): StatusRow {
  const key = cleanListText(id).trim();
  const label = (key.split(":").pop() || key || "Plugin")
    .replace(/[-_]+/g, " ").replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
  const plain = stripTerminalSequences(styled);
  const mode = id === TOOL_VIEW_STATUS_ID ? /^Tool View: (\w+)/.exec(plain)?.[1] : undefined;
  const knownMode = mode && isToolViewMode(mode.toLowerCase()) ? mode : undefined;
  const hasLabel = plain.slice(0, label.length + 1).toLowerCase() === `${label.toLowerCase()}:`;
  const status = hasLabel ? plain.slice(label.length + 1).trimStart() : plain;
  let value = styled;
  if (knownMode) {
    value = theme.bold(theme.fg("accent", knownMode));
  } else if (hasLabel && status) {
    value = sliceByColumn(styled, visibleWidth(plain) - visibleWidth(status), visibleWidth(status));
  }
  return {
    preview(width) {
      const availableForLabel = width - 2 - visibleWidth(value);
      const name = knownMode && availableForLabel < visibleWidth(label) ? "Tools" : label;
      if (width < 5 || (knownMode && availableForLabel < visibleWidth(name))) return value;
      const labelBudget = Math.max(Math.floor(width * 0.4), availableForLabel);
      return theme.fg("dim", truncateToWidth(name, labelBudget, "…") + "  ") + value;
    },
    detail: key ? `${styled}\x1b[0m${theme.fg("dim", ` · ${key}`)}` : styled,
    hasDetails: Boolean(knownMode),
  };
}

export function createExtensionStatusBox(
  tui: TUI, theme: Theme, getStatuses: () => ReadonlyMap<string, string> | undefined, getLimit: () => number,
): StatusBox {
  return statusBox(tui, theme, "🔌 PLUGINS", () => {
    const statuses = getStatuses();
    if (!statuses) return [{ text: "Status unavailable", color: "dim" }];
    const rows: StatusRow[] = [];
    const ordered = [...statuses].sort(([a], [b]) =>
      Number(b === TOOL_VIEW_STATUS_ID) - Number(a === TOOL_VIEW_STATUS_ID) || a.localeCompare(b));
    for (const [name, value] of ordered) {
      const styled = formatPluginStatus(theme, value);
      if (styled) rows.push(pluginStatusRow(theme, name, styled));
    }
    return rows.length ? rows : [{ text: "No plugin statuses", color: "dim" }];
  }, getLimit);
}

const todoMarker = {
  in_progress: { icon: "◐", color: "accent" },
  pending: { icon: "○", color: "dim" },
  completed: { icon: "✓", color: "success" },
} as const;

export function createTodoBox(tui: TUI, theme: Theme, getTasks: () => readonly TodoTask[], getLimit: () => number): StatusBox {
  let completedExpanded = false;
  let toggleRow: StatusRow | undefined;
  return statusBox(tui, theme, "TODO", () => {
    const tasks = getTasks().filter((task) => task.status !== "deleted");
    toggleRow = undefined;
    if (tasks.length === 0) return [{ text: "No tasks", color: "dim" }];
    const active = [
      ...tasks.filter((task): task is TodoTask & { status: "in_progress" } => task.status === "in_progress"),
      ...tasks.filter((task): task is TodoTask & { status: "pending" } => task.status === "pending"),
    ];
    const completed = tasks.filter((task): task is TodoTask & { status: "completed" } => task.status === "completed");
    const rows: StatusRow[] = [{ text: `${completed.length}/${tasks.length} done`, color: "dim" }];
    for (const task of active) {
      const { icon, color } = todoMarker[task.status];
      rows.push({ text: `${icon} #${task.id} ${task.subject}`, color });
    }
    if (completed.length > 0) {
      const marker = completedExpanded ? "▾" : "▸";
      const action = completedExpanded ? "hide" : "show";
      toggleRow = { text: `${marker} ${completed.length} completed (${action})`, color: "dim" };
      rows.push(toggleRow);
      if (completedExpanded) {
        for (const task of completed) {
          rows.push({ text: `${todoMarker.completed.icon} #${task.id} ${task.subject}`, color: todoMarker.completed.color });
        }
      }
    }
    return rows;
  }, getLimit, (row, event) => {
    if (row !== toggleRow || event.type !== "click" || event.button !== "left") return false;
    completedExpanded = !completedExpanded;
    tui.requestRender();
    return true;
  });
}

function agentToolText(tool: RunActivitySnapshot["activeTools"][number]): string {
  return tool.summary ? `${tool.name} · ${tool.summary}` : tool.name;
}

function agentActivityRows(activity: RunActivitySnapshot): StatusRow[] {
  if (activity.phase === "idle") return [{ text: "Idle", color: "dim" }];
  if (activity.phase === "settled") {
    const duration = formatDuration(activity.durationMs ?? 0);
    const result = activity.aborted ? "Interrupted" : "Finished";
    const color: PanelColor = activity.aborted || activity.failedCount > 0 ? "warning" : "success";
    const counts = [
      activity.completedCount > 0 ? `${activity.completedCount} done` : "",
      activity.failedCount > 0 ? `${activity.failedCount} failed` : "",
      activity.cancelledCount > 0 ? `${activity.cancelledCount} cancelled` : "",
    ].filter(Boolean).join(" · ");
    return [{ text: `${result} · ${duration}${counts ? ` · ${counts}` : ""}`, color }];
  }

  const turn = activity.turnNumber === undefined ? "" : ` · turn ${activity.turnNumber}`;
  const rows: StatusRow[] = [{ text: `Running${turn}`, color: "accent" }];
  for (const tool of activity.activeTools) rows.push({ text: `↳ ${agentToolText(tool)}`, color: "accent" });
  if (activity.activeTools.length === 0 && activity.recentTools.length > 0) {
    const latest = activity.recentTools[0]!;
    rows.push({ text: `Last · ${agentToolText(latest)}`, color: latest.status === "failed" ? "error" : "dim" });
  }
  const progress = [
    activity.completedCount > 0 ? `${activity.completedCount} done` : "",
    activity.failedCount > 0 ? `${activity.failedCount} failed` : "",
  ].filter(Boolean).join(" · ");
  if (progress) rows.push({ text: progress, color: activity.failedCount > 0 ? "warning" : "dim" });
  if (activity.performance?.tokensPerSecond !== undefined) {
    rows.push({ text: `Response · ${activity.performance.tokensPerSecond.toFixed(1)} tok/s`, color: "dim" });
  }
  return rows;
}

export function createAgentBox(
  tui: TUI,
  theme: Theme,
  getActivity: () => RunActivitySnapshot | undefined,
  getLimit: () => number,
  getSubagents: () => readonly SubagentStatus[] = () => [],
): StatusBox {
  return statusBox(tui, theme, "AGENT", () => {
    const activity = getActivity();
    const rows = activity ? agentActivityRows(activity) : [{ text: "Unavailable", color: "dim" as const }];
    for (const subagent of getSubagents()) {
      const detail = [subagent.state, subagent.currentTool, subagent.progress].filter(Boolean).join(" · ");
      rows.push({ text: `↳ ${subagent.agent}${detail ? ` · ${detail}` : ""}`, color: "accent" });
    }
    return rows;
  }, getLimit);
}
