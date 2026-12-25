# @suemi994/pi-sidebar — fork notes (workbench)

`sidebar/` is copied from `npm:@suemi994/pi-sidebar@0.3.0` and modified for
the pi-kurisu-tui pack. Changes relative to upstream 0.3.0:

- **Sessions** is now the first/default tab and uses a WorkBuddy-style
  workbench (`vendor/ui/extensions/session/workbench.ts`): an `ACTIVE`
  section (current session + any live Pi session from the active-session
  leases) and a `PROJECTS` section that expands inline to each workspace's
  sessions instead of the old "pick a workspace first, then look at sessions"
  two-level panel.
- The old `SessionPanel` / `WorkspacePanel` files are kept for reference but
  are no longer mounted.
- Tabs order: `Sessions`, `Overview`, `Status`, `BTW` (`src/tabs.ts`).

Re-applying upstream updates means redoing these edits (or re-copying and
replaying them).

## Usage recap

- The sidebar appears in fullscreen mode when the terminal is at least
  120 columns wide. `/sidebar` hides or restores it.
- **Sessions** — current session + projects; click a project to expand its
  sessions; click a session to resume it; ☆ pin, ✎ rename, × delete.
- **Overview** — context and tool views.
- **Status** — todos, subagent activity, and plugin statuses.
- **BTW** — resumable side threads (`/btw`).

Vendored code and its licenses are described in `../NOTICE` and
`../licenses/`.
