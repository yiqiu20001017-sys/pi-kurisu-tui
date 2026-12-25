import { basename, dirname } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  Key,
  matchesKey,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
  type TuiInputListener,
} from "@earendil-works/pi-tui";
import { formatDuration, type RunActivitySnapshot } from "../ctx/activity.ts";
import { errorMessage, t } from "../i18n.ts";
import { contains, getLayoutBox } from "../sidebar/hit-test.ts";
import { panelBottom, panelContent, type PanelColor } from "../sidebar/panel.ts";
import { installPriorityInputListener, isSidebarInputBlocked, parseSgrMouseEvent } from "../sidebar/resize.ts";
import {
  clearOthersSpan,
  formatRelativeTime,
  manageSessionsSpan,
  normalizeTitle,
  padToWidth,
  renderSessionTitleRow,
  resourceButtonSpans,
  type ResourceButtonId,
  type SessionListItem,
} from "./panel.ts";
import type { Workspace } from "./workspaces.ts";

export type SessionWorkbenchOptions = {
  readonly tui: TUI;
  readonly getDesiredWidth: () => number;
  readonly getCurrentSessionId: () => string;
  readonly getCurrentSessionTitle?: () => string;
  readonly currentWorkspace: Workspace;
  readonly getActiveSessionPaths?: () => ReadonlySet<string>;
  readonly getActivity?: () => RunActivitySnapshot | undefined;
  readonly now?: () => number;
  readonly loadWorkspaces: (signal: AbortSignal) => Promise<readonly Workspace[]>;
  readonly loadSessions: (workspace: Workspace) => Promise<readonly SessionListItem[]>;
  readonly onManageWorkspace: (workspace: Workspace, signal: AbortSignal) => Promise<boolean>;
  readonly onSelectSession: (session: SessionListItem) => void;
  readonly onRenameSession: (session: SessionListItem) => void;
  readonly onDeleteSession: (session: SessionListItem) => void;
  readonly onTogglePinSession?: (session: SessionListItem) => void;
  readonly onDeleteOthers: () => void;
  readonly onOpenSessionManager?: () => void;
  readonly onOpenResources: (button: ResourceButtonId) => void;
};

type SessionRow = {
  readonly kind: "session";
  readonly key: string;
  readonly session: SessionListItem;
  readonly current: boolean;
  readonly live: boolean;
  /** Set when the row is listed under a project instead of the ACTIVE section. */
  readonly projectCwd?: string;
};

type ProjectRow = {
  readonly kind: "project";
  readonly key: string;
  readonly workspace: Workspace;
  readonly label: string;
  readonly expanded: boolean;
  readonly count: number;
  readonly current: boolean;
};

type HeaderRow = {
  readonly kind: "header";
  readonly key: string;
  readonly label: string;
  readonly count?: number;
};

type NoteRow = {
  readonly kind: "note";
  readonly key: string;
  readonly text: string;
  readonly tone: PanelColor;
};

type Row = SessionRow | ProjectRow | HeaderRow | NoteRow;
type InteractiveRow = SessionRow | ProjectRow;

type PressedRow = { readonly key: string; readonly action: "activate" | "manage" };
type PressedTitle = "refresh" | "manage" | "clear";

function isInteractive(row: Row | undefined): row is InteractiveRow {
  return row !== undefined && (row.kind === "session" || row.kind === "project");
}

/** Row segments; every segment is already sized so the assembled line fills the content column. */
type Part = { readonly text: string; readonly color?: PanelColor };

function cleanLabel(value: string): string {
  return stripTerminalSequences(value).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim();
}

/**
 * Session workbench: one flat, grouped list inspired by the WorkBuddy sidebar.
 * ACTIVE lists the running session and every other live Pi session; PROJECTS
 * expands inline to that workspace's sessions, so browsing never replaces the
 * list the user is looking at.
 */
export class SessionWorkbenchPanel implements Component {
  private readonly theme: Theme;
  private readonly options: SessionWorkbenchOptions;
  private readonly tui: TUI;
  private readonly abort = new AbortController();
  private readonly uninstallInput: () => void;

  private workspaces: readonly Workspace[] | undefined;
  private workspacesError: string | undefined;
  private readonly expanded = new Set<string>();
  private readonly sessionsByCwd = new Map<string, readonly SessionListItem[]>();
  private readonly sessionErrors = new Map<string, string>();
  private readonly loadingCwds = new Set<string>();
  private readonly fetchTokens = new Map<string, number>();
  private generation = 0;

  private cursorKey: string | undefined;
  private focused = false;
  private offset = 0;
  private pressedRow: PressedRow | undefined;
  private pressedTitle: PressedTitle | undefined;
  private pressedResource: ResourceButtonId | undefined;

  private renderedRows: Row[] = [];
  private renderedVisible: Row[] = [];

  private attempted = false;
  private discovering = false;
  private refreshPending = false;
  private managing = false;
  private disposed = false;
  private ticker: ReturnType<typeof setInterval> | undefined;

  constructor(theme: Theme, options: SessionWorkbenchOptions) {
    this.theme = theme;
    this.options = options;
    this.tui = options.tui;
    this.expanded.add(options.currentWorkspace.cwd);
    const listener: TuiInputListener = (data) => this.handleMouseInput(data);
    this.uninstallInput = installPriorityInputListener(options.tui, listener);
    this.syncTicker();
  }

  // ---------------------------------------------------------------- data ----

  private activeSessionPaths(): ReadonlySet<string> {
    try {
      return this.options.getActiveSessionPaths?.() ?? new Set<string>();
    } catch {
      return new Set<string>();
    }
  }

  /** Reload the workspace index and the sessions of every expanded project. */
  private reloadWorkspaces(): void {
    if (this.disposed) return;
    if (this.discovering) {
      this.refreshPending = true;
      return;
    }
    this.discovering = true;
    const generation = ++this.generation;
    const signal = this.abort.signal;
    Promise.resolve()
      .then(() => this.options.loadWorkspaces(signal))
      .then((workspaces) => {
        if (this.disposed || signal.aborted || generation !== this.generation) return;
        this.workspaces = workspaces;
        this.workspacesError = undefined;
        const targets = new Set<string>([this.options.currentWorkspace.cwd, ...this.expanded]);
        for (const workspace of workspaces) {
          if (targets.has(workspace.cwd)) this.fetchSessions(workspace, generation);
        }
      })
      .catch((error) => {
        if (this.disposed || signal.aborted || generation !== this.generation) return;
        this.workspacesError = errorMessage(error);
      })
      .finally(() => {
        if (this.disposed) return;
        this.discovering = false;
        this.tui.requestRender();
        if (this.refreshPending) {
          this.refreshPending = false;
          this.reloadWorkspaces();
        }
      });
  }

  private refreshExpandedSessions(): void {
    const workspaces = this.workspaces;
    if (!workspaces) {
      this.reloadWorkspaces();
      return;
    }
    const generation = this.generation;
    const targets = new Set<string>([this.options.currentWorkspace.cwd, ...this.expanded]);
    for (const workspace of workspaces) {
      if (targets.has(workspace.cwd)) this.fetchSessions(workspace, generation);
    }
  }

  private fetchSessions(workspace: Workspace, generation: number): void {
    const cwd = workspace.cwd;
    const token = (this.fetchTokens.get(cwd) ?? 0) + 1;
    this.fetchTokens.set(cwd, token);
    this.loadingCwds.add(cwd);
    let request: Promise<readonly SessionListItem[]>;
    try {
      request = Promise.resolve(this.options.loadSessions(workspace));
    } catch (error) {
      request = Promise.reject(error);
    }
    request
      .then((rows) => {
        if (this.disposed || generation !== this.generation || this.fetchTokens.get(cwd) !== token) return;
        this.sessionsByCwd.set(cwd, rows);
        this.sessionErrors.delete(cwd);
      })
      .catch((error) => {
        if (this.disposed || generation !== this.generation || this.fetchTokens.get(cwd) !== token) return;
        // Keep the last good list: a failed refresh must not look like "no sessions".
        this.sessionErrors.set(cwd, errorMessage(error).trim() || t("session.unknownError"));
      })
      .finally(() => {
        if (this.fetchTokens.get(cwd) !== token) return;
        this.loadingCwds.delete(cwd);
        if (!this.disposed) this.tui.requestRender();
      });
  }

  // ---------------------------------------------------------------- rows ----

  private buildRows(now: number): Row[] {
    const { currentWorkspace } = this.options;
    const currentCwd = currentWorkspace.cwd;
    const currentId = this.options.getCurrentSessionId();
    const activePaths = this.activeSessionPaths();
    const workspaces = this.workspaces;
    const rows: Row[] = [];

    type Entry = { readonly session: SessionListItem; readonly projectCwd: string };
    const entries: Entry[] = [];
    const seen = new Set<string>();
    const addEntry = (session: SessionListItem, projectCwd: string): void => {
      const identity = session.path ?? `${projectCwd}\u0000${session.id}`;
      if (seen.has(identity)) return;
      seen.add(identity);
      entries.push({ session, projectCwd });
    };
    for (const workspace of workspaces ?? []) {
      const loaded = this.sessionsByCwd.get(workspace.cwd);
      if (loaded) {
        for (const session of loaded) addEntry(session, workspace.cwd);
      } else {
        for (const info of workspace.sessions) {
          addEntry({
            id: info.id,
            path: info.path,
            ...(workspace.cwd === currentCwd ? {} : { workspaceCwd: workspace.cwd }),
            title: info.name ?? info.firstMessage,
            modified: info.modified,
            userPromptCount: undefined,
            current: info.id === currentId,
          }, workspace.cwd);
        }
      }
    }

    const isCurrent = (session: SessionListItem): boolean => session.current || session.id === currentId;
    const isLive = (session: SessionListItem): boolean => Boolean(session.path && activePaths.has(session.path));

    let currentEntry = entries.find((entry) => isCurrent(entry.session));
    if (!currentEntry) {
      // A brand-new session has no JSONL file yet; keep it visible in ACTIVE.
      const fallback = cleanLabel(this.options.getCurrentSessionTitle?.() ?? "") || t("workbench.newSession");
      currentEntry = {
        session: { id: currentId, title: fallback, modified: new Date(now), userPromptCount: undefined, current: true },
        projectCwd: currentCwd,
      };
    }
    const otherLive = entries
      .filter((entry) => entry !== currentEntry && isLive(entry.session))
      .sort((a, b) => b.session.modified.getTime() - a.session.modified.getTime());
    const active = [currentEntry, ...otherLive];

    rows.push({ kind: "header", key: "h:active", label: t("workbench.active"), count: active.length });
    for (const entry of active) {
      const current = isCurrent(entry.session);
      rows.push({
        kind: "session",
        key: `active:${entry.session.id}`,
        session: entry.session,
        current,
        live: current || isLive(entry.session),
      });
    }

    const projects = (workspaces ?? [])
      .map((workspace) => {
        const loaded = this.sessionsByCwd.get(workspace.cwd);
        const modified = loaded
          ? loaded.map((session) => session.modified.getTime())
          : workspace.sessions.map((session) => session.modified.getTime());
        return { workspace, latest: modified.reduce((max, value) => Math.max(max, value), 0) };
      })
      .sort((a, b) => {
        const aCurrent = a.workspace.cwd === currentCwd;
        const bCurrent = b.workspace.cwd === currentCwd;
        if (aCurrent !== bCurrent) return aCurrent ? -1 : 1;
        return b.latest - a.latest || a.workspace.cwd.localeCompare(b.workspace.cwd);
      });

    rows.push({ kind: "header", key: "h:projects", label: t("workbench.projects"), count: projects.length });
    if (workspaces === undefined) {
      const error = this.workspacesError;
      rows.push({
        kind: "note",
        key: "note:workspaces",
        text: error ? `⚠ ${error}` : t("workbench.loading"),
        tone: error ? "warning" : "dim",
      });
      return rows;
    }
    if (projects.length === 0) {
      rows.push({ kind: "note", key: "note:no-projects", text: t("session.panel.empty"), tone: "dim" });
    }
    const names = projects.map(({ workspace }) => basename(workspace.cwd) || workspace.cwd);
    for (const { workspace } of projects) {
      const base = basename(workspace.cwd) || workspace.cwd;
      const label = names.indexOf(base) === names.lastIndexOf(base)
        ? base
        : `${base} · ${dirname(workspace.cwd)}`;
      const loaded = this.sessionsByCwd.get(workspace.cwd);
      const expanded = this.expanded.has(workspace.cwd);
      rows.push({
        kind: "project",
        key: `project:${workspace.cwd}`,
        workspace,
        label,
        expanded,
        current: workspace.cwd === currentCwd,
        count: loaded ? loaded.length : workspace.sessions.length,
      });
      if (!expanded) continue;
      const error = this.sessionErrors.get(workspace.cwd);
      if (loaded === undefined) {
        rows.push({
          kind: "note",
          key: `note:loading:${workspace.cwd}`,
          text: error ? `⚠ ${error}` : t("workbench.loading"),
          tone: error ? "warning" : "dim",
        });
        continue;
      }
      if (loaded.length === 0) {
        rows.push({ kind: "note", key: `note:empty:${workspace.cwd}`, text: t("session.panel.empty"), tone: "dim" });
      }
      for (const session of loaded) {
        const current = isCurrent(session);
        rows.push({
          kind: "session",
          key: `project:${workspace.cwd}:${session.id}`,
          session,
          current,
          live: current || isLive(session),
          projectCwd: workspace.cwd,
        });
      }
      if (error) {
        rows.push({ kind: "note", key: `note:error:${workspace.cwd}`, text: `⚠ ${error}`, tone: "warning" });
      }
    }
    if (this.workspacesError) {
      rows.push({ kind: "note", key: "note:refresh", text: `⚠ ${this.workspacesError}`, tone: "warning" });
    }
    return rows;
  }

  private cursorIndex(rows: readonly Row[]): number {
    let index = this.cursorKey === undefined
      ? -1
      : rows.findIndex((row) => isInteractive(row) && row.key === this.cursorKey);
    if (index >= 0) return index;
    const currentIndex = rows.findIndex((row) => row.kind === "session" && row.current && row.projectCwd === undefined);
    if (currentIndex >= 0) {
      this.cursorKey = (rows[currentIndex] as SessionRow).key;
      return currentIndex;
    }
    index = rows.findIndex(isInteractive);
    if (index >= 0) this.cursorKey = (rows[index] as InteractiveRow).key;
    return index;
  }

  private selectedRow(rows: readonly Row[]): InteractiveRow | undefined {
    const index = this.cursorIndex(rows);
    const row = index >= 0 ? rows[index] : undefined;
    return isInteractive(row) ? row : undefined;
  }

  private moveSelection(rows: readonly Row[], step: number): void {
    const index = this.cursorIndex(rows);
    if (index < 0) return;
    for (let next = index + step; next >= 0 && next < rows.length; next += step) {
      const row = rows[next];
      if (isInteractive(row)) {
        this.cursorKey = row.key;
        break;
      }
    }
    this.tui.requestRender();
  }

  private toggleProject(row: ProjectRow): void {
    const cwd = row.workspace.cwd;
    if (this.expanded.has(cwd)) {
      this.expanded.delete(cwd);
    } else {
      this.expanded.add(cwd);
      if (!this.sessionsByCwd.has(cwd) && !this.loadingCwds.has(cwd)) {
        this.fetchSessions(row.workspace, this.generation);
      }
    }
    this.tui.requestRender();
  }

  private activate(row: InteractiveRow): void {
    if (row.kind === "project") {
      this.toggleProject(row);
      return;
    }
    if (row.current || row.session.unavailable) return;
    this.options.onSelectSession(row.session);
  }

  private manageWorkspace(workspace: Workspace): void {
    if (this.managing || this.disposed) return;
    this.managing = true;
    void this.options.onManageWorkspace(workspace, this.abort.signal)
      .then((changed) => {
        if (changed && !this.disposed) this.reloadWorkspaces();
      })
      .catch(() => { /* the host notifies its own failures */ })
      .finally(() => { this.managing = false; });
  }

  private collapseAt(rows: readonly Row[]): void {
    const row = this.selectedRow(rows);
    if (!row) return;
    if (row.kind === "project") {
      if (this.expanded.delete(row.workspace.cwd)) this.tui.requestRender();
      return;
    }
    if (row.projectCwd && this.expanded.delete(row.projectCwd)) {
      this.cursorKey = `project:${row.projectCwd}`;
      this.tui.requestRender();
    }
  }

  private expandAt(rows: readonly Row[]): void {
    const row = this.selectedRow(rows);
    if (row?.kind === "project" && !row.expanded) this.toggleProject(row);
  }

  // -------------------------------------------------------------- render ----

  private sessionTime(row: SessionRow, now: number): string {
    if (row.current) {
      const activity = this.options.getActivity?.();
      if (activity?.phase === "running") {
        const startedAt = activity.startedAt ?? now;
        return formatDuration(Math.max(0, now - startedAt));
      }
    }
    return formatRelativeTime(row.session.modified, now);
  }

  private paint(parts: readonly Part[], contentWidth: number, selected: boolean): string {
    const used = parts.reduce((sum, part) => sum + visibleWidth(part.text), 0);
    const padding = " ".repeat(Math.max(0, contentWidth - used));
    const styled = parts.map((part) => part.color ? this.theme.fg(part.color, part.text) : part.text).join("") + padding;
    return selected ? this.theme.bg("selectedBg", styled) : styled;
  }

  private renderRow(row: Row, contentWidth: number, now: number, selected: boolean): string {
    if (row.kind === "header") {
      const label = ` ${row.label}${row.count === undefined ? "" : ` ${row.count}`} `;
      const text = `─${label}${"─".repeat(contentWidth)}`;
      return this.theme.fg("dim", padToWidth(truncateToWidth(text, contentWidth, ""), contentWidth));
    }
    if (row.kind === "note") {
      return this.theme.fg(row.tone, padToWidth(truncateToWidth(row.text, contentWidth, "…"), contentWidth));
    }
    if (row.kind === "project") {
      const showManage = contentWidth >= 9;
      const count = String(row.count);
      const manage = showManage ? " ×" : "";
      const tail = `${count}${manage}`;
      const nameWidth = Math.max(1, contentWidth - 2 - visibleWidth(tail) - 1);
      const name = padToWidth(truncateToWidth(row.label, nameWidth, "…"), nameWidth);
      const chevron = row.expanded ? "▾ " : "▸ ";
      return this.paint([
        { text: chevron, color: row.current ? "accent" : "dim" },
        { text: name, color: row.current ? "accent" : undefined },
        { text: " " },
        { text: count, color: "dim" },
        ...(showManage ? [{ text: manage, color: "dim" as PanelColor }] : []),
      ], contentWidth, selected);
    }

    // Session row
    const time = this.sessionTime(row, now);
    const timeWidth = visibleWidth(time);
    const inProject = row.projectCwd !== undefined;
    const indent = inProject ? "  " : "";
    const marker = row.current || row.live
      ? "● "
      : row.session.pinned ? "★ "
        : row.session.unavailable ? "⚠ "
          : "  ";
    const prefixWidth = (inProject ? 2 : 0) + 2;
    const titleWidth = contentWidth - prefixWidth - 1 - timeWidth;
    const markerColor: PanelColor | undefined = row.current ? "accent" : row.live ? "success" : row.session.unavailable ? "warning" : row.session.pinned ? "accent" : "dim";
    const titleColor: PanelColor | undefined = row.current ? "accent" : row.session.unavailable ? "warning" : undefined;
    if (titleWidth < 4) {
      const compact = `${indent}${marker}${normalizeTitle(row.session.title)}`;
      return this.paint([{ text: truncateToWidth(compact, contentWidth, "…"), color: titleColor }], contentWidth, selected);
    }
    const title = padToWidth(truncateToWidth(normalizeTitle(row.session.title), titleWidth, "…"), titleWidth);
    const running = row.current && this.options.getActivity?.()?.phase === "running";
    return this.paint([
      ...(indent ? [{ text: indent, color: "dim" as PanelColor }] : []),
      { text: marker, color: markerColor },
      { text: title, color: titleColor },
      { text: " " },
      { text: time, color: running ? "accent" : "dim" },
    ], contentWidth, selected);
  }

  render(width: number): string[] {
    if (this.disposed) return [];
    if (!this.attempted) {
      this.attempted = true;
      this.reloadWorkspaces();
    }
    const renderWidth = Math.max(1, Math.min(width, this.options.getDesiredWidth()));
    const contentWidth = Math.max(1, renderWidth - 4);
    const now = this.options.now?.() ?? Date.now();
    const rows = this.buildRows(now);
    const cursorIndex = this.cursorIndex(rows);

    const maxBody = Math.max(3, this.tui.terminal.rows - 5);
    const clipped = rows.length > maxBody;
    const limit = clipped ? Math.max(1, maxBody - 1) : rows.length;
    if (cursorIndex >= 0) {
      if (cursorIndex < this.offset) this.offset = cursorIndex;
      else if (cursorIndex >= this.offset + limit) this.offset = cursorIndex - limit + 1;
    }
    this.offset = Math.max(0, Math.min(this.offset, Math.max(0, rows.length - limit)));
    const start = this.offset;
    const visible = rows.slice(start, start + limit);

    this.renderedRows = rows;
    this.renderedVisible = visible;

    const body = visible.map((row, index) => panelContent(
      this.theme,
      this.renderRow(row, contentWidth, now, this.focused && cursorIndex === start + index),
      undefined,
      contentWidth,
    ));
    if (clipped) {
      const hidden = rows.length - visible.length;
      const hint = `… ${t("workbench.more", { count: hidden })}`;
      body.push(panelContent(this.theme, this.theme.fg("dim", truncateToWidth(hint, contentWidth, "…")), undefined, contentWidth));
    }

    const loading = this.workspaces === undefined && this.workspacesError === undefined;
    const title = loading ? "SESSIONS …" : this.workspacesError ? "SESSIONS ⚠" : "SESSIONS ↻";
    const titleRow = renderSessionTitleRow(
      this.theme,
      title,
      renderWidth,
      this.pressedTitle === "clear",
      this.pressedTitle === "manage",
      Boolean(this.options.onOpenSessionManager),
    );

    const buttonRow = resourceButtonSpans(contentWidth).map((button) => {
      const segmentWidth = button.end - button.start;
      const clippedLabel = truncateToWidth(button.label, Math.max(0, segmentWidth), "");
      const padding = Math.max(0, segmentWidth - visibleWidth(clippedLabel));
      const text = " ".repeat(Math.floor(padding / 2)) + clippedLabel + " ".repeat(padding - Math.floor(padding / 2));
      return this.pressedResource === button.id
        ? this.theme.fg("warning", text)
        : this.theme.fg("accent", text);
    }).join("");
    const divider = this.theme.fg("dim", `├${"─".repeat(Math.max(1, renderWidth - 2))}┤`);

    return [
      titleRow,
      ...body,
      divider,
      panelContent(this.theme, buttonRow, "accent", contentWidth),
      panelBottom(this.theme, renderWidth),
    ].map((line) => truncateToWidth(line, renderWidth, ""));
  }

  invalidate(): void {}

  // --------------------------------------------------------- mouse / keys ----

  private getLayoutBox() {
    return getLayoutBox(this.tui, this);
  }

  private renderMetrics(box: { rect: { width: number } }): { renderWidth: number; contentWidth: number } {
    const renderWidth = Math.max(1, Math.min(box.rect.width, this.options.getDesiredWidth()));
    return { renderWidth, contentWidth: Math.max(1, renderWidth - 4) };
  }

  private rowAt(x: number, y: number): Row | undefined {
    const box = this.getLayoutBox();
    if (!box || !contains(box.clip, x, y) || !contains(box.rect, x, y)) return undefined;
    const relative = y - box.rect.y;
    if (relative < 1 || relative > this.renderedVisible.length) return undefined;
    const { contentWidth } = this.renderMetrics(box);
    const column = x - box.rect.x - 2;
    if (column < 0 || column >= contentWidth) return undefined;
    return this.renderedVisible[relative - 1];
  }

  private targetAt(x: number, y: number): { row: InteractiveRow; action: "activate" | "manage" } | undefined {
    const box = this.getLayoutBox();
    const row = this.rowAt(x, y);
    if (!box || !row || !isInteractive(row)) return undefined;
    const { contentWidth } = this.renderMetrics(box);
    const column = x - box.rect.x - 2;
    if (row.kind === "project" && contentWidth >= 9 && column >= contentWidth - 2) {
      return { row, action: "manage" };
    }
    return { row, action: "activate" };
  }

  private isInsidePanel(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    return Boolean(box && contains(box.clip, x, y) && contains(box.rect, x, y));
  }

  private isRefreshTarget(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    return Boolean(
      box && this.isInsidePanel(x, y) && y === box.rect.y &&
      !this.isClearOthersTarget(x, y) && !this.isManageSessionsTarget(x, y),
    );
  }

  private isClearOthersTarget(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    if (!box || !this.isInsidePanel(x, y) || y !== box.rect.y) return false;
    const { renderWidth } = this.renderMetrics(box);
    const span = clearOthersSpan(renderWidth);
    const column = x - box.rect.x - 2;
    return Boolean(span && column >= span.start && column <= span.end);
  }

  private isManageSessionsTarget(x: number, y: number): boolean {
    if (!this.options.onOpenSessionManager) return false;
    const box = this.getLayoutBox();
    if (!box || !this.isInsidePanel(x, y) || y !== box.rect.y) return false;
    const { renderWidth } = this.renderMetrics(box);
    const span = manageSessionsSpan(renderWidth);
    const column = x - box.rect.x - 2;
    return Boolean(span && column >= span.start && column <= span.end);
  }

  private resourceButtonAt(x: number, y: number): ResourceButtonId | undefined {
    const box = this.getLayoutBox();
    if (!box || !this.isInsidePanel(x, y)) return undefined;
    if (y - box.rect.y !== Math.max(2, box.rect.height - 2)) return undefined;
    const { contentWidth } = this.renderMetrics(box);
    const column = x - box.rect.x - 2;
    if (column < 0 || column >= contentWidth) return undefined;
    return resourceButtonSpans(contentWidth)
      .find((button) => column >= button.start && column < button.end)?.id;
  }

  private handleMouseInput(data: string): { consume: true } | undefined {
    if (isSidebarInputBlocked(this.tui)) {
      this.pressedRow = undefined;
      this.pressedTitle = undefined;
      this.pressedResource = undefined;
      return undefined;
    }
    const mouse = parseSgrMouseEvent(data);
    if (!mouse) return undefined;
    // SGR coordinates are one-based; the layout frame is zero-based.
    const x = mouse.x - 1;
    const y = mouse.y - 1;
    const isWheel = (mouse.button & 64) !== 0;
    const isLeft = (mouse.button & 3) === 0;

    if (mouse.release) {
      if (this.pressedTitle) {
        const pressed = this.pressedTitle;
        this.pressedTitle = undefined;
        const same = pressed === "refresh" ? this.isRefreshTarget(x, y)
          : pressed === "clear" ? this.isClearOthersTarget(x, y)
            : this.isManageSessionsTarget(x, y);
        if (same) {
          queueMicrotask(() => {
            if (this.disposed || isSidebarInputBlocked(this.tui)) return;
            if (pressed === "refresh") this.reloadWorkspaces();
            else if (pressed === "clear") this.options.onDeleteOthers();
            else this.options.onOpenSessionManager?.();
          });
        }
        this.tui.requestRender();
        return { consume: true };
      }
      if (this.pressedResource) {
        const pressed = this.pressedResource;
        this.pressedResource = undefined;
        if (this.resourceButtonAt(x, y) === pressed) {
          queueMicrotask(() => {
            if (!this.disposed && !isSidebarInputBlocked(this.tui)) this.options.onOpenResources(pressed);
          });
        }
        this.tui.requestRender();
        return { consume: true };
      }
      const pressed = this.pressedRow;
      if (!pressed) return undefined;
      this.pressedRow = undefined;
      const released = this.targetAt(x, y);
      if (released && released.row.key === pressed.key && released.action === pressed.action) {
        queueMicrotask(() => {
          if (this.disposed || isSidebarInputBlocked(this.tui)) return;
          if (released.action === "manage" && released.row.kind === "project") this.manageWorkspace(released.row.workspace);
          else this.activate(released.row);
        });
      }
      this.tui.requestRender();
      return { consume: true };
    }

    if (mouse.motion) {
      if (this.pressedTitle) {
        const still = this.pressedTitle === "refresh" ? this.isRefreshTarget(x, y)
          : this.pressedTitle === "clear" ? this.isClearOthersTarget(x, y)
            : this.isManageSessionsTarget(x, y);
        if (!still) {
          this.pressedTitle = undefined;
          this.tui.requestRender();
        }
        return { consume: true };
      }
      if (this.pressedResource) {
        if (this.resourceButtonAt(x, y) !== this.pressedResource) {
          this.pressedResource = undefined;
          this.tui.requestRender();
        }
        return { consume: true };
      }
      if (!this.pressedRow) return undefined;
      const target = this.targetAt(x, y);
      if (!target || target.row.key !== this.pressedRow.key || target.action !== this.pressedRow.action) {
        this.pressedRow = undefined;
        this.tui.requestRender();
      }
      return { consume: true };
    }

    if (!this.isInsidePanel(x, y)) return undefined;
    // The Sessions page scroll view owns wheel input.
    if (isWheel || !isLeft) return undefined;

    if (this.isManageSessionsTarget(x, y)) {
      this.pressedTitle = "manage";
      this.tui.requestRender();
      return { consume: true };
    }
    if (this.isClearOthersTarget(x, y)) {
      this.pressedTitle = "clear";
      this.tui.requestRender();
      return { consume: true };
    }
    if (this.isRefreshTarget(x, y)) {
      this.pressedTitle = "refresh";
      this.tui.requestRender();
      return { consume: true };
    }
    const resource = this.resourceButtonAt(x, y);
    if (resource) {
      this.pressedResource = resource;
      this.tui.requestRender();
      return { consume: true };
    }
    const target = this.targetAt(x, y);
    if (target) {
      this.pressedRow = { key: target.row.key, action: target.action };
      this.tui.requestRender();
      return { consume: true };
    }
    return undefined;
  }

  focusAt(x: number, y: number): void {
    if (!this.isInsidePanel(x, y)) {
      this.focused = false;
      return;
    }
    this.focused = true;
    const row = this.rowAt(x, y);
    if (row && isInteractive(row)) this.cursorKey = row.key;
    this.tui.requestRender();
  }

  blur(): void {
    this.focused = false;
    this.pressedRow = undefined;
    this.pressedTitle = undefined;
    this.pressedResource = undefined;
    this.tui.requestRender();
  }

  handleInput(data: string): boolean {
    const rows = this.renderedRows.length > 0 ? this.renderedRows : this.buildRows(this.options.now?.() ?? Date.now());
    if (matchesKey(data, Key.tab) || matchesKey(data, Key.shift("tab"))) {
      return true;
    }
    if (matchesKey(data, Key.up)) {
      this.focused = true;
      this.moveSelection(rows, -1);
      return true;
    }
    if (matchesKey(data, Key.down)) {
      this.focused = true;
      this.moveSelection(rows, 1);
      return true;
    }
    if (matchesKey(data, Key.enter)) {
      const row = this.selectedRow(rows);
      if (row) this.activate(row);
      return true;
    }
    if (matchesKey(data, Key.left)) {
      this.collapseAt(rows);
      return true;
    }
    if (matchesKey(data, Key.right)) {
      this.expandAt(rows);
      return true;
    }
    if (matchesKey(data, Key.space)) {
      const row = this.selectedRow(rows);
      if (row?.kind === "project") this.toggleProject(row);
      return true;
    }
    if (matchesKey(data, Key.delete)) {
      const row = this.selectedRow(rows);
      if (row?.kind === "project") this.manageWorkspace(row.workspace);
      return true;
    }
    return false;
  }

  // ------------------------------------------------------ lifecycle hooks ----

  private syncTicker(): void {
    const running = this.options.getActivity?.()?.phase === "running";
    if (running && !this.ticker) {
      this.ticker = setInterval(() => this.tui.requestRender(), 1_000);
      this.ticker.unref?.();
    } else if (!running && this.ticker) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
  }

  /** Cheap per-frame hook used by sidebar.refresh(): no I/O, just keep timers honest. */
  refresh(): void {
    this.syncTicker();
  }

  /** Session events (refreshSessions → updatePanel): reload the expanded lists. */
  update(): void {
    if (this.disposed) return;
    this.syncTicker();
    if (this.workspaces === undefined) this.reloadWorkspaces();
    else this.refreshExpandedSessions();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    if (this.ticker) {
      clearInterval(this.ticker);
      this.ticker = undefined;
    }
    this.uninstallInput();
    this.pressedRow = undefined;
    this.pressedTitle = undefined;
    this.pressedResource = undefined;
  }
}
