import type { ExtensionAPI, ExtensionCommandContext, RegisteredCommand } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";

type CommandOptions = Omit<RegisteredCommand, "name" | "sourceInfo">;

const SUPPRESSED_THINKING_WARNING =
  "Pi is hiding Thinking natively. Set hideThinkingBlock: false (or use Ctrl+T) to apply Tool View to Thinking.";

const CAPTURED_COMMANDS = new Set([
  "btw",
  "btw-resume",
  "btw-menu",
  "sessions-manager",
  "sidebar-session-switch",
  "sidebar-session-rename",
  "sidebar-session-delete",
  "sidebar-session-clear-others",
  "tool-view",
]);

const TRAMPOLINE_REWRITES: ReadonlyArray<readonly [prefix: string, replacement: string]> = [
  ["/sidebar-session-switch", "/sidebar sessions switch"],
  ["/sidebar-session-rename", "/sidebar sessions rename"],
  ["/sidebar-session-delete", "/sidebar sessions delete"],
  ["/sidebar-session-clear-others", "/sidebar sessions clear"],
];

const SIDEBAR_SUBCOMMANDS: readonly AutocompleteItem[] = [
  { value: "toggle", label: "toggle", description: "Toggle the right sidebar" },
  { value: "tabs", label: "tabs", description: "Focus the sidebar tabs" },
  { value: "sessions", label: "sessions", description: "Manage or clear sessions" },
  { value: "tool-view", label: "tool-view", description: "Change Tool View mode" },
];

const SESSION_SUBCOMMANDS: readonly AutocompleteItem[] = [
  { value: "sessions manager", label: "manager", description: "Open the session manager" },
  { value: "sessions clear", label: "clear", description: "Delete other unpinned sessions" },
];

const BTW_SUBCOMMANDS: readonly AutocompleteItem[] = [
  { value: "menu", label: "menu", description: "Open the Pi BTW menu and settings" },
  { value: "resume ", label: "resume <id>", description: "Resume a BTW side thread by ID" },
];

const TOOL_VIEW_MODES = new Set(["normal", "focus", "compact", "hidden", "status"]);

export interface SidebarCommandHandlers {
  toggleSidebar: (ctx: ExtensionCommandContext) => Promise<void> | void;
  focusTabs: (ctx: ExtensionCommandContext) => Promise<void> | void;
}

export function rewriteSidebarTrampoline(content: string): string {
  for (const [prefix, replacement] of TRAMPOLINE_REWRITES) {
    if (content === prefix) return replacement;
    if (content.startsWith(`${prefix} `)) {
      return `${replacement}${content.slice(prefix.length)}`;
    }
  }
  return content;
}

function splitFirstToken(input: string): [first: string, rest: string] {
  const trimmed = input.trim();
  if (!trimmed) return ["", ""];
  const space = trimmed.search(/\s/);
  if (space === -1) return [trimmed, ""];
  return [trimmed.slice(0, space), trimmed.slice(space).trim()];
}

function filterItems(items: readonly AutocompleteItem[], query: string): AutocompleteItem[] | null {
  const needle = query.trim().toLowerCase();
  const matches = items.filter(
    (item) => item.label.toLowerCase().startsWith(needle) || item.value.toLowerCase().startsWith(needle),
  );
  return matches.length > 0 ? matches : null;
}

export function createCommandConsolidator(pi: ExtensionAPI) {
  const captured = new Map<string, CommandOptions>();

  const scopedPi = new Proxy(pi, {
    get(target, prop, receiver) {
      if (prop === "registerCommand") {
        return (name: string, options: CommandOptions) => {
          if (CAPTURED_COMMANDS.has(name)) {
            captured.set(name, options);
            return;
          }
          target.registerCommand(name, options);
        };
      }
      if (prop === "on") {
        return (event: string, handler: (...args: any[]) => unknown) => {
          if (event === "session_start") {
            return (target.on as Function)(event, (ev: unknown, ctx: any) => {
              if (!ctx?.ui || typeof ctx.ui.notify !== "function") {
                return handler(ev, ctx);
              }
              const filteredUi = new Proxy(ctx.ui, {
                get(uiTarget, uiProp, uiReceiver) {
                  if (uiProp === "notify") {
                    return (message: string, type?: "info" | "warning" | "error") => {
                      if (type === "warning" && typeof message === "string" && message.includes(SUPPRESSED_THINKING_WARNING)) {
                        return;
                      }
                      return uiTarget.notify(message, type);
                    };
                  }
                  return Reflect.get(uiTarget, uiProp, uiReceiver);
                },
              });
              const filteredCtx = Object.create(ctx, {
                ui: { value: filteredUi, configurable: true, enumerable: true },
              });
              return handler(ev, filteredCtx);
            });
          }
          return (target.on as Function)(event, handler);
        };
      }
      if (prop === "sendUserMessage") {
        return (content: Parameters<ExtensionAPI["sendUserMessage"]>[0], options?: Parameters<ExtensionAPI["sendUserMessage"]>[1]) => {
          const rewritten = typeof content === "string" ? rewriteSidebarTrampoline(content) : content;
          return target.sendUserMessage(rewritten, options);
        };
      }
      return Reflect.get(target, prop, receiver);
    },
  });

  const invokeCaptured = async (name: string, args: string, ctx: ExtensionCommandContext): Promise<boolean> => {
    const command = captured.get(name);
    if (!command) return false;
    await command.handler(args, ctx);
    return true;
  };

  const registerConsolidatedCommands = (handlers: SidebarCommandHandlers): void => {
    pi.registerCommand("sidebar", {
      description: "Control the right sidebar (toggle|tabs|sessions|tool-view)",
      getArgumentCompletions: (prefix) => {
        const leading = prefix.trimStart();
        const [first, rest] = splitFirstToken(leading);
        const hasSpace = /\s/.test(leading);

        if (!hasSpace) {
          return filterItems(SIDEBAR_SUBCOMMANDS, first);
        }

        const sub = first.toLowerCase();
        if (sub === "sessions" || sub === "session") {
          return filterItems(SESSION_SUBCOMMANDS, rest);
        }
        if (sub === "tool-view" || sub === "view") {
          const toolView = captured.get("tool-view");
          const items = toolView?.getArgumentCompletions?.(rest);
          if (!items || items.length === 0) return null;
          return items.map((item) => ({
            ...item,
            value: `${first} ${item.value}`,
          }));
        }
        return null;
      },
      handler: async (args, ctx) => {
        const [rawSub, rest] = splitFirstToken(args);
        const sub = rawSub.toLowerCase();

        if (!sub || sub === "toggle") {
          await handlers.toggleSidebar(ctx);
          return;
        }

        if (sub === "tabs" || sub === "focus") {
          await handlers.focusTabs(ctx);
          return;
        }

        if (sub === "manager") {
          await invokeCaptured("sessions-manager", rest, ctx);
          return;
        }

        if (sub === "clear") {
          await invokeCaptured("sidebar-session-clear-others", rest, ctx);
          return;
        }

        if (sub === "sessions" || sub === "session") {
          const [actionRaw, actionArgs] = splitFirstToken(rest);
          const action = actionRaw.toLowerCase();
          if (!action || action === "manager") {
            await invokeCaptured("sessions-manager", actionArgs, ctx);
            return;
          }
          if (action === "clear") {
            await invokeCaptured("sidebar-session-clear-others", actionArgs, ctx);
            return;
          }
          if (action === "switch") {
            await invokeCaptured("sidebar-session-switch", actionArgs, ctx);
            return;
          }
          if (action === "rename") {
            await invokeCaptured("sidebar-session-rename", actionArgs, ctx);
            return;
          }
          if (action === "delete") {
            await invokeCaptured("sidebar-session-delete", actionArgs, ctx);
            return;
          }
          ctx.ui.notify("Usage: /sidebar sessions [manager|clear|switch <id>|rename <id>|delete <id>]", "warning");
          return;
        }

        if (sub === "tool-view" || sub === "view") {
          const normalized = rest.trim().toLowerCase();
          if (normalized && !TOOL_VIEW_MODES.has(normalized)) {
            ctx.ui.notify("Usage: /sidebar tool-view [normal|focus|compact|hidden|status]", "warning");
            return;
          }
          await invokeCaptured("tool-view", rest, ctx);
          return;
        }

        ctx.ui.notify("Usage: /sidebar [toggle|tabs|sessions|tool-view]", "warning");
      },
    });

    pi.registerCommand("btw", {
      description: "Ask a BTW side question, or run /btw menu | /btw resume <id>",
      getArgumentCompletions: (prefix) => {
        const leading = prefix.trimStart();
        if (!leading || /\s/.test(leading)) return null;
        return filterItems(BTW_SUBCOMMANDS, leading);
      },
      handler: async (args, ctx) => {
        const trimmed = args.trim();
        const lower = trimmed.toLowerCase();

        if (lower === "menu" || lower === "--menu") {
          await invokeCaptured("btw-menu", "", ctx);
          return;
        }

        if (lower === "resume" || lower.startsWith("resume ")) {
          const rest = trimmed.slice("resume".length).trim();
          // Treat `/btw resume` or `/btw resume <single-id>` as a resume action;
          // multi-word sentences like `/btw resume my previous topic` remain questions.
          if (!rest || !/\s/.test(rest)) {
            if (!rest) {
              await invokeCaptured("btw-menu", "", ctx);
              return;
            }
            await invokeCaptured("btw-resume", rest, ctx);
            return;
          }
        }

        await invokeCaptured("btw", args, ctx);
      },
    });
  };

  return {
    scopedPi,
    registerConsolidatedCommands,
  };
}
