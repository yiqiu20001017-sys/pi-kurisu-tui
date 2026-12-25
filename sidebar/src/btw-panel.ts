import type { AssistantMessage } from "@earendil-works/pi-ai";
import {
  AssistantMessageComponent,
  getMarkdownTheme,
  UserMessageComponent,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  CURSOR_MARKER,
  Editor,
  Key,
  matchesKey,
  renderFakeCursor,
  ScrollView,
  Spacer,
  Text,
  truncateToWidth,
  VStack,
  visibleWidth,
  type Component,
  type EditorTheme,
  type TUI,
  type TuiMouseEvent,
} from "@earendil-works/pi-tui";
import { cleanListText } from "../vendor/ui/extensions/sidebar/more-rows.ts";
import { isSidebarInputBlocked } from "../vendor/ui/extensions/sidebar/resize.ts";

export type BtwThreadSummary = {
  readonly id: string;
  readonly title: string;
  readonly questionCount: number;
  readonly isRunning: boolean;
  readonly updatedAt: number;
};

export type BtwTranscriptTurn =
  | { readonly kind: "mainContext"; readonly snapshot: { readonly text: string } }
  | { readonly kind: "error"; readonly question: string; readonly answer: string }
  | { readonly kind: "answered"; readonly question: string; readonly answer: string; readonly response: AssistantMessage };

export type BtwRunSnapshot = {
  readonly pendingQuestion: string;
  readonly streamingAnswer: string;
  readonly phase: "thinking" | "answering";
  readonly queuedQuestions: readonly string[];
  readonly model?: { readonly provider: string; readonly id: string };
};

export type BtwThreadDetail = {
  readonly id: string;
  readonly title: string;
  readonly turns: readonly BtwTranscriptTurn[];
  readonly thinkingLevel: string;
  readonly supportedThinkingLevels: readonly string[];
  readonly model?: { readonly provider: string; readonly id: string };
  readonly run?: BtwRunSnapshot;
};

export type BtwDefaultMeta = {
  readonly model?: { readonly provider: string; readonly id: string };
  readonly thinkingLevel: string;
  readonly supportedThinkingLevels: readonly string[];
};

export type BtwService = {
  getThreads(): readonly BtwThreadSummary[];
  getThread(id: string): BtwThreadDetail | undefined;
  getDefaultMeta(): BtwDefaultMeta;
  ask(
    threadId: string | undefined,
    question: string,
  ): Promise<{ readonly ok: true; readonly threadId: string } | { readonly ok: false; readonly error: string }>;
  cancel(threadId: string): boolean;
  cycleThinkingLevel(threadId?: string): string | undefined;
  subscribe(listener: () => void): () => void;
};

export type BtwOpenRequest =
  | { readonly kind: "open" }
  | { readonly kind: "ask"; readonly question: string }
  | { readonly kind: "resume"; readonly threadId: string };

type PanelView = "list" | "thread";
type ButtonSpan = { readonly start: number; readonly end: number };
type SpinnerState = { readonly frame: string; readonly label: string };

const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;
const SPINNER_INTERVAL_MS = 80;
const NEW_THREAD_DRAFT_KEY = "__new__";
const MAX_QUEUED_LINES = 2;

function stripShellIntegrationMarkers(line: string): string {
  return line.replace(/\u001b\]133;[^\u0007\u001b]*(?:\u0007|\u001b\\)/gu, "");
}

function escapeTerminalControls(text: string): string {
  return [...text].map((character) => {
    if (character === "\n") return character;
    if (character === "\t") return "    ";
    const code = character.charCodeAt(0);
    if (code <= 31 || (code >= 127 && code <= 159)) {
      return `\\x${code.toString(16).padStart(2, "0")}`;
    }
    return character;
  }).join("");
}

function thinkingBorder(theme: Theme, level: string | undefined, focused: boolean, text: string): string {
  if (!focused) return theme.fg("borderMuted", text);
  if (level && typeof theme.getThinkingBorderColor === "function") {
    return theme.getThinkingBorderColor(level as never)(text);
  }
  return theme.fg("accent", text);
}

function fittingHint(width: number, variants: readonly string[]): string {
  return variants.find((hint) => visibleWidth(hint) <= Math.max(0, width)) ?? "";
}

function renderWorkingTopBorder(
  width: number,
  hiddenLineCount: number,
  borderColor: (text: string) => string,
  theme: Theme,
  spinner: SpinnerState,
): string {
  if (width <= 0) return "";
  const fullLabel = `${theme.fg("accent", spinner.frame)} ${theme.fg("muted", spinner.label)}`;
  const shortLabel = theme.fg("accent", spinner.frame);
  const overflow = hiddenLineCount > 0 ? ` ↑ ${hiddenLineCount} ` : "";
  const overflowWidth = visibleWidth(overflow);
  let label = fullLabel;
  let labelWidth = visibleWidth(label);
  if (width < labelWidth + 5) {
    label = shortLabel;
    labelWidth = visibleWidth(label);
  }
  if (overflow && width >= labelWidth + overflowWidth + 7) {
    const remaining = width - labelWidth - overflowWidth - 5;
    const left = Math.max(1, Math.floor(remaining / 2));
    const right = Math.max(0, remaining - left);
    return borderColor("── ") + label + borderColor(` ${"─".repeat(left)}${overflow}${"─".repeat(right)}`);
  }
  if (width >= labelWidth + 5) {
    return borderColor("── ") + label + borderColor(` ${"─".repeat(width - labelWidth - 4)}`);
  }
  const prefix = Math.min(2, Math.max(0, width - labelWidth));
  return borderColor("─".repeat(prefix)) + label + borderColor("─".repeat(Math.max(0, width - prefix - labelWidth)));
}

class PasteGuard {
  private active = false;
  consume(data: string): boolean {
    const wasActive = this.active;
    const starts = data.includes("\x1b[200~");
    if (starts) this.active = true;
    if (this.active && data.includes("\x1b[201~")) this.active = false;
    return wasActive || starts;
  }
}

class PreservingScrollView extends ScrollView {
  override updateLayout(contentHeight: number, viewportHeight: number, requestRender: () => void): void {
    const preserveManual = !this.isFollowingEnd;
    super.updateLayout(contentHeight, viewportHeight, requestRender);
    if (preserveManual && this.isFollowingEnd) {
      this.scrollTo(this.scrollTop, { disableFollow: true });
    }
  }
}

class BtwSidebarComposer extends Editor {
  private readonly uiTheme: Theme;
  private readonly callbacks: {
    dispatch(data: string): void;
    onFocusRequest(): void;
    getPlaceholder(): string;
    getSpinner(): SpinnerState | undefined;
  };

  constructor(
    tui: TUI,
    editorTheme: EditorTheme,
    uiTheme: Theme,
    callbacks: {
      dispatch(data: string): void;
      onFocusRequest(): void;
      getPlaceholder(): string;
      getSpinner(): SpinnerState | undefined;
    },
  ) {
    super(tui, editorTheme, { paddingX: 1 });
    this.uiTheme = uiTheme;
    this.callbacks = callbacks;
  }

  override get capturesViewportInput(): boolean {
    return true;
  }

  override handleInput(data: string): void {
    this.callbacks.dispatch(data);
  }

  handleEditorInput(data: string): void {
    super.handleInput(data);
  }

  override handleMouse(event: TuiMouseEvent) {
    if (event.type === "click" && event.button === "left") {
      this.callbacks.onFocusRequest();
      super.handleMouse(event);
      return { handled: true, focus: true };
    }
    return super.handleMouse(event);
  }

  override render(width: number): string[] {
    if (width <= 0) return [];
    const rendered = super.render(Math.max(3, width));
    if (!this.focused && !this.getText() && rendered.length >= 3) {
      const placeholder = this.callbacks.getPlaceholder();
      if (placeholder && width > 2) {
        rendered[1] = " " + truncateToWidth(this.uiTheme.fg("dim", placeholder), Math.max(1, width - 2), "…");
      }
    }
    return rendered.map((line) => {
      if (width <= 2 && line.includes(CURSOR_MARKER)) {
        return CURSOR_MARKER + renderFakeCursor(" ") + " ".repeat(width - 1);
      }
      return truncateToWidth(line, width, "");
    });
  }

  protected override renderTopBorder(width: number, hiddenLineCount: number): string {
    const spinner = this.callbacks.getSpinner();
    if (!spinner) return super.renderTopBorder(width, hiddenLineCount);
    return renderWorkingTopBorder(width, hiddenLineCount, this.borderColor, this.uiTheme, spinner);
  }
}

type CachedTurn = {
  readonly turn: BtwTranscriptTurn;
  readonly components: readonly Component[];
};

export type BtwSidebarPanelOptions = {
  readonly tui: TUI;
  readonly theme: Theme;
  readonly service: BtwService;
  readonly isActivePage: () => boolean;
  readonly ensureSidebarFocused: () => boolean;
};

export class BtwSidebarPanel {
  readonly component: Component;

  private view: PanelView = "list";
  private activeThreadId: string | undefined;
  private selectedThreadId: string | undefined;
  private sidebarFocused = false;
  private inputFocused = false;
  private savedMainFocus: Component | null = null;
  private warning: string | undefined;
  private disposed = false;

  private readonly drafts = new Map<string, string>();
  private readonly pasteGuard = new PasteGuard();
  private readonly listScroll: ScrollView;
  private readonly transcriptScroll: PreservingScrollView;
  private readonly composer: BtwSidebarComposer;
  private readonly unsubscribeService: () => void;

  private spinnerFrame = 0;
  private spinnerTimer: ReturnType<typeof setInterval> | undefined;

  private backSpan: ButtonSpan | undefined;
  private newSpan: ButtonSpan | undefined;

  // Per-thread transcript component cache to avoid rebuilding Markdown on every render.
  private cachedThreadId: string | undefined;
  private cachedTurns: CachedTurn[] = [];
  private cachedPendingQuestion: string | undefined;
  private cachedPendingComponent: UserMessageComponent | undefined;
  private cachedStreamingComponent: AssistantMessageComponent | undefined;
  private cachedStreamingAnswer = "";

  private readonly options: BtwSidebarPanelOptions;

  constructor(options: BtwSidebarPanelOptions) {
    this.options = options;
    const { tui, theme, service } = options;

    const editorTheme: EditorTheme = {
      borderColor: (text) => thinkingBorder(theme, this.currentThinkingLevel(), this.inputFocused, text),
      selectList: {
        selectedPrefix: (text) => theme.fg("accent", text),
        selectedText: (text) => theme.fg("accent", text),
        description: (text) => theme.fg("muted", text),
        scrollInfo: (text) => theme.fg("dim", text),
        noMatch: (text) => theme.fg("warning", text),
      },
    };

    this.composer = new BtwSidebarComposer(tui, editorTheme, theme, {
      dispatch: (data) => this.handleComposerInput(data),
      onFocusRequest: () => {
        if (this.options.ensureSidebarFocused()) this.focusInput();
      },
      getPlaceholder: () => this.placeholderText(),
      getSpinner: () => this.activeSpinner(),
    });
    this.composer.onChange = () => {
      this.warning = undefined;
      this.drafts.set(this.currentDraftKey(), this.composer.getText());
    };
    this.composer.onSubmit = (text) => {
      void this.handleSubmit(text);
    };

    const topBar: Component = {
      render: (width) => [this.renderTopBar(width)],
      invalidate: () => {},
      handleMouse: (event) => this.handleTopBarMouse(event),
    };

    const topRule: Component = {
      render: (width) => [theme.fg("borderMuted", "─".repeat(Math.max(1, width)))],
      invalidate: () => {},
    };

    const listContent: Component = {
      render: (width) => this.renderThreadList(width),
      invalidate: () => {},
      handleMouse: (event) => this.handleThreadListMouse(event),
    };
    this.listScroll = new ScrollView(listContent, {
      follow: "none",
      overscroll: "contain",
      scrollbar: "auto",
      scrollbarTrackStyle: (text) => theme.fg("borderMuted", text),
      scrollbarThumbStyle: (text) => theme.fg("accent", text),
    });

    const transcriptContent: Component = {
      render: (width) => this.renderTranscript(width),
      invalidate: () => this.invalidateTranscriptCache(),
    };
    this.transcriptScroll = new PreservingScrollView(transcriptContent, {
      follow: "end",
      overscroll: "contain",
      scrollbar: "auto",
      scrollbarTrackStyle: (text) => theme.fg("borderMuted", text),
      scrollbarThumbStyle: (text) => theme.fg("accent", text),
    });

    const steeringBar: Component = {
      render: (width) => this.renderSteeringQueue(width),
      invalidate: () => {},
    };

    const footerBar: Component = {
      render: (width) => [this.renderFooter(width)],
      invalidate: () => {},
    };

    this.component = new VStack([
      { component: topBar, basis: 1, grow: 0, shrink: 0, minSize: 1 },
      { component: topRule, basis: 1, grow: 0, shrink: 0, minSize: 1 },
      { component: this.listScroll, basis: 0, grow: 1, shrink: 1, minSize: 1, visible: () => this.view === "list" },
      { component: this.transcriptScroll, basis: 0, grow: 1, shrink: 1, minSize: 1, visible: () => this.view === "thread" },
      {
        component: steeringBar,
        basis: "auto",
        grow: 0,
        shrink: 1,
        minSize: 0,
        maxSize: MAX_QUEUED_LINES,
        visible: () => this.activeQueuedQuestions().length > 0,
      },
      { component: this.composer, basis: "auto", grow: 0, shrink: 1, minSize: 3 },
      { component: footerBar, basis: 1, grow: 0, shrink: 0, minSize: 1 },
    ]);

    this.unsubscribeService = service.subscribe(() => this.onServiceUpdate());
    this.syncSpinner();
  }

  isInputFocused(): boolean {
    return this.inputFocused && this.options.tui.getFocusedComponent() === this.composer;
  }

  setSidebarFocused(focused: boolean): void {
    this.sidebarFocused = focused;
    if (!focused) this.blurInput();
  }

  focusInput(): void {
    if (this.disposed || isSidebarInputBlocked(this.options.tui)) return;
    const current = this.options.tui.getFocusedComponent();
    if (current !== this.composer) {
      this.savedMainFocus = current;
      this.options.tui.setFocus(this.composer);
    }
    this.inputFocused = true;
    this.sidebarFocused = true;
    this.options.tui.requestRender();
  }

  blurInput(): void {
    const wasInputFocused = this.inputFocused;
    this.inputFocused = false;
    if (this.options.tui.getFocusedComponent() === this.composer) {
      this.options.tui.setFocus(this.savedMainFocus);
    }
    this.savedMainFocus = null;
    if (wasInputFocused) this.options.tui.requestRender();
  }

  openList(): void {
    this.saveDraft();
    this.view = "list";
    this.warning = undefined;
    this.loadDraft(NEW_THREAD_DRAFT_KEY);
    this.blurInput();
    this.syncSpinner();
    this.options.tui.requestRender();
  }

  openThread(threadId: string, focusComposer = true): boolean {
    if (!this.options.service.getThread(threadId)) return false;
    this.saveDraft();
    this.view = "thread";
    this.activeThreadId = threadId;
    this.selectedThreadId = threadId;
    this.warning = undefined;
    this.loadDraft(threadId);
    this.transcriptScroll.scrollToEnd();
    if (focusComposer) this.focusInput();
    this.syncSpinner();
    this.options.tui.requestRender();
    return true;
  }

  startNewThread(focusComposer = true): void {
    this.saveDraft();
    this.view = "thread";
    this.activeThreadId = undefined;
    this.warning = undefined;
    this.loadDraft(NEW_THREAD_DRAFT_KEY);
    this.transcriptScroll.scrollToEnd();
    if (focusComposer) this.focusInput();
    this.syncSpinner();
    this.options.tui.requestRender();
  }

  handleOpenRequest(request: BtwOpenRequest): boolean {
    if (request.kind === "resume") {
      return this.openThread(request.threadId, true);
    }
    if (request.kind === "ask") {
      this.startNewThread(true);
      void this.askInCurrentView(request.question);
      return true;
    }
    // Plain `/btw` opens the BTW tab and focuses the input right away (in list view by default).
    if (this.view !== "list") {
      this.saveDraft();
      this.view = "list";
      this.loadDraft(NEW_THREAD_DRAFT_KEY);
    }
    this.warning = undefined;
    this.focusInput();
    this.syncSpinner();
    this.options.tui.requestRender();
    return true;
  }

  /** Keyboard navigation when the BTW tab is focused in nav/list mode (composer not focused). */
  handleNavInput(data: string): boolean {
    if (matchesKey(data, Key.tab)) {
      this.focusInput();
      return true;
    }
    if (this.view === "list") {
      const threads = this.options.service.getThreads();
      const selected = this.selectedThreadIndex(threads);
      if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
        if (threads.length === 0) return true;
        const step = matchesKey(data, Key.up) ? -1 : 1;
        const next = Math.max(0, Math.min(selected + step, threads.length - 1));
        this.selectedThreadId = threads[next]?.id;
        this.revealListIndex(next);
        this.options.tui.requestRender();
        return true;
      }
      if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
        const step = Math.max(1, this.listScroll.viewportHeight - 1) * (matchesKey(data, Key.pageUp) ? -1 : 1);
        this.listScroll.scrollBy(step);
        this.options.tui.requestRender();
        return true;
      }
      if (matchesKey(data, Key.enter)) {
        const target = threads[selected];
        if (target) this.openThread(target.id, true);
        else this.focusInput();
        return true;
      }
      if (data === "n" || data === "N") {
        this.startNewThread(true);
        return true;
      }
      return false;
    }

    // Thread view in nav mode
    if (matchesKey(data, Key.backspace)) {
      this.openList();
      return true;
    }
    if (matchesKey(data, Key.enter)) {
      this.focusInput();
      return true;
    }
    if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
      this.transcriptScroll.scrollBy(matchesKey(data, Key.up) ? -1 : 1);
      this.options.tui.requestRender();
      return true;
    }
    if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
      const step = Math.max(1, this.transcriptScroll.viewportHeight - 2) * (matchesKey(data, Key.pageUp) ? -1 : 1);
      this.transcriptScroll.scrollBy(step);
      this.options.tui.requestRender();
      return true;
    }
    if (data === "n" || data === "N") {
      this.startNewThread(true);
      return true;
    }
    return false;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopSpinner();
    this.unsubscribeService();
    this.blurInput();
    this.listScroll.setScrollbarActive(false);
    this.listScroll.setScrollbar("hidden");
    this.transcriptScroll.setScrollbarActive(false);
    this.transcriptScroll.setScrollbar("hidden");
  }

  private currentDraftKey(): string {
    return this.view === "thread" && this.activeThreadId ? this.activeThreadId : NEW_THREAD_DRAFT_KEY;
  }

  private saveDraft(): void {
    const text = this.composer.getText();
    const key = this.currentDraftKey();
    if (text) this.drafts.set(key, text);
    else this.drafts.delete(key);
  }

  private loadDraft(key: string): void {
    const next = this.drafts.get(key) ?? "";
    if (this.composer.getText() !== next) {
      this.composer.setText(next);
    }
  }

  private currentDetail(): BtwThreadDetail | undefined {
    return this.view === "thread" && this.activeThreadId
      ? this.options.service.getThread(this.activeThreadId)
      : undefined;
  }

  private currentThinkingLevel(): string {
    return this.currentDetail()?.thinkingLevel ?? this.options.service.getDefaultMeta().thinkingLevel;
  }

  private activeQueuedQuestions(): readonly string[] {
    return this.currentDetail()?.run?.queuedQuestions ?? [];
  }

  private activeSpinner(): SpinnerState | undefined {
    const run = this.currentDetail()?.run;
    if (!run) return undefined;
    const frame = SPINNER_FRAMES[this.spinnerFrame % SPINNER_FRAMES.length] ?? "⠋";
    return { frame, label: run.phase === "thinking" ? "Thinking…" : "Answering…" };
  }

  private placeholderText(): string {
    if (this.view === "list") return "Ask a new BTW question…";
    const detail = this.currentDetail();
    if (detail?.run) return "Queue follow-up…";
    if (detail && detail.turns.length > 0) return "Continue this thread…";
    return "Ask a side question…";
  }

  private selectedThreadIndex(threads: readonly BtwThreadSummary[]): number {
    if (threads.length === 0) return 0;
    const index = threads.findIndex((thread) => thread.id === this.selectedThreadId);
    return index >= 0 ? index : 0;
  }

  private revealListIndex(index: number): void {
    const viewport = this.listScroll.viewportHeight;
    if (viewport <= 0) return;
    if (index < this.listScroll.scrollTop) {
      this.listScroll.scrollTo(index);
    } else if (index >= this.listScroll.scrollTop + viewport) {
      this.listScroll.scrollTo(index - viewport + 1);
    }
  }

  private handleComposerInput(data: string): void {
    if (this.disposed) return;
    if (this.pasteGuard.consume(data)) {
      this.composer.handleEditorInput(data);
      this.options.tui.requestRender();
      return;
    }
    if (matchesKey(data, Key.escape)) {
      this.blurInput();
      return;
    }
    if (matchesKey(data, Key.ctrl("c"))) {
      const detail = this.currentDetail();
      if (detail?.run) {
        this.options.service.cancel(detail.id);
        this.warning = "Cancelled";
        this.options.tui.requestRender();
        return;
      }
      if (this.composer.getText()) {
        this.composer.setText("");
        this.drafts.delete(this.currentDraftKey());
        this.warning = undefined;
        this.options.tui.requestRender();
        return;
      }
      this.blurInput();
      return;
    }
    if (matchesKey(data, Key.shift("tab"))) {
      const next = this.options.service.cycleThinkingLevel(this.view === "thread" ? this.activeThreadId : undefined);
      if (next) {
        this.warning = undefined;
        this.options.tui.requestRender();
      }
      return;
    }
    if (matchesKey(data, Key.tab)) {
      this.blurInput();
      return;
    }
    if (matchesKey(data, Key.pageUp) || matchesKey(data, Key.pageDown)) {
      const scroll = this.view === "thread" ? this.transcriptScroll : this.listScroll;
      const step = Math.max(1, scroll.viewportHeight - 2) * (matchesKey(data, Key.pageUp) ? -1 : 1);
      scroll.scrollBy(step);
      this.options.tui.requestRender();
      return;
    }
    // On the default list view, when the input box is empty, ↑/↓ navigate threads and Enter opens the selected thread.
    if (this.view === "list" && !this.composer.getText()) {
      const threads = this.options.service.getThreads();
      if (threads.length > 0) {
        const selected = this.selectedThreadIndex(threads);
        if (matchesKey(data, Key.up) || matchesKey(data, Key.down)) {
          const step = matchesKey(data, Key.up) ? -1 : 1;
          const next = Math.max(0, Math.min(selected + step, threads.length - 1));
          this.selectedThreadId = threads[next]?.id;
          this.revealListIndex(next);
          this.options.tui.requestRender();
          return;
        }
        if (matchesKey(data, Key.enter)) {
          const target = threads[selected];
          if (target) {
            this.openThread(target.id, true);
            return;
          }
        }
      }
    }
    this.composer.handleEditorInput(data);
    this.options.tui.requestRender();
  }

  private async handleSubmit(rawText: string): Promise<void> {
    const question = rawText.trim();
    if (!question) {
      if (this.view === "list" && rawText.length === 0) {
        const threads = this.options.service.getThreads();
        const target = threads[this.selectedThreadIndex(threads)];
        if (target) {
          this.openThread(target.id, true);
          return;
        }
      }
      this.warning = "Question cannot be empty";
      this.options.tui.requestRender();
      return;
    }
    this.composer.setText("");
    this.drafts.delete(this.currentDraftKey());
    this.warning = undefined;
    await this.askInCurrentView(question);
  }

  private async askInCurrentView(question: string): Promise<void> {
    const targetId = this.view === "thread" ? this.activeThreadId : undefined;
    const result = await this.options.service.ask(targetId, question);
    if (this.disposed) return;
    if (!result.ok) {
      this.warning = result.error;
      this.composer.setText(question);
      this.drafts.set(this.currentDraftKey(), question);
      this.options.tui.requestRender();
      return;
    }
    this.view = "thread";
    this.activeThreadId = result.threadId;
    this.selectedThreadId = result.threadId;
    this.transcriptScroll.scrollToEnd();
    this.syncSpinner();
    this.options.tui.requestRender();
  }

  private onServiceUpdate(): void {
    if (this.disposed) return;
    const threads = this.options.service.getThreads();
    if (this.activeThreadId && !this.options.service.getThread(this.activeThreadId)) {
      this.activeThreadId = undefined;
      if (this.view === "thread") this.view = "list";
      this.invalidateTranscriptCache();
    }
    if (this.selectedThreadId && !threads.some((thread) => thread.id === this.selectedThreadId)) {
      this.selectedThreadId = threads[0]?.id;
    }
    this.syncSpinner();
    if (this.options.isActivePage()) this.options.tui.requestRender();
  }

  private syncSpinner(): void {
    const anyRunning = this.options.service.getThreads().some((thread) => thread.isRunning);
    if (anyRunning && !this.disposed) {
      if (!this.spinnerTimer) {
        this.spinnerTimer = setInterval(() => {
          this.spinnerFrame = (this.spinnerFrame + 1) % SPINNER_FRAMES.length;
          if (this.options.isActivePage()) this.options.tui.requestRender();
        }, SPINNER_INTERVAL_MS);
        this.spinnerTimer.unref?.();
      }
    } else {
      this.stopSpinner();
    }
  }

  private stopSpinner(): void {
    if (this.spinnerTimer) {
      clearInterval(this.spinnerTimer);
      this.spinnerTimer = undefined;
    }
  }

  private renderTopBar(width: number): string {
    const { theme } = this.options;
    if (width <= 0) {
      this.backSpan = undefined;
      this.newSpan = undefined;
      return "";
    }
    if (this.view === "list") {
      this.backSpan = undefined;
      const count = this.options.service.getThreads().length;
      const newLabel = width >= 20 ? "+ New" : "+";
      const newWidth = visibleWidth(newLabel);
      const newStart = Math.max(0, width - newWidth);
      this.newSpan = { start: newStart, end: width };
      const titleBudget = Math.max(0, newStart - 1);
      const rawTitle = count > 0
        ? (width >= 24 ? `BTW Threads (${count})` : `BTW (${count})`)
        : (width >= 20 ? "BTW Threads" : "BTW");
      const leftText = truncateToWidth(rawTitle, titleBudget, "…");
      const gap = Math.max(1, newStart - visibleWidth(leftText));
      return truncateToWidth(
        theme.fg("accent", leftText) + " ".repeat(gap) + theme.fg("accent", newLabel),
        width,
        "",
      );
    }

    const backLabel = width >= 36 ? "← Threads" : width >= 26 ? "← Back" : "←";
    const newLabel = width >= 20 ? "+ New" : "+";
    const backWidth = visibleWidth(backLabel);
    const newWidth = visibleWidth(newLabel);
    if (backWidth + newWidth + 1 > width) {
      this.backSpan = { start: 0, end: Math.min(1, width) };
      this.newSpan = width >= 3 ? { start: width - 1, end: width } : undefined;
      return truncateToWidth(theme.fg("accent", "←") + " ".repeat(Math.max(0, width - 2)) + theme.fg("accent", "+"), width, "");
    }
    this.backSpan = { start: 0, end: backWidth };
    const newStart = width - newWidth;
    this.newSpan = { start: newStart, end: width };
    const middleBudget = Math.max(0, newStart - backWidth - 2);
    const detail = this.currentDetail();
    const rawTitle = detail ? cleanListText(detail.title) : "New thread";
    const middleText = middleBudget > 0 ? truncateToWidth(rawTitle, middleBudget, "…") : "";
    const middleWidth = visibleWidth(middleText);
    const remaining = Math.max(0, newStart - backWidth - middleWidth);
    const leftPad = Math.floor(remaining / 2);
    const rightPad = remaining - leftPad;
    return truncateToWidth(
      theme.fg("accent", backLabel) +
        " ".repeat(leftPad) +
        (middleText ? theme.fg("muted", middleText) : "") +
        " ".repeat(rightPad) +
        theme.fg("accent", newLabel),
      width,
      "",
    );
  }

  private handleTopBarMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left" || isSidebarInputBlocked(this.options.tui)) return;
    if (this.backSpan && event.x >= this.backSpan.start && event.x < this.backSpan.end) {
      this.options.ensureSidebarFocused();
      this.openList();
      return { handled: true };
    }
    if (this.newSpan && event.x >= this.newSpan.start && event.x < this.newSpan.end) {
      this.options.ensureSidebarFocused();
      this.startNewThread(true);
      return { handled: true };
    }
    return undefined;
  }

  private renderThreadList(width: number): string[] {
    const { theme } = this.options;
    const threads = this.options.service.getThreads();
    const fit = (line: string) => truncateToWidth(line, Math.max(1, width), "…");
    if (threads.length === 0) {
      return [
        theme.fg("dim", fit("No BTW threads yet")),
        theme.fg("dim", fit("Ask below to start a side thread.")),
      ];
    }
    const selected = this.selectedThreadIndex(threads);
    this.selectedThreadId = threads[selected]?.id;
    const spinner = SPINNER_FRAMES[this.spinnerFrame % SPINNER_FRAMES.length] ?? "⠋";
    return threads.map((thread, index) => {
      const isSelected = index === selected;
      const highlight = this.sidebarFocused && isSelected;
      const prefix = highlight ? "› " : "  ";
      const runningTag = thread.isRunning ? `${spinner} ` : "";
      const text = fit(`${prefix}${index + 1}. ${runningTag}${cleanListText(thread.title)}`);
      if (highlight) return theme.fg("accent", text);
      return thread.isRunning ? theme.fg("text", text) : text;
    });
  }

  private handleThreadListMouse(event: TuiMouseEvent) {
    if (event.type !== "click" || event.button !== "left" || isSidebarInputBlocked(this.options.tui)) return;
    const threads = this.options.service.getThreads();
    const target = threads[event.y];
    if (!target) return;
    this.options.ensureSidebarFocused();
    this.openThread(target.id, true);
    return { handled: true };
  }

  private invalidateTranscriptCache(): void {
    this.cachedThreadId = undefined;
    this.cachedTurns = [];
    this.cachedPendingQuestion = undefined;
    this.cachedPendingComponent = undefined;
    this.cachedStreamingComponent = undefined;
    this.cachedStreamingAnswer = "";
  }

  private buildTurnComponents(turn: BtwTranscriptTurn): readonly Component[] {
    const { theme } = this.options;
    if (turn.kind === "mainContext") {
      return [{
        render: (width) => new Text(
          theme.fg("muted", `Main context update\n\n${escapeTerminalControls(turn.snapshot.text)}`),
          1,
          0,
        ).render(width),
        invalidate() {},
      }];
    }
    const question = new UserMessageComponent(escapeTerminalControls(turn.question), getMarkdownTheme(), 1);
    if (turn.kind === "error") {
      const error = {
        render: (width) => new Text(theme.fg("error", `Error: ${escapeTerminalControls(turn.answer)}`), 1, 0).render(width),
        invalidate() {},
      };
      return [question, new Spacer(1), error];
    }
    const response: AssistantMessage = {
      ...turn.response,
      content: [{ type: "text", text: escapeTerminalControls(turn.answer) }],
      stopReason: "stop",
      errorMessage: undefined,
    };
    return [question, new AssistantMessageComponent(response, true, getMarkdownTheme(), "", 1)];
  }

  private syncTranscriptCache(detail: BtwThreadDetail): readonly Component[] {
    if (this.cachedThreadId !== detail.id) {
      this.invalidateTranscriptCache();
      this.cachedThreadId = detail.id;
    }
    const nextCached: CachedTurn[] = detail.turns.map((turn, index) => {
      const existing = this.cachedTurns[index];
      if (existing && existing.turn === turn) return existing;
      return { turn, components: this.buildTurnComponents(turn) };
    });
    this.cachedTurns = nextCached;

    const components: Component[] = [];
    nextCached.forEach((entry, index) => {
      if (index > 0) components.push(new Spacer(1));
      components.push(...entry.components);
    });

    const run = detail.run;
    if (run) {
      if (components.length > 0) components.push(new Spacer(1));
      if (this.cachedPendingQuestion !== run.pendingQuestion || !this.cachedPendingComponent) {
        this.cachedPendingQuestion = run.pendingQuestion;
        this.cachedPendingComponent = new UserMessageComponent(
          escapeTerminalControls(run.pendingQuestion),
          getMarkdownTheme(),
          1,
        );
      }
      components.push(this.cachedPendingComponent);
      if (run.streamingAnswer) {
        if (!this.cachedStreamingComponent) {
          this.cachedStreamingComponent = new AssistantMessageComponent(undefined, true, getMarkdownTheme(), "", 1);
          this.cachedStreamingAnswer = "";
        }
        if (this.cachedStreamingAnswer !== run.streamingAnswer) {
          this.cachedStreamingAnswer = run.streamingAnswer;
          const partial = {
            role: "assistant",
            content: [{ type: "text", text: escapeTerminalControls(run.streamingAnswer) }],
            stopReason: "stop",
          } as AssistantMessage;
          this.cachedStreamingComponent.updateContent(partial, true);
        }
        components.push(this.cachedStreamingComponent);
      } else {
        this.cachedStreamingComponent = undefined;
        this.cachedStreamingAnswer = "";
        const spinner = this.activeSpinner();
        if (spinner) {
          components.push(new Spacer(1), {
            render: (width) => [truncateToWidth(
              ` ${this.options.theme.fg("accent", spinner.frame)} ${this.options.theme.fg("muted", spinner.label)}`,
              Math.max(1, width),
              "",
            )],
            invalidate() {},
          });
        }
      }
    } else {
      this.cachedPendingQuestion = undefined;
      this.cachedPendingComponent = undefined;
      this.cachedStreamingComponent = undefined;
      this.cachedStreamingAnswer = "";
    }
    return components;
  }

  private renderTranscript(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const { theme } = this.options;
    const detail = this.currentDetail();
    if (!detail || (detail.turns.length === 0 && !detail.run)) {
      const fit = (line: string) => truncateToWidth(line, safeWidth, "…");
      return [
        theme.fg("dim", fit("New BTW thread")),
        theme.fg("dim", fit("Ask a quick side question below.")),
      ];
    }
    const components = this.syncTranscriptCache(detail);
    return components.flatMap((component) =>
      component.render(safeWidth).map((line) => truncateToWidth(stripShellIntegrationMarkers(line), safeWidth, "")),
    );
  }

  private renderSteeringQueue(width: number): string[] {
    const queued = this.activeQueuedQuestions();
    if (queued.length === 0 || width <= 0) return [];
    const { theme } = this.options;
    const lines = queued.slice(0, MAX_QUEUED_LINES).map((question) =>
      truncateToWidth(theme.fg("dim", `Queued: ${cleanListText(question)}`), width, "…"),
    );
    if (queued.length > MAX_QUEUED_LINES) {
      lines[lines.length - 1] = truncateToWidth(
        theme.fg("dim", `Queued (+${queued.length - MAX_QUEUED_LINES + 1}): ${cleanListText(queued[MAX_QUEUED_LINES - 1] ?? "")}`),
        width,
        "…",
      );
    }
    return lines;
  }

  private renderFooter(width: number): string {
    if (width <= 0) return "";
    const { theme } = this.options;
    if (this.warning) {
      return truncateToWidth(theme.fg("warning", this.warning), width, "…");
    }
    const detail = this.currentDetail();
    const meta = this.options.service.getDefaultMeta();
    const thinking = detail?.thinkingLevel ?? meta.thinkingLevel;
    const canCycleThinking = (detail?.supportedThinkingLevels ?? meta.supportedThinkingLevels).length > 1;
    let variants: string[];
    if (this.view === "list") {
      variants = this.inputFocused
        ? [
          "Enter ask · ↑↓ threads · Esc nav",
          "Enter ask · ↑↓ · Esc",
          "Enter · Esc",
        ]
        : [
          "↑↓ select · Enter open · Tab input",
          "↑↓ · Enter · Tab",
          "Enter · Tab",
        ];
    } else if (detail?.run) {
      variants = this.inputFocused
        ? [
          "Enter queue · Ctrl+C stop · Esc nav",
          "Enter queue · ^C stop · Esc",
          "^C stop · Esc",
        ]
        : [
          "↑↓ scroll · Backspace list · Enter input",
          "↑↓ · ⌫ list · Enter",
          "⌫ list · Enter",
        ];
    } else {
      const thinkHint = canCycleThinking ? ` · Shift+Tab ${thinking}` : "";
      variants = this.inputFocused
        ? [
          `Enter send${thinkHint} · Esc nav`,
          `Enter send · ${thinking} · Esc`,
          "Enter send · Esc",
          "Enter · Esc",
        ]
        : [
          "↑↓ scroll · Backspace list · Enter input",
          "↑↓ · ⌫ list · Enter",
          "⌫ list · Enter",
        ];
    }
    return theme.fg("dim", truncateToWidth(fittingHint(width, variants), width, ""));
  }
}
