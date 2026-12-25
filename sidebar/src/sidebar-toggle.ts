import type { ExtensionCommandContext, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import { isViewportTUI, type TUI } from "@earendil-works/pi-tui";

type Footer = { refresh(): void; dispose(): void };
type Mount = (tui: TUI, theme: Theme) => void;
type InstallFooter = (ctx: ExtensionContext, mount: Mount, unmount: () => void) => Footer;
type LayoutTui = TUI & { layoutRoot?: unknown };
const MIN_COLUMNS = 120;

type ToggleOptions = { onOpen?: () => boolean };

export function createSidebarToggle(options: ToggleOptions = {}) {
  let toggle: (() => string | undefined) | undefined;

  const toggleSidebar = (ctx: ExtensionCommandContext): void => {
    if (ctx.mode !== "tui") return;
    if (!toggle) {
      ctx.ui.notify("The sidebar requires fullscreen mode and an active sidebar extension", "warning");
      return;
    }
    const message = toggle();
    if (message) {
      ctx.ui.notify(message, "info");
    }
  };

  const attachFooter = (install: InstallFooter, ctx: ExtensionContext, mount: Mount, unmount: () => void): Footer => {
    let viewport: TUI | undefined;
    let mounted = false;
    const installWidget = () => {
      mounted = false;
      return install(ctx, (tui, theme) => {
        if (isViewportTUI(tui)) viewport = tui;
        const host = tui as LayoutTui;
        const previousRoot = host.layoutRoot;
        mount(tui, theme);
        mounted = host.layoutRoot !== previousRoot;
      }, unmount);
    };
    let footer: Footer | undefined = installWidget();
    const toggleFooter = (): string | undefined => {
      if (footer) {
        footer.dispose();
        footer = undefined;
        return undefined;
      }
      footer = installWidget();
      if (!mounted) {
        footer.dispose();
        footer = undefined;
        return "Could not mount the sidebar";
      }
      if (viewport && viewport.terminal.columns < MIN_COLUMNS) {
        return `Sidebar enabled. It appears when the terminal is at least ${MIN_COLUMNS} columns wide.`;
      }
      // Hand the keyboard to the sidebar so ← / → switch panels without a click.
      return options.onOpen?.() ? "Sidebar shown. Use ←/→ to switch tabs and Esc to return to the editor." : "Sidebar shown";
    };
    if (viewport && mounted) toggle = toggleFooter;
    return {
      refresh: () => footer?.refresh(),
      dispose: () => {
        if (toggle === toggleFooter) toggle = undefined;
        footer?.dispose();
        footer = undefined;
      },
    };
  };

  return { attachFooter, toggleSidebar };
}
