import type { Theme } from "@earendil-works/pi-coding-agent";
import {
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
  type TuiInputListener,
} from "@earendil-works/pi-tui";
import { contains, getLayoutBox } from "../sidebar/hit-test.ts";
import { cleanListText, MoreRows } from "../sidebar/more-rows.ts";
import { ListCursor } from "../sidebar/list-cursor.ts";
import { t } from "../i18n.ts";
import { panelBottom, panelContent, panelTop } from "../sidebar/panel.ts";
import { installPriorityInputListener, isSidebarInputBlocked, parseSgrMouseEvent } from "../sidebar/resize.ts";

const SESSION_ACTION_WIDTH = 4;
const SESSION_PIN_ACTION_WIDTH = 2;
const MIN_SUMMARY_WIDTH_WITH_PIN = 12;
const SESSION_TITLE_CELLS = " SESSIONS ↻ ".length;
const CLEAR_OTHERS_CELL = " ⊗ ";
const MANAGE_SESSIONS_CELL = " ≡ ";

export type SessionListItem = {
  readonly id: string;
  readonly path?: string;
  readonly workspaceCwd?: string;
  readonly title: string;
  readonly modified: Date;
  /** Top-level user messages (questions), not assistant/tool results. */
  readonly userPromptCount: number | undefined;
  readonly current: boolean;
  readonly pinned?: boolean;
  /** Shown from the last good summary: the file could not be read this refresh. */
  readonly unavailable?: boolean;
};

export type ResourceButtonId = "agents" | "skills" | "extensions" | "mcp";

export type SessionPanelOptions = {
  readonly tui: TUI;
  readonly getDesiredWidth: () => number;
  readonly loadSessions: () => Promise<readonly SessionListItem[]>;
  readonly isBrowsingOtherWorkspace?: () => boolean;
  readonly getPreviewLimit: () => number;
  readonly onSelect: (session: SessionListItem) => void;
  readonly onRename: (session: SessionListItem) => void;
  readonly onDelete: (session: SessionListItem) => void;
  readonly onTogglePin?: (session: SessionListItem) => void;
  readonly onDeleteOthers: () => void;
  readonly onOpenManager?: () => void;
  readonly onOpenResources: (button: ResourceButtonId) => void;
  readonly now?: () => number;
};

export const RESOURCE_BUTTONS: ReadonlyArray<{ id: ResourceButtonId; label: string }> = [
  { id: "agents", label: "AGENTS" },
  { id: "skills", label: "SKILLS" },
  { id: "extensions", label: "EXT" },
  { id: "mcp", label: "MCP" },
];

/** Shared content-column boundaries for drawing and hit-testing resource buttons. */
export function resourceButtonSpans(contentWidth: number) {
  const baseWidth = Math.floor(contentWidth / RESOURCE_BUTTONS.length);
  const remainder = contentWidth % RESOURCE_BUTTONS.length;
  return RESOURCE_BUTTONS.map((button, index) => {
    const start = index * baseWidth + Math.min(index, remainder);
    const end = start + baseWidth + (index < remainder ? 1 : 0);
    return { ...button, start, end };
  });
}

type SessionRowAction = "select" | "pin" | "rename" | "delete";
type SessionActionTarget = {
  readonly session: SessionListItem;
  readonly action: SessionRowAction;
};
export function normalizeTitle(title: string): string {
  const plainText = stripTerminalSequences(title).replace(/[\u0000-\u001f\u007f]/g, " ");
  return plainText.replace(/\s+/g, " ").trim() || t("session.untitled");
}

export function formatRelativeTime(modified: Date, now: number): string {
  const elapsedMs = Math.max(0, now - modified.getTime());
  const minutes = Math.floor(elapsedMs / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return days < 30 ? `${days}d` : `${Math.floor(days / 30)}mo`;
}

export function padToWidth(text: string, width: number): string {
  return text + " ".repeat(Math.max(0, width - visibleWidth(text)));
}

/**
 * Content-column span of the clear-others button on the title row, or undefined
 * when the panel is too narrow to render it.
 */
export function clearOthersSpan(renderWidth: number): { readonly start: number; readonly end: number } | undefined {
  const innerWidth = Math.max(1, renderWidth - 2);
  if (innerWidth < SESSION_TITLE_CELLS + CLEAR_OTHERS_CELL.length + 2) return undefined;
  const glyphStart = innerWidth - CLEAR_OTHERS_CELL.length - 1;
  return { start: glyphStart - 1, end: glyphStart + CLEAR_OTHERS_CELL.length - 2 };
}

export function manageSessionsSpan(renderWidth: number): { readonly start: number; readonly end: number } | undefined {
  const clear = clearOthersSpan(renderWidth);
  const innerWidth = Math.max(1, renderWidth - 2);
  if (!clear || innerWidth < SESSION_TITLE_CELLS + CLEAR_OTHERS_CELL.length + MANAGE_SESSIONS_CELL.length + 4) return undefined;
  return { start: clear.start - MANAGE_SESSIONS_CELL.length, end: clear.start - 1 };
}

/** Title row with a right-aligned manager (≡) and clear-others (⊗) buttons. */
export function renderSessionTitleRow(theme: Theme, title: string, renderWidth: number, clearPressed: boolean, managePressed: boolean, showManager: boolean): string {
  const innerWidth = Math.max(1, renderWidth - 2);
  const span = clearOthersSpan(renderWidth);
  const manager = showManager ? manageSessionsSpan(renderWidth) : undefined;
  const reserved = span ? CLEAR_OTHERS_CELL.length + 1 + (manager ? MANAGE_SESSIONS_CELL.length : 0) : 0;
  const borderWidth = Math.max(0, innerWidth - SESSION_TITLE_CELLS - reserved);
  const left = Math.floor(borderWidth / 2);
  const right = borderWidth - left;
  const border = theme.fg("accent", `╭${"─".repeat(left)} ${title} ${"─".repeat(right)}`);
  if (!span) return `${border}${theme.fg("accent", "╮")}`;
  return border +
    (manager ? theme.fg(managePressed ? "warning" : "accent", MANAGE_SESSIONS_CELL) : "") +
    theme.fg(clearPressed ? "warning" : "accent", CLEAR_OTHERS_CELL) +
    theme.fg("accent", "─╮");
}

function sessionSummaryParts(session: SessionListItem, now: number) {
  const marker = `${session.current ? "● " : "○ "}${session.pinned ? "★" : ""}${session.unavailable ? "⚠" : ""}`;
  const metadata = `${session.userPromptCount ?? "?"} · ${formatRelativeTime(session.modified, now)}`;
  const fixedWidth = visibleWidth(marker) + visibleWidth(metadata) + 1;
  return { marker, metadata, fixedWidth, title: normalizeTitle(session.title) };
}

function formatSessionSummary(session: SessionListItem, width: number, now: number): string {
  const { marker, metadata, fixedWidth, title } = sessionSummaryParts(session, now);
  if (fixedWidth >= width) return truncateToWidth(`${marker}${title}`, width, "");
  const titleWidth = width - fixedWidth;
  return `${marker}${padToWidth(truncateToWidth(title, titleWidth, "…"), titleWidth)} ${metadata}`;
}

function showPinButton(contentWidth: number, enabled: boolean): boolean {
  return enabled && contentWidth >= SESSION_ACTION_WIDTH + SESSION_PIN_ACTION_WIDTH + MIN_SUMMARY_WIDTH_WITH_PIN;
}

function formatSessionRow(session: SessionListItem, contentWidth: number, now: number, enablePin: boolean): string {
  if (contentWidth <= SESSION_ACTION_WIDTH) {
    return formatSessionSummary(session, contentWidth, now);
  }
  const pinVisible = showPinButton(contentWidth, enablePin);
  const summaryWidth = contentWidth - SESSION_ACTION_WIDTH - (pinVisible ? SESSION_PIN_ACTION_WIDTH : 0);
  const summary = padToWidth(formatSessionSummary(session, summaryWidth, now), summaryWidth);
  return `${summary}${pinVisible ? ` ${session.pinned ? "★" : "☆"}` : ""} ✎ ${session.current ? "·" : "×"}`;
}

function sameTarget(left: SessionActionTarget | undefined, right: SessionActionTarget | undefined): boolean {
  return Boolean(left && right && left.session.id === right.session.id && left.action === right.action);
}

/** Recent sessions: click to switch, ☆/★ to pin, ✎ to rename, × to delete, or ⊗ to bulk delete. */
export class SessionPanel implements Component {
  private pressedResource: ResourceButtonId | undefined;
  private clearPressed = false;
  private managePressed = false;

  readonly cursor = new ListCursor();
  private sourceVersion = 0;
  private sessions: readonly SessionListItem[] = [];
  private unavailable = 0;
  private loading = true;
  private error: string | undefined;
  private disposed = false;
  private loadInFlight = false;
  private refreshPending = false;
  private refreshPressed = false;
  private pressedTarget: SessionActionTarget | undefined;
  private readonly more: MoreRows;
  private readonly uninstallInput: () => void;
  private readonly theme: Theme;
  private readonly options: SessionPanelOptions;

  constructor(theme: Theme, options: SessionPanelOptions) {
    this.theme = theme;
    this.options = options;
    this.more = new MoreRows(options.tui, theme, "SESSIONS");
    const listener: TuiInputListener = (data) => this.handleMouseInput(data);
    this.uninstallInput = installPriorityInputListener(options.tui, listener);
  }

  private getLayoutBox() { return getLayoutBox(this.options.tui, this); }

  get rowCount(): number { return this.sessions.length; }
  get frameRows(): number {
    const frame = this.options.isBrowsingOtherWorkspace?.() ? 2 : 4;
    return frame + Number(Boolean(this.error || this.unavailable));
  }

  private visibleSessions(): readonly SessionListItem[] {
    return this.cursor.window(this.sessions, this.options.getPreviewLimit());
  }

  private sessionAt(box: NonNullable<ReturnType<typeof getLayoutBox>>, x: number, y: number): SessionListItem | undefined {
    if (!contains(box.clip, x, y) || !contains(box.rect, x, y)) return undefined;
    const row = y - box.rect.y - 1;
    const rows = this.visibleSessions();
    // A row with no session (the failure hint) must never select, pin, rename or delete.
    return row >= 0 && row < rows.length ? rows[row] : undefined;
  }

  /** The buttons occupy the last content row. */
  private resourceButtonAt(box: NonNullable<ReturnType<typeof getLayoutBox>>, x: number, y: number): ResourceButtonId | undefined {
    if (this.options.isBrowsingOtherWorkspace?.() || !this.isInsidePanel(x, y)) return undefined;
    if (y - box.rect.y !== Math.max(2, box.rect.height - 2)) return undefined;
    const renderWidth = Math.max(1, Math.min(box.rect.width, this.options.getDesiredWidth()));
    const contentWidth = Math.max(1, renderWidth - 4);
    const contentColumn = x - box.rect.x - 2;
    if (contentColumn < 0 || contentColumn >= contentWidth) return undefined;
    return resourceButtonSpans(contentWidth)
      .find(button => contentColumn >= button.start && contentColumn < button.end)?.id;
  }

  private targetAt(x: number, y: number): SessionActionTarget | undefined {
    const box = this.getLayoutBox();
    if (!box) return undefined;
    const session = this.sessionAt(box, x, y);
    if (!session) return undefined;

    const renderWidth = Math.max(1, Math.min(box.rect.width, this.options.getDesiredWidth()));
    const contentWidth = Math.max(1, renderWidth - 4);
    const contentColumn = x - box.rect.x - 2;
    if (contentColumn < 0 || contentColumn >= contentWidth) return undefined;
    if (this.options.isBrowsingOtherWorkspace?.()) return { session, action: "select" };
    const pinVisible = showPinButton(contentWidth, Boolean(this.options.onTogglePin));
    if (contentWidth <= SESSION_ACTION_WIDTH ||
        contentColumn < contentWidth - SESSION_ACTION_WIDTH - (pinVisible ? SESSION_PIN_ACTION_WIDTH : 0)) {
      return { session, action: "select" };
    }
    if (pinVisible && contentColumn < contentWidth - SESSION_ACTION_WIDTH) {
      return { session, action: "pin" };
    }
    if (contentColumn < contentWidth - 2) return { session, action: "rename" };
    return session.current ? undefined : { session, action: "delete" };
  }

  isInsidePanel(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    return Boolean(box && contains(box.clip, x, y) && contains(box.rect, x, y));
  }

  private isRefreshTarget(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    return Boolean(
      box &&
      contains(box.clip, x, y) &&
      contains(box.rect, x, y) &&
      y === box.rect.y &&
      !this.isClearOthersTarget(x, y) &&
      !this.isManageSessionsTarget(x, y),
    );
  }

  private isClearOthersTarget(x: number, y: number): boolean {
    const box = this.getLayoutBox();
    if (!box || !contains(box.clip, x, y) || !contains(box.rect, x, y)) return false;
    if (y !== box.rect.y) return false;
    const renderWidth = Math.max(1, Math.min(box.rect.width, this.options.getDesiredWidth()));
    const span = clearOthersSpan(renderWidth);
    if (!span || this.options.isBrowsingOtherWorkspace?.()) return false;
    const contentColumn = x - box.rect.x - 2;
    return contentColumn >= span.start && contentColumn <= span.end;
  }

  private isManageSessionsTarget(x: number, y: number): boolean {
    if (!this.options.onOpenManager || this.options.isBrowsingOtherWorkspace?.()) return false;
    const box = this.getLayoutBox();
    if (!box || !contains(box.clip, x, y) || !contains(box.rect, x, y) || y !== box.rect.y) return false;
    const span = manageSessionsSpan(Math.max(1, Math.min(box.rect.width, this.options.getDesiredWidth())));
    const column = x - box.rect.x - 2;
    return Boolean(span && column >= span.start && column <= span.end);
  }

  private invoke(target: SessionActionTarget): void {
    switch (target.action) {
      case "select":
        if (!target.session.current) this.options.onSelect(target.session);
        return;
      case "pin":
        this.options.onTogglePin?.(target.session);
        return;
      case "rename":
        this.options.onRename(target.session);
        return;
      case "delete":
        this.options.onDelete(target.session);
    }
  }

  private handleMouseInput(data: string): { consume: true } | undefined {
    if (isSidebarInputBlocked(this.options.tui)) {
      this.refreshPressed = this.clearPressed = this.managePressed = false;
      this.pressedResource = undefined;
      this.pressedTarget = undefined;
      return undefined;
    }
    const mouse = parseSgrMouseEvent(data);
    if (!mouse) return undefined;

    // SGR coordinates are one-based; Pi's layout frame uses zero-based coordinates.
    const x = mouse.x - 1;
    const y = mouse.y - 1;
    const inside = this.isInsidePanel(x, y);
    const isWheel = (mouse.button & 64) !== 0;
    const isLeft = (mouse.button & 3) === 0;

    if (mouse.release) {
      if (this.managePressed) {
        this.managePressed = false;
        if (this.isManageSessionsTarget(x, y)) {
          queueMicrotask(() => { if (!this.disposed && !isSidebarInputBlocked(this.options.tui)) this.options.onOpenManager?.(); });
        }
        this.options.tui.requestRender();
        return { consume: true };
      }
      if (this.pressedResource) {
        const pressed = this.pressedResource;
        this.pressedResource = undefined;
        const box = this.getLayoutBox();
        const released = box ? this.resourceButtonAt(box, x, y) : undefined;
        if (released === pressed) {
          queueMicrotask(() => {
            if (!this.disposed && !isSidebarInputBlocked(this.options.tui)) this.options.onOpenResources(pressed);
          });
        }
        this.options.tui.requestRender();
        return { consume: true };
      }
      if (this.clearPressed) {
        this.clearPressed = false;
        if (this.isClearOthersTarget(x, y)) {
          queueMicrotask(() => {
            if (!this.disposed && !isSidebarInputBlocked(this.options.tui)) this.options.onDeleteOthers();
          });
        }
        this.options.tui.requestRender();
        return { consume: true };
      }
      if (this.refreshPressed) {
        this.refreshPressed = false;
        if (this.isRefreshTarget(x, y)) {
          queueMicrotask(() => {
            if (!this.disposed && !isSidebarInputBlocked(this.options.tui)) this.refresh();
          });
        }
        this.options.tui.requestRender();
        return { consume: true };
      }

      const pressed = this.pressedTarget;
      if (!pressed) return undefined;
      this.pressedTarget = undefined;
      const released = this.targetAt(x, y);
      if (sameTarget(pressed, released) && released) {
        queueMicrotask(() => {
          if (!this.disposed && !isSidebarInputBlocked(this.options.tui)) this.invoke(released);
        });
      }
      this.options.tui.requestRender();
      return { consume: true };
    }

    if (mouse.motion) {
      if (this.managePressed) {
        if (!this.isManageSessionsTarget(x, y)) {
          this.managePressed = false;
          this.options.tui.requestRender();
        }
        return { consume: true };
      }
      if (this.refreshPressed) {
        if (!this.isRefreshTarget(x, y)) {
          this.refreshPressed = false;
          this.options.tui.requestRender();
        }
        return { consume: true };
      }
      if (this.clearPressed) {
        if (!this.isClearOthersTarget(x, y)) {
          this.clearPressed = false;
          this.options.tui.requestRender();
        }
        return { consume: true };
      }
      if (this.pressedResource) {
        const box = this.getLayoutBox();
        if (!box || this.resourceButtonAt(box, x, y) !== this.pressedResource) {
          this.pressedResource = undefined;
          this.options.tui.requestRender();
        }
        return { consume: true };
      }
      if (!this.pressedTarget) return undefined;
      if (!sameTarget(this.pressedTarget, this.targetAt(x, y))) {
        this.pressedTarget = undefined;
        this.options.tui.requestRender();
      }
      return { consume: true };
    }

    if (!inside) return undefined;
    // The Sessions page scroll view owns wheel input.
    if (isWheel || !isLeft) return undefined;

    if (this.isManageSessionsTarget(x, y)) {
      this.managePressed = true;
      this.options.tui.requestRender();
      return { consume: true };
    }

    if (this.isClearOthersTarget(x, y)) {
      this.clearPressed = true;
      this.options.tui.requestRender();
      return { consume: true };
    }

    if (this.isRefreshTarget(x, y)) {
      this.refreshPressed = true;
      this.options.tui.requestRender();
      return { consume: true };
    }

    const box = this.getLayoutBox();
    const resourceButton = box ? this.resourceButtonAt(box, x, y) : undefined;
    if (resourceButton) {
      this.pressedResource = resourceButton;
      this.options.tui.requestRender();
      return { consume: true };
    }

    this.pressedTarget = this.targetAt(x, y);
    if (this.pressedTarget) this.options.tui.requestRender();
    return this.pressedTarget ? { consume: true } : undefined;
  }

  pointAt(x: number, y: number): void {
    const box = this.getLayoutBox();
    const row = box && this.sessionAt(box, x, y);
    if (row) this.cursor.select(this.sessions.indexOf(row));
  }

  moveSelection(step: number): void { this.cursor.move(step, this.sessions.length); }

  openSelection(): void {
    const row = this.sessions[this.cursor.selected(this.sessions.length)];
    if (row && !row.current && !row.unavailable) this.options.onSelect(row);
  }

  changeWorkspace(): void {
    this.sourceVersion++;
    this.sessions = [];
    this.unavailable = 0;
    this.error = undefined;
    this.loading = true;
    this.pressedTarget = undefined;
    this.cursor.reset();
    this.refresh();
  }

  refresh(): void {
    if (this.disposed) return;
    if (this.loadInFlight) {
      this.refreshPending = true;
      return;
    }

    this.loadInFlight = true;
    const version = this.sourceVersion;
    if (this.sessions.length === 0) this.loading = true;
    this.options.tui.requestRender();
    // A synchronous throw from loadSessions must follow the same failed-refresh path.
    let loading: Promise<readonly SessionListItem[]>;
    try {
      loading = Promise.resolve(this.options.loadSessions());
    } catch (error) {
      loading = Promise.reject(error);
    }
    void loading
      .then((sessions) => {
        if (this.disposed || version !== this.sourceVersion) return;
        const previous = this.sessions[this.cursor.selected(this.sessions.length)];
        const selected = sessions.findIndex((row) => previous ? row.id === previous.id : row.current);
        this.sessions = sessions;
        this.cursor.reset(selected >= 0 ? selected : 0);
        this.unavailable = sessions.filter((session) => session.unavailable).length;
        this.error = undefined;
        this.loading = false;
      })
      .catch((error) => {
        if (this.disposed || version !== this.sourceVersion) return;
        // Keep the last good list: a failed refresh must not look like "no sessions".
        // A blank message must still render as a failure, not as "No saved sessions".
        this.error = (error instanceof Error ? error.message : String(error)).trim() || t("session.unknownError");
        this.loading = false;
      })
      .finally(() => {
        this.loadInFlight = false;
        if (this.disposed) return;
        this.options.tui.requestRender();
        if (this.refreshPending) {
          this.refreshPending = false;
          this.refresh();
        }
      });
  }

  handleMouse(event: Parameters<MoreRows["handleMouse"]>[0]) { return this.more.handleMouse(event); }

  render(width: number): string[] {
    const renderWidth = Math.max(1, Math.min(width, this.options.getDesiredWidth()));
    const contentWidth = Math.max(1, renderWidth - 4);
    const now = this.options.now?.() ?? Date.now();
    const rows = this.visibleSessions();
    const selected = this.cursor.focused ? this.sessions[this.cursor.selected(this.sessions.length)] : undefined;
    const foreign = this.options.isBrowsingOtherWorkspace?.();
    const body: string[] = rows.length > 0
      ? rows.map((session) => panelContent(
          this.theme,
          foreign ? formatSessionSummary(session, contentWidth, now)
            : formatSessionRow(session, contentWidth, now, Boolean(this.options.onTogglePin)),
          selected === session || this.pressedTarget?.session.id === session.id
            ? "warning"
            : session.current
              ? "accent"
              : "dim",
          contentWidth,
        ))
      : this.error ? [] : [panelContent(
          this.theme,
          this.loading ? t("session.panel.loading") : t("session.panel.empty"),
          "dim",
          contentWidth,
        )];
    // Sits under the retained rows, so row hit-testing keeps its index mapping.
    if (this.error) {
      body.push(panelContent(this.theme, t("session.panel.refreshFailed", { error: this.error }), "warning", contentWidth));
    } else if (this.unavailable > 0) {
      body.push(panelContent(this.theme, t("session.panel.unavailable", { count: this.unavailable }), "warning", contentWidth));
    }

    const pinWidth = showPinButton(contentWidth, Boolean(this.options.onTogglePin)) ? SESSION_PIN_ACTION_WIDTH : 0;
    const summaryWidth = foreign || contentWidth <= SESSION_ACTION_WIDTH
      ? contentWidth : contentWidth - SESSION_ACTION_WIDTH - pinWidth;
    const clipped = rows.some((session) => {
      const { title, marker, fixedWidth } = sessionSummaryParts(session, now);
      return visibleWidth(title) > summaryWidth - (fixedWidth < summaryWidth ? fixedWidth : visibleWidth(marker));
    });
    const sessions = this.sessions;
    const overflow = this.more.render(body.length + 1, sessions.length, rows.length,
      sessions.map((session) => `${session.current ? "● " : session.unavailable ? "⚠ " : ""}${cleanListText(session.title)}`), clipped, {
        index: this.cursor.selected(sessions.length),
        open: (index) => {
          if (this.disposed) return;
          const currentIndex = this.sessions.findIndex(({ id }) => id === sessions[index]?.id);
          if (currentIndex < 0) return;
          this.cursor.select(currentIndex);
          this.openSelection();
        },
      });
    if (overflow) body.push(panelContent(this.theme, overflow, "accent", contentWidth));

    const buttonRow = resourceButtonSpans(contentWidth).map((button) => {
      const segmentWidth = button.end - button.start;
      const clipped = truncateToWidth(button.label, Math.max(0, segmentWidth), "");
      const padding = Math.max(0, segmentWidth - visibleWidth(clipped));
      const text = " ".repeat(Math.floor(padding / 2)) + clipped + " ".repeat(padding - Math.floor(padding / 2));
      return this.pressedResource === button.id
        ? this.theme.fg("warning", text)
        : this.theme.fg("accent", text);
    }).join("");
    const resourceRow = panelContent(this.theme, buttonRow, "accent", contentWidth);

    const divider = this.theme.fg("dim", `├${"─".repeat(Math.max(1, renderWidth - 2))}┤`);
    return [
      foreign ? panelTop(this.theme, "SESSIONS", renderWidth) : renderSessionTitleRow(this.theme, this.loading || this.loadInFlight ? "SESSIONS …" : this.error || this.unavailable > 0 ? "SESSIONS ⚠" : "SESSIONS ↻", renderWidth, this.clearPressed, this.managePressed, Boolean(this.options.onOpenManager)),
      ...body,
      ...(foreign ? [] : [divider, resourceRow]),
      panelBottom(this.theme, renderWidth),
    ].map((line) => truncateToWidth(line, renderWidth, ""));
  }

  invalidate(): void {}

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.refreshPressed = false;
    this.clearPressed = false;
    this.managePressed = false;
    this.pressedResource = undefined;
    this.pressedTarget = undefined;
    this.uninstallInput();
  }
}
