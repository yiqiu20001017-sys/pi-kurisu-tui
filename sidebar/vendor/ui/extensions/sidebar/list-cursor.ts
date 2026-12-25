export class ListCursor {
  private index = 0;
  private offset = 0;
  focused = false;

  reset(index = 0): void {
    this.index = index;
    this.offset = 0;
  }

  select(index: number): void { this.index = index; }

  selected(length: number): number {
    return Math.max(0, Math.min(length - 1, this.index));
  }

  move(step: number, length: number): void {
    this.index = Math.max(0, Math.min(length - 1, this.selected(length) + step));
  }

  window<T>(rows: readonly T[], limit: number): readonly T[] {
    const index = this.selected(rows.length);
    this.offset = Math.max(0, Math.min(this.offset, rows.length - limit, index));
    this.offset = Math.max(this.offset, index - limit + 1);
    return rows.slice(this.offset, this.offset + limit);
  }
}
