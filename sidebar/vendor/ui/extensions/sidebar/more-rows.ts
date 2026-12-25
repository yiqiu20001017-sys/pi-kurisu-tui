import type { Theme } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, stripTerminalSequences, truncateToWidth, visibleWidth, wrapTextWithAnsi, type OverlayHandle, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { panelBottom, panelContent, panelTop } from "./panel.ts";
import { isSidebarInputBlocked } from "./resize.ts";

export function cleanListText(text: string): string {
  return stripTerminalSequences(text).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
}

type ListEntry = string | { styledText: string };
type ListSelection = { index: number; open(index: number): void };

export class MoreRows {
  private row = -1;
  private texts: readonly ListEntry[] = [];
  private selection?: ListSelection;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly title: string;

  constructor(tui: TUI, theme: Theme, title: string) {
    this.tui = tui;
    this.theme = theme;
    this.title = title;
  }

  render(row: number, total: number, visible: number, texts: readonly ListEntry[], clipped = false, selection?: ListSelection): string | undefined {
    const hidden = total - visible;
    this.row = hidden > 0 || clipped ? row : -1;
    this.texts = this.row < 0 ? [] : texts;
    this.selection = this.row < 0 ? undefined : selection;
    if (this.row < 0) return;
    return this.theme.fg("accent", hidden > 0 ? `+${hidden} more` : "+ more");
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left" || event.y !== this.row || isSidebarInputBlocked(this.tui)) return;
    showFullList(this.tui, this.theme, this.title, this.texts, this.selection);
    return { handled: true };
  }
}

function showFullList(tui: TUI, theme: Theme, title: string, entries: readonly ListEntry[], selection?: ListSelection): void {
  let overlay: OverlayHandle;
  let selected = selection?.index ?? 0;
  let reveal = Boolean(selection);
  let offset = 0;
  let pageSize = 1;
  let wrappedWidth = -1;
  let lines: { text: string; index: number }[] = [];
  let starts: number[] = [];
  const source = entries.map((entry) => typeof entry === "string" ? cleanListText(entry) : entry.styledText);
  const clampOffset = (next: number) => Math.max(0, Math.min(next, lines.length - pageSize));
  const scroll = (next: number) => {
    offset = clampOffset(next);
    tui.requestRender();
  };
  const select = (index: number) => {
    selected = Math.max(0, Math.min(index, source.length - 1));
    reveal = true;
    tui.requestRender();
  };
  const open = (index: number) => {
    if (!selection || index < 0 || index >= source.length) return;
    overlay.hide();
    selection.open(index);
  };
  overlay = tui.showOverlay({
    render(width) {
      const inner = Math.max(1, width - 4);
      if (wrappedWidth !== inner) {
        starts = [];
        lines = [];
        const indent = selection && inner > 2 ? "  " : "";
        source.forEach((text, index) => {
          starts.push(lines.length);
          for (const line of wrapTextWithAnsi(text, inner - indent.length)) {
            lines.push({ text: indent + line, index });
          }
        });
        wrappedWidth = inner;
        reveal = Boolean(selection);
      }
      const nextPageSize = Math.max(1, Math.floor(tui.terminal.rows * 0.8) - 3);
      if (nextPageSize !== pageSize && selection) reveal = true;
      pageSize = nextPageSize;
      const start = starts[selected];
      if (reveal && start !== undefined) {
        const end = Math.min(starts[selected + 1] ?? lines.length, start + pageSize);
        offset = Math.min(start, Math.max(offset, end - pageSize));
        reveal = false;
      }
      offset = clampOffset(offset);
      const range = `${lines.length ? offset + 1 : 0}–${Math.min(offset + pageSize, lines.length)}/${lines.length}`;
      const footer = selection ? `↑↓  Enter · Esc  ${range}` : `${range} · Esc`;
      const body = lines.slice(offset, offset + pageSize).map(({ text, index }, row) => {
        const active = selection && index === selected;
        const firstLine = starts[index] === offset + row;
        const label = active && firstLine && inner > 2 ? `› ${text.slice(2)}` : text;
        const color = active ? "warning" : selection ? "dim" : typeof entries[index] === "string" ? "accent" : undefined;
        return panelContent(theme, label, color, inner);
      });
      return [panelTop(theme, title, width), ...body,
        panelContent(theme, footer, "dim", inner), panelBottom(theme, width),
      ].map((line) => truncateToWidth(line, width, ""));
    },
    invalidate() {},
    handleInput(data) {
      if (matchesKey(data, Key.escape) || matchesKey(data, Key.ctrl("c"))) overlay.hide();
      else if (matchesKey(data, Key.enter)) open(selected);
      else if (matchesKey(data, Key.up)) selection ? select(selected - 1) : scroll(offset - 1);
      else if (matchesKey(data, Key.down)) selection ? select(selected + 1) : scroll(offset + 1);
      else if (matchesKey(data, Key.pageUp)) selection ? select(selected - pageSize) : scroll(offset - pageSize);
      else if (matchesKey(data, Key.pageDown)) selection ? select(selected + pageSize) : scroll(offset + pageSize);
      else if (matchesKey(data, Key.home)) selection ? select(0) : scroll(0);
      else if (matchesKey(data, Key.end)) selection ? select(source.length - 1) : scroll(lines.length);
    },
    handleMouse(event) {
      if (event.type === "wheel") {
        scroll(offset + (event.wheelDelta ?? 0));
        return { handled: true };
      }
      if (!selection || event.type !== "click" || event.button !== "left" || event.y < 1 || event.y > pageSize) return;
      const line = lines[offset + event.y - 1];
      if (!line) return;
      open(line.index);
      return { handled: true };
    },
  }, { width: Math.min(100, Math.floor(tui.terminal.columns * 0.8)), maxHeight: "80%", margin: 1 });
}

export function listTextClipped(texts: readonly string[], width: number): boolean {
  return texts.some((text) => visibleWidth(cleanListText(text)) > width);
}
