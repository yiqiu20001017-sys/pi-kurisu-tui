import type { ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { isViewportTUI, type TUI } from "@earendil-works/pi-tui";
import { setSidebarWidget } from "../../../../src/extension-status.ts";

export type FooterController = {
  refresh(): void;
  dispose(): void;
};

export function installFooter(
  ctx: ExtensionContext,
  onMount?: (tui: TUI, theme: Theme) => void,
  onUnmount?: () => void,
): FooterController {
  // local-fix: regular TUI keeps another extension footer
  // setFooter disposes the previous footer before invoking its factory. Probe
  // the real TUI first so regular mode leaves another extension's footer alone.
  const modeProbeKey = "pi-ui-extension:footer-mode-probe";
  let fullscreen = false;
  ctx.ui.setWidget(modeProbeKey, (probeTui) => {
    fullscreen = isViewportTUI(probeTui);
    return { render: () => [], invalidate(): void {} };
  });
  ctx.ui.setWidget(modeProbeKey, undefined);
  if (!fullscreen) {
    return { refresh(): void {}, dispose(): void {} };
  }

  let tui: TUI | undefined;

  // local-fix: sidebar publishes visibility without owning the footer
  // Mount the fullscreen sidebar through a zero-line widget instead of taking
  // over the footer. Another extension's footer (e.g. pi-agent-hud) therefore
  // renders only while the sidebar is hidden, including during resize.
  const sidebarHostKey = "pi-ui-extension:sidebar-host";
  setSidebarWidget(ctx.ui, sidebarHostKey, (hostTui, hostTheme) => {
    tui = hostTui;
    const layoutTui = hostTui as typeof hostTui & { layoutRoot?: unknown; [key: symbol]: unknown };
    const previousRoot = layoutTui.layoutRoot;
    onMount?.(hostTui, hostTheme);
    const sidebarRoot = layoutTui.layoutRoot;
    const visibilityKey = Symbol.for("pi-local-fix:sidebar-visible");
    const isSidebarVisible = () => sidebarRoot !== previousRoot &&
      layoutTui.layoutRoot === sidebarRoot && hostTui.terminal.columns >= 120;
    layoutTui[visibilityKey] = isSidebarVisible;
    return {
      render: () => [],
      invalidate(): void {},
      dispose(): void {
        if (layoutTui[visibilityKey] === isSidebarVisible) delete layoutTui[visibilityKey];
        onUnmount?.();
        if (tui === hostTui) tui = undefined;
      },
    };
  }, { placement: "belowEditor" });

  return {
    refresh: () => tui?.requestRender(),
    dispose: () => {
      ctx.ui.setWidget(sidebarHostKey, undefined);
      tui = undefined;
    },
  };
}
