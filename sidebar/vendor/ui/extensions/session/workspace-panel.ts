import { basename, dirname } from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, truncateToWidth, visibleWidth, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { contains, getLayoutBox } from "../sidebar/hit-test.ts";
import { listTextClipped, MoreRows } from "../sidebar/more-rows.ts";
import { ListCursor } from "../sidebar/list-cursor.ts";
import { panelBottom, panelContent, panelTop } from "../sidebar/panel.ts";
import type { Workspace } from "./workspaces.ts";

export class WorkspacePanel implements Component {
  readonly cursor = new ListCursor();
  private rows: readonly Workspace[];
  private loading = true;
  private failed = false;
  private readonly more: MoreRows;
  private rendered: readonly Workspace[] = [];
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly isActive: (workspace: Workspace) => boolean;
  private readonly select: (workspace: Workspace) => void;
  private readonly manage: (workspace: Workspace) => void;
  private readonly refresh: () => void;
  private readonly getPreviewLimit: () => number;

  constructor(
    tui: TUI,
    theme: Theme,
    current: Workspace,
    isActive: (workspace: Workspace) => boolean,
    select: (workspace: Workspace) => void,
    manage: (workspace: Workspace) => void,
    refresh: () => void,
    getPreviewLimit: () => number,
  ) {
    this.tui = tui;
    this.theme = theme;
    this.isActive = isActive;
    this.select = select;
    this.manage = manage;
    this.refresh = refresh;
    this.getPreviewLimit = getPreviewLimit;
    this.rows = [current];
    this.more = new MoreRows(tui, theme, "WORKSPACES");
  }

  setRows(rows: readonly Workspace[]): void {
    const previous = this.rows[this.cursor.selected(this.rows.length)];
    this.rows = rows;
    this.cursor.reset(Math.max(0, rows.findIndex((row) => row.cwd === previous?.cwd)));
    this.loading = false;
    this.failed = false;
    this.tui.requestRender();
  }

  showLoading(): void {
    this.loading = true;
    this.failed = false;
    this.tui.requestRender();
  }

  showError(): void {
    this.loading = false;
    this.failed = true;
    this.tui.requestRender();
  }

  isInsidePanel(x: number, y: number): boolean {
    const box = getLayoutBox(this.tui, this);
    return Boolean(box && contains(box.rect, x, y) && contains(box.clip, x, y));
  }

  get rowCount(): number { return this.rows.length; }
  get frameRows(): number { return 2 + Number(this.failed); }

  moveSelection(step: number): void { this.cursor.move(step, this.rows.length); }

  openSelection(): void {
    const row = this.rows[this.cursor.selected(this.rows.length)];
    if (row) this.select(row);
  }

  manageSelection(): void {
    const row = this.rows[this.cursor.selected(this.rows.length)];
    if (row) this.manage(row);
  }

  handleMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left") return;
    if (event.y === 0) {
      this.refresh();
      return { handled: true };
    }
    const overflow = this.more.handleMouse(event);
    if (overflow) return overflow;
    const row = this.rendered[event.y - 1];
    if (!row || !this.rows.includes(row)) return;
    this.cursor.select(this.rows.indexOf(row));
    if (event.width >= 9 && event.x === event.width - 3) this.manageSelection();
    else this.openSelection();
    return { handled: true };
  }

  render(width: number): string[] {
    const inner = Math.max(1, width - 4);
    const labelWidth = width >= 9 ? inner - 2 : inner;
    const selected = this.rows[this.cursor.selected(this.rows.length)];
    this.rendered = this.cursor.window(this.rows, this.getPreviewLimit());
    const names = this.rows.map(({ cwd }) => basename(cwd) || cwd);
    const clippedLabels: string[] = [];
    const lines = this.rendered.map((workspace) => {
      const name = basename(workspace.cwd) || workspace.cwd;
      const label = names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} · ${dirname(workspace.cwd)}`;
      clippedLabels.push(label);
      const active = this.isActive(workspace);
      const highlighted = this.cursor.focused && workspace === selected;
      const marker = highlighted ? "›" : active ? "●" : "○";
      const text = stripTerminalSequences(label).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ");
      const labelText = truncateToWidth(`${marker} ${text}`, labelWidth, "…");
      const content = width >= 9 ? labelText + " ".repeat(labelWidth - visibleWidth(labelText)) + " ×" : labelText;
      return panelContent(this.theme, content, highlighted ? "warning" : active ? "accent" : "dim", inner);
    });
    if (this.failed) lines.push(panelContent(this.theme, "Load failed", "warning", inner));
    const rows = this.rows;
    const overflow = this.more.render(lines.length + 1, rows.length, this.rendered.length,
      rows.map(({ cwd }) => cwd), listTextClipped(clippedLabels, labelWidth - 2), {
        index: this.cursor.selected(rows.length),
        open: (index) => {
          const currentIndex = this.rows.findIndex(({ cwd }) => cwd === rows[index]?.cwd);
          if (currentIndex < 0) return;
          this.cursor.select(currentIndex);
          this.openSelection();
        },
      });
    if (overflow) lines.push(panelContent(this.theme, overflow, "accent", inner));
    return [panelTop(this.theme, this.loading ? "WORKSPACES …" : "WORKSPACES ↻", width), ...lines, panelBottom(this.theme, width)]
      .map((line) => truncateToWidth(line, width, ""));
  }

  invalidate(): void {}
}
