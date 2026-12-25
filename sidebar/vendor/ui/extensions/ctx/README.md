# Context panel

The panel shows the model and thinking level, Pi usage and context-window size, and a progress bar. Context-mode events and compactions appear below the bar. The composition breakdown is always visible and separated from the activity metrics by a horizontal rule. Use the mouse wheel to scroll content that exceeds the available height. The panel follows the sidebar layout, uses up to 35% of the terminal height with a 10-line minimum, and leaves keyboard focus with the editor.

## Estimation

- Text estimates use UTF-16 length divided by four and rounded up per message. Known messages pass through the public SDK's `convertToLlm` before text extraction, including summary wrappers and the no-output, exit, cancellation, and truncation notices for shell commands. Classification follows the original message roles. Unknown roles use their outer content text. Commands marked `excludeFromContext` are excluded.
- The six categories are System, Tools, Messages, Tool Results, Summary, and Other. Their percentages use the total estimates across those categories. Pi usage is displayed separately.
- System uses the text from `ctx.getSystemPrompt()` and shows `unknown` when it cannot read it. The fallback Tools estimate selects active tools from `pi.getActiveTools()` and `pi.getAllTools()`. It serializes each tool's name, description, and parameters and rounds the estimate up per tool. Source metadata, execution functions, prompt guidelines already counted in System, and inactive tools are excluded. Zero active tools yields zero. Missing APIs, definitions, or serializable schemas yield `unknown`. Snapshot events refresh these definitions, including changes to active tools.
- After `before_provider_request`, Tools prefers the serialized provider tool fields when observed, including top-level `tools`, Gemini's `config.tools`, or Bedrock's `toolConfig.tools`. Known payloads without tools yield zero. Images counts image blocks in request messages or input, including image MIME types in Gemini `inlineData` and Bedrock `image` blocks. It falls back to context messages when the provider payload is unfamiliar. Known payloads without images yield zero. When the panel cannot observe either source, it shows `not observed`.
- The `context` event supplies a pre-request snapshot. `session_start`, `session_tree`, `session_compact`, `turn_end`, and `agent_settled` rebuild the active branch with `buildSessionProjection()`, including compaction and context edits. Rendering uses the cached snapshot.
- Messages includes user and assistant text, thinking, and tool call names and arguments. Tool Results counts only current snapshot content, once per result, including any included truncation notice. Summary includes compaction and branch summaries. Other includes sendable custom messages and included user shell commands.
- Estimates use a `~` prefix and compact K/M notation. Percentages have one decimal place. The labels and numbers wrap onto separate lines on narrow panels. A width of 18 accommodates `~100K 100.0%`.

## Change during a run

Each run, including one triggered by a custom message, spans `before_agent_start` through `agent_settled`. The baseline is the final category total from the previous run. `turn_end` updates the snapshot during the run, and `agent_settled` finalizes the change. Compaction can produce a negative change. Session start, tree navigation, and compaction reset the baseline.

The accent at the right of the progress bar represents the positive change as a share of the context window. Its width rounds to the nearest column, with a minimum of one and a maximum equal to the filled portion of the bar. Positive changes use the accent color and negative changes use the warning color. The panel omits this indicator when the change is zero or when the baseline or window size is unavailable.

## Activity metrics

- The line below the context bar shows TTFT and its fast, normal, or slow label. It shows `pending` while waiting for the first sample. During generation, estimated output speed in `token/s` appears to the right of TTFT and uses a rolling three-second window. After generation it shows the response-wide speed, using the provider's output token count when available. Narrow panels may wrap the speed onto the next line.
- The next line shows turn count, elapsed time, average TTFT, and average TPS. The panel refreshes the elapsed time once per second while active. It shows `Ready` while idle and `done` or `aborted` with elapsed time after a run. Unfinished tools are counted as cancelled after an abort. Narrow layouts fall back to shorter status and average readings.
- `ctx/activity.ts` tracks TTFT, TPS, turns, and tools. `ctx/panel.ts` renders those snapshots as part of the context panel.

## Limits

These are local estimates. Later extensions may alter the context or payload after the panel observes it, and provider transformations, serialization overhead, image costs, and billable token counts remain outside the estimate. The active branch shown after a turn can differ from the next pre-request snapshot. Category estimates update at turn or run boundaries instead of during token streaming.
