import { InteractiveMode, type ExtensionContext, type ReadonlyFooterDataProvider } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

type StatusProvider = Pick<ReadonlyFooterDataProvider, "getExtensionStatuses">;
type SetWidget = ExtensionContext["ui"]["setWidget"];
type WidgetHost = { ui?: TUI; footerDataProvider?: StatusProvider };
type WidgetSetter = (this: WidgetHost, ...args: Parameters<SetWidget>) => ReturnType<SetWidget>;

const providers = new WeakMap<TUI, StatusProvider>();

/** Pi 1.6 keeps the status provider on InteractiveMode. Capture it during the
 * synchronous sidebar widget registration, without installing a custom footer. */
export function setSidebarWidget(ui: ExtensionContext["ui"], ...args: Parameters<SetWidget>): void {
  const proto: object = InteractiveMode.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, "setExtensionWidget");
  if (!descriptor?.configurable || typeof descriptor.value !== "function") {
    ui.setWidget(...args);
    return;
  }
  const original: WidgetSetter = descriptor.value;
  const capture: WidgetSetter = function (key, content, options) {
    const provider = this.footerDataProvider;
    if (key === args[0] && content === args[1] && this.ui && typeof provider?.getExtensionStatuses === "function") {
      providers.set(this.ui, provider);
    }
    return original.call(this, key, content, options);
  };
  Object.defineProperty(proto, "setExtensionWidget", { ...descriptor, value: capture });
  try {
    ui.setWidget(...args);
  } finally {
    Object.defineProperty(proto, "setExtensionWidget", descriptor);
  }
}

export function createExtensionStatusReader(tui: TUI): () => ReadonlyMap<string, string> | undefined {
  return () => providers.get(tui)?.getExtensionStatuses();
}
