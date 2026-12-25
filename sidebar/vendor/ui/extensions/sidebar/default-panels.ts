import type { ContextUsage, Theme } from "@earendil-works/pi-coding-agent";
import { ScrollView, VStack, type Component } from "@earendil-works/pi-tui";
import { createExtensionStatusReader } from "../../../../src/extension-status.ts";
import { createAgentBox, createExtensionStatusBox, createTodoBox, type TodoTask } from "../../../../src/overview-status.ts";
import type { SubagentStatus } from "../../../../src/subagent-status.ts";
import type { ContextEstimate } from "../ctx/data.ts";
import { ContextPanel } from "../ctx/panel.ts";
import type { Workspace } from "../session/workspaces.ts";
import type { ResourceButtonId, SessionListItem } from "../session/panel.ts";
import { SessionWorkbenchPanel } from "../session/workbench.ts";
import { ToolViewPanel } from "../tool-view/panel.ts";
import { sharePreviewRows } from "./layout.ts";
import { panelBottom } from "./panel.ts";
import type { ToolViewMode } from "../tool-view/types.ts";
import type { ToolUsageSnapshot } from "../tool-view/usage.ts";
import type { SidebarPanelDefinition } from "./registry.ts";

export const SESSION_PANEL_ID = "sessions";
export const STATUS_PANEL_ID = "status";
export const CONTEXT_PANEL_ID = "context";
export const TOOL_VIEW_PANEL_ID = "tool-view";
// Borders, model, summary, bar, two metric lines and the overflow indicator.
const contextRows = (rows: number) => Math.max(8, Math.floor((rows - 2) * 0.55));
const toolRows = (rows: number) => Math.max(6, rows - 2 - contextRows(rows));

class ToolViewScrollView extends VStack {
  readonly scrollView: ScrollView;

  constructor(panel: ToolViewPanel, theme: Theme) {
    const scrollView = new ScrollView(panel, {
      follow: "none",
      overscroll: "chain",
      scrollbar: "hidden",
      scrollbarTrackStyle: (text: string) => theme.fg("accent", text),
      scrollbarThumbStyle: (text: string) => theme.fg("accent", text),
    });
    const bottomBorder: Component = {
      render: (width) => [panelBottom(theme, width)],
      invalidate(): void {},
    };
    super([
      { component: scrollView, grow: 1, shrink: 1, minSize: 0 },
      { component: bottomBorder, basis: 1, grow: 0, shrink: 0, minSize: 1 },
    ], { gap: 0, align: "stretch" });
    this.scrollView = scrollView;
  }

  get scrollTop(): number { return this.scrollView.scrollTop; }
  get isFollowingEnd(): boolean { return this.scrollView.isFollowingEnd; }
  get viewportHeight(): number { return this.scrollView.viewportHeight; }
  get scrollbar(): "hidden" | "auto" | "always" { return this.scrollView.scrollbar; }
  updateLayout(contentHeight: number, viewportHeight: number, requestRender: () => void): void {
    this.scrollView.updateLayout(contentHeight, viewportHeight, requestRender);
    this.scrollView.setScrollbar(contentHeight > viewportHeight ? "always" : "hidden");
  }
}

export function createToolViewScrollView(panel: ToolViewPanel, theme: Theme): ToolViewScrollView {
  // Keep the panel identity and mode selector visible by default. Following
  // the end makes a long usage list look like the Tool View disappeared,
  // because its title and selector are scrolled out of the viewport.
  return new ToolViewScrollView(panel, theme);
}

export type DefaultSidebarPanelOptions = {
  readonly getContextEstimate?: () => ContextEstimate;
  readonly getContextDelta?: () => number | undefined;
  readonly getActivity?: () => RunActivitySnapshot | undefined;
  readonly getSubagents?: () => readonly SubagentStatus[];
  readonly getTodos: () => readonly TodoTask[];
  readonly getCacheHitRate?: () => number | undefined;
  readonly getContextUsage: () => ContextUsage | undefined;
  readonly getModel: () => string;
  readonly getThinkingLevel: () => string;
  readonly getToolViewMode: () => ToolViewMode | undefined;
  readonly getToolUsage: () => ToolUsageSnapshot | undefined;
  readonly onSelectToolViewMode: (mode: ToolViewMode) => void;
  readonly currentWorkspace: Workspace;
  readonly getCurrentSessionId: () => string;
  readonly getCurrentSessionTitle?: () => string;
  readonly getActiveSessionPaths?: () => ReadonlySet<string>;
  readonly loadWorkspaces: (signal: AbortSignal) => Promise<readonly Workspace[]>;
  readonly onManageWorkspace: (workspace: Workspace, signal: AbortSignal) => Promise<boolean>;
  readonly loadSessions: (workspace: Workspace) => Promise<readonly SessionListItem[]>;
  readonly onSelectSession: (session: SessionListItem) => void;
  readonly onRenameSession: (session: SessionListItem) => void;
  readonly onDeleteSession: (session: SessionListItem) => void;
  readonly onTogglePinSession?: (session: SessionListItem) => void;
  readonly onDeleteOthers: () => void;
  readonly onOpenSessionManager?: () => void;
  readonly onOpenResources: (button: ResourceButtonId) => void;
};

class AdaptiveScrollView extends ScrollView {
  override updateLayout(contentHeight: number, viewportHeight: number, requestRender: () => void): void {
    super.updateLayout(contentHeight, viewportHeight, requestRender);
    this.setScrollbar(contentHeight > viewportHeight ? "always" : "hidden");
  }
}

export function createDefaultSidebarPanels(
  options: DefaultSidebarPanelOptions,
): readonly SidebarPanelDefinition[] {
  return [{
    id: SESSION_PANEL_ID,
    create({ tui, theme, getDesiredWidth, cacheRender }) {
      const panel = new SessionWorkbenchPanel(theme, {
        tui,
        getDesiredWidth,
        getCurrentSessionId: options.getCurrentSessionId,
        getCurrentSessionTitle: options.getCurrentSessionTitle,
        currentWorkspace: options.currentWorkspace,
        getActiveSessionPaths: options.getActiveSessionPaths,
        getActivity: options.getActivity,
        loadWorkspaces: options.loadWorkspaces,
        loadSessions: options.loadSessions,
        onManageWorkspace: options.onManageWorkspace,
        onSelectSession: options.onSelectSession,
        onRenameSession: options.onRenameSession,
        onDeleteSession: options.onDeleteSession,
        onTogglePinSession: options.onTogglePinSession,
        onDeleteOthers: options.onDeleteOthers,
        onOpenSessionManager: options.onOpenSessionManager,
        onOpenResources: options.onOpenResources,
      });
      cacheRender?.(panel);
      return {
        component: panel,
        input: {
          focusAt: (x, y): void => panel.focusAt(x, y),
          blur: (): void => panel.blur(),
          handleInput: (data): boolean => panel.handleInput(data),
        },
        update(): void { panel.update(); },
        refresh(): void { panel.refresh(); },
        dispose(): void { panel.dispose(); },
      };
    },
  }, {
    id: STATUS_PANEL_ID,
    create({ tui, theme, cacheRender }) {
      // Tab bar, two gaps, three pairs of borders and up to three overflow rows.
      const previewLimits = (): number[] => sharePreviewRows(tui.terminal.rows - 12, boxes.map((box) => box.rowCount));
      const boxes: ReturnType<typeof createAgentBox>[] = [
        createAgentBox(tui, theme, () => options.getActivity?.(), () => previewLimits()[0], () => options.getSubagents?.() ?? []),
        createTodoBox(tui, theme, options.getTodos, () => previewLimits()[1]),
        createExtensionStatusBox(tui, theme, createExtensionStatusReader(tui), () => previewLimits()[2]),
      ];
      for (const box of boxes) cacheRender?.(box);
      return { component: new VStack(boxes.map((component) => ({ component })), { gap: 1 }) };
    },
  }, {
    id: CONTEXT_PANEL_ID,
    layout: { maxSize: ({ terminalRows }) => contextRows(terminalRows) },
    create({ tui, theme, getDesiredWidth, cacheRender }) {
      const panel = new ContextPanel(theme, {
          tui,
          getRowLimit: () => contextRows(tui.terminal.rows),
          getEstimate: options.getContextEstimate,
          getDelta: options.getContextDelta,
          getActivity: options.getActivity,
          now: () => Date.now(),
          getCacheHitRate: options.getCacheHitRate,
          getUsage: options.getContextUsage,
          getModel: options.getModel,
          getThinkingLevel: options.getThinkingLevel,
          getDesiredWidth,
      });
      cacheRender?.(panel);
      // Keep elapsed time current during a run, but avoid waking an idle TUI.
      // Activity transitions call sidebar.refresh(), which starts/stops this ticker.
      let renderTimer: ReturnType<typeof setInterval> | undefined;
      const syncTicker = (): void => {
        if (options.getActivity?.()?.phase === "running") {
          if (!renderTimer) {
            renderTimer = setInterval(() => tui.requestRender(), 1_000);
            renderTimer.unref?.();
          }
        } else if (renderTimer) {
          clearInterval(renderTimer);
          renderTimer = undefined;
        }
      };
      syncTicker();
      return {
        component: new AdaptiveScrollView(panel, { follow: "none", overscroll: "chain", scrollbar: "hidden" }),
        refresh(): void { syncTicker(); },
        dispose(): void {
          if (renderTimer) clearInterval(renderTimer);
          renderTimer = undefined;
        },
      };
    },
  }, {
    id: TOOL_VIEW_PANEL_ID,
    layout: {
      maxSize: ({ terminalRows }) => toolRows(terminalRows),
    },
    create({ tui, theme, getDesiredWidth, cacheRender }) {
      const panel = new ToolViewPanel(theme, {
        tui,
        getRowLimit: () => toolRows(tui.terminal.rows),
        getDesiredWidth,
        getMode: options.getToolViewMode,
        getUsage: options.getToolUsage,
        onSelect: options.onSelectToolViewMode,
        showBottomBorder: false,
      });
      cacheRender?.(panel);
      const scroll = createToolViewScrollView(panel, theme);
      return {
        component: scroll,
        dispose(): void { panel.dispose(); },
      };
    },
  }];
}
