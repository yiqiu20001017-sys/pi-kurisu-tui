import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import initializeBtw from "../vendor/btw/dist/index.ts";
import initializeUi from "../vendor/ui/extensions/index.ts";
import type { BtwOpenRequest, BtwService } from "./btw-panel.ts";
import { createCommandConsolidator } from "./commands.ts";
import { createSidebarToggle } from "./sidebar-toggle.ts";
import { mountTabs, type TabControls } from "./tabs.ts";

export default async function (pi: ExtensionAPI) {
  let controls: TabControls | undefined;
  const { scopedPi, registerConsolidatedCommands } = createCommandConsolidator(pi);

  const btwService = initializeBtw(scopedPi, {
    openInSidebar(request: BtwOpenRequest) {
      return controls?.openBtw(request) ?? false;
    },
    onRecentThreads() {
      controls?.refresh();
    },
  }) as BtwService;

  const sidebarToggle = createSidebarToggle({
    // Opening the sidebar also takes the keyboard, so ← / → switch panels right away.
    onOpen: () => controls?.focus() ?? false,
  });

  await initializeUi(
    scopedPi,
    (sidebar, tui, theme) => mountTabs(sidebar, tui, theme, {
      btw: btwService,
      setActive: (next) => { controls = next; },
    }),
    sidebarToggle.attachFooter,
  );

  registerConsolidatedCommands({
    toggleSidebar: sidebarToggle.toggleSidebar,
    focusTabs(ctx) {
      if (!controls?.focus()) {
        ctx.ui.notify("Sidebar tabs are available when the fullscreen sidebar is visible (120+ columns).", "info");
      }
    },
  });
}
