import type { Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, truncateToWidth, VStack, type Component, type TUI } from "@earendil-works/pi-tui";
import { SESSION_PANEL_ID, STATUS_PANEL_ID } from "../vendor/ui/extensions/sidebar/default-panels.ts";
import type { SidebarController } from "../vendor/ui/extensions/sidebar/index.ts";
import { installPriorityInputListener, isSidebarInputBlocked, parseSgrMouseEvent } from "../vendor/ui/extensions/sidebar/resize.ts";
import { BtwSidebarPanel, type BtwOpenRequest, type BtwService } from "./btw-panel.ts";

type SplitEntry = { component: Component; basis?: number | "auto"; visible?: unknown };
type SplitRoot = { entries?: SplitEntry[] };
type SidebarTui = TUI & { layoutRoot?: SplitRoot };

const minColumns = 120;
const labels = ["Sessions", "Overview", "Status", "BTW"] as const;
const compactLabels = ["Ses", "Ovw", "Status", "BTW"] as const;
const narrowLabels = ["Se", "Ov", "St", "B"] as const;
const labelWidth = (names: readonly string[]) => names.join(" ").length + names.length * 2;
const recentPage = labels.indexOf("BTW");
const sessionsPage = labels.indexOf("Sessions");

export type TabControls = {
  focus(): boolean;
  refresh(): void;
  isVisible(): boolean;
  openBtw(request: BtwOpenRequest): boolean;
};

type TabsOptions = {
  btw: BtwService;
  setActive(controls: TabControls | undefined): void;
};

export function mountTabs(
  sidebar: SidebarController,
  tui: TUI,
  theme: Theme,
  { btw, setActive }: TabsOptions,
): SidebarController {
  const host = tui as SidebarTui;
  const root = host.layoutRoot;
  const entries = root?.entries;
  const slot = entries?.[2];
  const sessions = sidebar.standalonePages?.get(SESSION_PANEL_ID);
  const status = sidebar.standalonePages?.get(STATUS_PANEL_ID);
  if (
    !sidebar.mounted ||
    !sessions ||
    !status ||
    entries?.length !== 3 ||
    typeof slot?.basis !== "number" ||
    typeof slot.visible !== "function"
  ) {
    return sidebar;
  }
  const original = slot.component;
  const originalVisible = slot.visible as (viewport: { width: number; height: number }) => boolean;
  let page = 0;
  let focused = false;
  const sessionInput = sidebar.getPanelInput?.(SESSION_PANEL_ID);
  const visible = () => host.layoutRoot === root && tui.terminal.columns >= minColumns;
  const canUse = () => visible() && !isSidebarInputBlocked(tui);

  let btwPanel!: BtwSidebarPanel;
  const blur = () => {
    focused = false;
    sessionInput?.blur();
    btwPanel.setSidebarFocused(false);
  };
  const focus = () => {
    if (!canUse()) return false;
    focused = true;
    btwPanel.setSidebarFocused(page === recentPage);
    tui.requestRender();
    return true;
  };
  const switchPage = (nextPage: number) => {
    sessionInput?.blur();
    if (page === recentPage && nextPage !== recentPage) btwPanel.blurInput();
    page = nextPage;
    btwPanel.setSidebarFocused(focused && page === recentPage);
    tui.requestRender();
  };

  btwPanel = new BtwSidebarPanel({
    tui,
    theme,
    service: btw,
    isActivePage: () => visible() && page === recentPage,
    ensureSidebarFocused: () => focus(),
  });

  slot.visible = (viewport: { width: number; height: number }) => {
    const shown = originalVisible(viewport);
    if (!shown && (focused || btwPanel.isInputFocused())) blur();
    return shown;
  };

  let renderedLabels: readonly string[] = labels;
  const header: Component = {
    render(width) {
      renderedLabels = [labels, compactLabels].find((names) => labelWidth(names) <= width) ?? narrowLabels;
      const tabs = renderedLabels.map((name, index) => theme.fg(
        index === page ? "accent" : "dim",
        index === page ? `[${name}]` : ` ${name} `,
      )).join(" ");
      const navHint = focused && canUse() && !btwPanel.isInputFocused() ? theme.fg("dim", " ←/→") : "";
      return [truncateToWidth(tabs + navHint, width, "")];
    },
    invalidate() {},
    handleMouse(event) {
      if (event.type !== "click" || event.button !== "left") return;
      let start = 0;
      const index = renderedLabels.findIndex((name) => {
        const end = start + name.length + 2;
        const hit = event.x >= start && event.x < end;
        start = end + 1;
        return hit;
      });
      if (index < 0 || !focus()) return;
      btwPanel.blurInput();
      switchPage(index);
      return { handled: true };
    },
  };

  const pages = new VStack([
    { component: header, basis: 1 },
    ...[sessions, original, status, btwPanel.component].map((component, index) => ({
      component,
      basis: 0,
      grow: 1,
      shrink: 1,
      visible: () => page === index,
    })),
  ]);

  const refresh = () => {
    if (visible() && page === recentPage) tui.requestRender();
  };

  const openBtw = (request: BtwOpenRequest) => {
    if (!canUse()) return false;
    if (request.kind === "resume" && !btw.getThread(request.threadId)) return false;
    sessionInput?.blur();
    page = recentPage;
    focused = true;
    btwPanel.setSidebarFocused(true);
    const handled = btwPanel.handleOpenRequest(request);
    tui.requestRender();
    return handled;
  };

  const removeInput = installPriorityInputListener(tui, (data) => {
    const mouse = parseSgrMouseEvent(data);
    if (mouse && !mouse.release && !mouse.motion && (mouse.button & 67) === 0 && canUse()) {
      if (typeof slot.basis === "number" && mouse.x > tui.terminal.columns - slot.basis) {
        focus();
        if (page === sessionsPage) sessionInput?.focusAt(mouse.x - 1, mouse.y - 1);
      } else if (focused || btwPanel.isInputFocused()) {
        blur();
        tui.requestRender();
      }
      // Continue dispatch so the click also reaches the panel beneath it.
      return;
    }
    if (!focused && !btwPanel.isInputFocused()) return;
    if (!canUse()) {
      blur();
      return;
    }
    if (!mouse && page === recentPage && btwPanel.isInputFocused()) {
      // Let TuiBase filter key releases and deliver text input directly to the focused BTW composer.
      return;
    }
    if (matchesKey(data, Key.escape)) {
      // The editor retains TUI focus. Release the sidebar's keyboard capture
      // without forwarding Escape to the editor or interrupting the agent.
      blur();
      tui.requestRender();
      return { consume: true };
    }
    if (matchesKey(data, Key.left) || matchesKey(data, Key.right)) {
      const step = matchesKey(data, Key.left) ? -1 : 1;
      switchPage((page + step + labels.length) % labels.length);
      return { consume: true };
    }
    if (!mouse && page === sessionsPage && sessionInput?.handleInput(data)) {
      tui.requestRender();
      return { consume: true };
    }
    if (!mouse && page === recentPage && btwPanel.handleNavInput(data)) {
      return { consume: true };
    }
    if (!mouse) {
      blur();
      tui.requestRender();
    }
  });

  slot.component = pages;
  setActive({ focus, refresh, isVisible: visible, openBtw });
  let disposed = false;
  return {
    ...sidebar,
    dispose() {
      if (disposed) return;
      disposed = true;
      removeInput();
      btwPanel.dispose();
      if (slot.component === pages) slot.component = original;
      slot.visible = originalVisible;
      setActive(undefined);
      sidebar.dispose();
    },
  };
}
