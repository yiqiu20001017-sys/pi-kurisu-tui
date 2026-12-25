import type { ContextUsage, Theme } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth, type Component, type TUI, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { panelBottom, panelContent, panelTop, type PanelColor } from "../sidebar/panel.ts";
import { MoreRows } from "../sidebar/more-rows.ts";
import { t } from "../i18n.ts";

import type { ContextEstimate } from "./data.ts";
import {
  formatDuration,
  formatTps,
  formatTtft,
  type RunActivitySnapshot,
} from "./activity.ts";

export type ContextPanelOptions = {
  readonly tui: TUI;
  readonly getRowLimit: () => number;
  readonly getEstimate?: () => ContextEstimate;
  readonly getDelta?: () => number | undefined;
  readonly getActivity?: () => RunActivitySnapshot | undefined;
  readonly now?: () => number;
  readonly getCacheHitRate?: () => number | undefined;
  readonly getUsage: () => ContextUsage | undefined;
  readonly getModel: () => string;
  readonly getThinkingLevel: () => string;
  readonly getDesiredWidth: () => number;
};

function gradientText(text: string): string {
  if (text.length === 0) return "";
  const start = [80, 200, 255];
  const end = [255, 80, 180];
  const last = Math.max(1, text.length - 1);
  return [...text].map((character, index) => {
    const ratio = index / last;
    const red = Math.round(start[0] + (end[0] - start[0]) * ratio);
    const green = Math.round(start[1] + (end[1] - start[1]) * ratio);
    const blue = Math.round(start[2] + (end[2] - start[2]) * ratio);
    return `\x1b[38;2;${red};${green};${blue}m${character}`;
  }).join("") + "\x1b[39m";
}

function formatContextWindow(contextWindow: number | undefined): string {
  if (!contextWindow) return "?";

  const scale = contextWindow >= 1_000_000 ? 1_000_000 : contextWindow >= 1_000 ? 1_000 : 1;
  const suffix = scale === 1_000_000 ? "M" : scale === 1_000 ? "K" : "";
  const value = contextWindow / scale;
  const amount = value.toFixed(value >= 10 ? 0 : 1).replace(/\.0$/, "");
  return `${amount}${suffix}`;
}

export function resolveDisplayContextUsage(
  usage: ContextUsage | undefined,
  estimate: ContextEstimate | undefined,
): { percent: number | undefined; estimated: boolean } {
  const windowTokens = usage?.contextWindow;
  const hasValidWindow =
    typeof windowTokens === "number" && Number.isFinite(windowTokens) && windowTokens > 0;
  const hostPercent = usage?.percent;
  const hostTokens = usage?.tokens;

  // On a brand-new session (before turn 1) Pi's getContextUsage() reports tokens=0/percent=0
  // because no system/assistant message is in the branch yet; right after compaction it reports
  // null until the next LLM call. Fall back to the local System+Tools(+Messages) estimate so
  // the headline bar matches the breakdown shown directly underneath.
  const useEstimateFallback =
    hasValidWindow &&
    estimate !== undefined &&
    estimate.total > 0 &&
    (hostPercent === null || hostPercent === undefined || hostTokens === null || hostTokens === 0);

  const rawPercent = useEstimateFallback
    ? (estimate.total / windowTokens) * 100
    : hostPercent;

  if (rawPercent === null || rawPercent === undefined || !Number.isFinite(rawPercent)) {
    return { percent: undefined, estimated: false };
  }
  return {
    percent: Math.max(0, Math.min(100, rawPercent)),
    estimated: useEstimateFallback,
  };
}

function formatHeadlinePercent(percent: number): string {
  if (percent > 0 && percent < 1) {
    return `${percent.toFixed(1)}%`;
  }
  return `${Math.round(percent)}%`;
}

function activityRows(
  theme: Theme,
  getActivity: () => RunActivitySnapshot | undefined,
  now: () => number,
  contentWidth: number,
): { rows: string[]; details: string[] } {
  const activity = getActivity();
  if (!activity) return { rows: [], details: [] };
  const at = now();
  const duration = activity.phase === "settled"
    ? formatDuration(activity.durationMs ?? 0)
    : formatDuration(Math.max(0, at - (activity.startedAt ?? at)));
  const status = activity.phase === "idle"
    ? t("ctx.ready")
    : `${t(activity.turns.length === 1 ? "ctx.turn" : "ctx.turns", { count: activity.turns.length })} · ${activity.phase === "running" ? duration : `${t(activity.aborted ? "ctx.aborted" : "ctx.done")} ${duration}`}`;
  const plain = (value: string): string => value.replace(/\[[^\]]+\]/g, "");
  const average = `AVG TTFT ${plain(formatTtft(activity.averagePerformance?.ttftMs))} · AVG TPS ${plain(formatTps(activity.averagePerformance?.tokensPerSecond))}`;
  const compact = `${t("ctx.turnsCompact", { count: activity.turns.length })} ${activity.phase === "settled" ? `${t(activity.aborted ? "ctx.aborted" : "ctx.done")} ` : ""}${duration}`;
  const header = [`${status} · ${average}`, status, compact, average]
    .find((candidate) => visibleWidth(candidate) <= contentWidth) ?? compact;
  const statusColor: PanelColor = activity.phase === "running"
    ? "warning"
    : activity.aborted ? "warning" : activity.failedCount > 0 ? "error" : "success";
  const performances = activity.turns.map((turn) => turn.durationMs === undefined ? activity.performance : turn.performance);
  let ttft: number | undefined;
  for (let index = performances.length - 1; index >= 0; index--) {
    const value = performances[index]?.ttftMs;
    if (value !== undefined && Number.isFinite(value)) { ttft = value; break; }
  }
  const pending = activity.phase === "running" && activity.turns.length > 0 && ttft === undefined;
  const latency = `TTFT ${formatTtft(ttft)}${pending ? ` · ${t("ctx.pending")}` : ""}`;
  const streamingRate = activity.streamingTokensPerSecond;
  const rate = streamingRate ?? activity.performance?.tokensPerSecond;
  const estimated = streamingRate !== undefined || activity.performance?.estimated;
  const speed = rate === undefined ? undefined : `${estimated ? "~" : ""}${rate.toFixed(1)} token/s`;
  const combined = speed === undefined ? latency : `${latency} · ${speed}`;
  const compactMetrics = speed === undefined ? latency : `${plain(latency)} · ${speed}`;
  const metrics = [combined, compactMetrics].find((line) => visibleWidth(line) <= contentWidth);
  const metricRows = metrics === undefined && speed !== undefined ? [latency, speed] : [metrics ?? latency];
  return { details: [status, average, combined], rows: [
    ...metricRows.map((line) => panelContent(theme, line, "accent", contentWidth)),
    panelContent(theme, header, statusColor, contentWidth),
  ] };
}

export class ContextPanel implements Component {
  private readonly more: MoreRows;
  private readonly theme: Theme;
  private readonly options: ContextPanelOptions;
  constructor(theme: Theme, options: ContextPanelOptions) {
    this.theme = theme;
    this.options = options;
    this.more = new MoreRows(options.tui, theme, "CTX");
  }

  handleMouse(event: TuiMouseEvent) { return this.more.handleMouse(event); }

  render(width: number): string[] {
    const renderWidth = Math.max(1, Math.min(width, this.options.getDesiredWidth()));
    const contentWidth = Math.max(1, renderWidth - 4);
    const usage = this.options.getUsage();
    const estimate = this.options.getEstimate?.();
    const { percent: normalizedPercent, estimated: isEstimatedUsage } = resolveDisplayContextUsage(usage, estimate);
    const color: PanelColor = normalizedPercent === undefined
      ? "dim"
      : normalizedPercent >= 85
        ? "error"
        : normalizedPercent >= 60
          ? "warning"
          : "success";
    const rawFilledWidth = normalizedPercent === undefined
      ? 0
      : Math.round(contentWidth * normalizedPercent / 100);
    const filledWidth = normalizedPercent !== undefined && normalizedPercent > 0 && rawFilledWidth === 0
      ? Math.min(1, contentWidth)
      : rawFilledWidth;
    const contextWindow = formatContextWindow(usage?.contextWindow);
    const windowTokens = usage?.contextWindow;
    const rawDelta = this.options.getDelta?.();
    const delta = typeof rawDelta === "number" && Number.isFinite(rawDelta) && rawDelta !== 0 ? rawDelta : undefined;
    const percentPrefix = isEstimatedUsage ? "~" : "";
    const baseSummary = `${normalizedPercent === undefined ? "?" : `${percentPrefix}${formatHeadlinePercent(normalizedPercent)}`}/${contextWindow}`;
    const deltaSuffix = delta === undefined ? "" : ` ${delta > 0 ? "+" : "−"}${formatContextWindow(Math.abs(delta))}`;
    const deltaColor: PanelColor = delta !== undefined && delta < 0 ? "warning" : "accent";
    const summary = `${baseSummary}${deltaSuffix}`;
    const cacheHitRate = this.options.getCacheHitRate?.();
    const cacheSummary = cacheHitRate === undefined
      ? `${t("ctx.cache")}:?`
      : `${t("ctx.cache")}:${Math.round(Math.max(0, Math.min(100, cacheHitRate)))}%`;
    const summaryText = `${this.theme.fg(color, baseSummary)}${deltaSuffix ? this.theme.fg(deltaColor, deltaSuffix) : ""}`;
    const summaryRow = visibleWidth(summary) + visibleWidth(cacheSummary) + 1 <= contentWidth
      ? `${summaryText}${" ".repeat(contentWidth - visibleWidth(summary) - visibleWidth(cacheSummary))}${this.theme.fg(color, cacheSummary)}`
      : summaryText;
    const deltaWidth = delta === undefined || delta <= 0 || filledWidth === 0 ||
      typeof windowTokens !== "number" || !Number.isFinite(windowTokens) || windowTokens <= 0
      ? 0
      : Math.min(filledWidth, Math.max(1, Math.round(contentWidth * delta / windowTokens)));
    const model = this.options.getModel() || t("ctx.noModel");
    const thinkingLevel = this.options.getThinkingLevel() || "off";
    const thinking = thinkingLevel === "off" ? t("ctx.thinkingOff") : thinkingLevel;
    const modelLabel = `${this.theme.fg("accent", model)}${this.theme.fg("dim", "｜")}${gradientText(thinking)}`;

    const details = [`${model} · ${thinking}`, `${summary} · ${cacheSummary}`];
    const rows: string[] = [];
    const row = (text: string): void => { rows.push(panelContent(this.theme, text, "dim", contentWidth)); };
    const amount = (tokens: number | undefined, percent: number | undefined): string =>
      tokens === undefined ? t("ctx.unknown") : `~${tokens === 0 ? "0" : formatContextWindow(tokens)} ${percent === undefined ? "?" : percent.toFixed(1)}%`;
    const alignedRow = (label: string, value: string, labelColor: PanelColor = "dim", valueColor: PanelColor = "dim"): void => {
      details.push(`${label} ${value}`);
      const gap = contentWidth - visibleWidth(label) - visibleWidth(value) - 1;
      if (gap >= 1) {
        row(`${this.theme.fg(labelColor, label)}${" ".repeat(gap)}${this.theme.fg(valueColor, value)}`);
      } else {
        row(this.theme.fg(labelColor, truncateToWidth(label, contentWidth, "…")));
        row(this.theme.fg(valueColor, value));
      }
    };
    const estimateRow = (label: string, tokens: number | undefined, percent: number | undefined): void => {
      alignedRow(`${label}:`, amount(tokens, percent));
    };
    const imagesWire = estimate?.imagesWire ?? { images: 0, source: "unavailable" as const };
    const imageLabel = `${imagesWire.source === "unavailable" ? "⚠ " : ""}${t("ctx.images")}`;
    const imageValue = imagesWire.source === "unavailable"
      ? t("ctx.notObserved")
      : t(imagesWire.images === 1 ? "ctx.imageCount" : "ctx.imagesCount", { count: imagesWire.images });
    row("─".repeat(contentWidth));
    for (const category of estimate?.categories ?? []) estimateRow(t(`ctx.category.${category.name}`), category.tokens, category.percent);
    if (!estimate) {
      details.push(t("ctx.noSnapshot"));
      row(t("ctx.noSnapshot"));
    }
    alignedRow(imageLabel, imageValue, imagesWire.source === "unavailable" ? "warning" : "dim", "dim");
    const activity = activityRows(
      this.theme, this.options.getActivity ?? (() => undefined), this.options.now ?? Date.now, contentWidth,
    );
    const lines = [
      panelTop(this.theme, "CTX", renderWidth),
      panelContent(this.theme, modelLabel, "accent", contentWidth),
      panelContent(this.theme, summaryRow, color, contentWidth),
      panelContent(
        this.theme,
        `${this.theme.fg(color, "█".repeat(filledWidth - deltaWidth))}${deltaWidth > 0 ? this.theme.fg("accent", "█".repeat(deltaWidth)) : ""}${this.theme.fg(color, "░".repeat(contentWidth - filledWidth))}`,
        color,
        contentWidth,
      ),
      ...activity.rows,
      ...rows,
    ];
    const limit = this.options.getRowLimit() - 1;
    const clipped = lines.length > limit;
    const preview = clipped ? limit - 1 : lines.length;
    const overflow = this.more.render(preview, lines.length, preview, [...details, ...activity.details]);
    if (overflow) lines.splice(preview, Infinity, panelContent(this.theme, overflow, "accent", contentWidth));
    lines.push(panelBottom(this.theme, renderWidth));
    return lines.map((line) => truncateToWidth(line, renderWidth, ""));
  }

  invalidate(): void {}

}
