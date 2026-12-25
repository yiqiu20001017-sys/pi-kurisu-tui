import type { Component, TUI } from "@earendil-works/pi-tui";

type Rect = { x: number; y: number; width: number; height: number };
type LayoutBox = { component: Component; rect: Rect; clip: Rect; children: readonly LayoutBox[] };

export function contains(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.width && y >= rect.y && y < rect.y + rect.height;
}

export function getLayoutBox(tui: TUI, component: Component): LayoutBox | undefined {
  const root = (tui as TUI & { currentLayout?: { root: LayoutBox } }).currentLayout?.root;
  function find(box: LayoutBox): LayoutBox | undefined {
    if (box.component === component) return box;
    for (const child of box.children) {
      const match = find(child);
      if (match) return match;
    }
  }
  return root ? find(root) : undefined;
}
