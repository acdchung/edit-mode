#!/bin/bash
# Stop hook: if there are uncommitted changes and docs/process-log.md hasn't been edited since
# the last commit, ask Claude to add an entry before finishing.
# The log is private (ignored by git), so this compares its modified time with the last commit.
# If anything is missing or odd (no jq, no git, no log), it exits quietly.

input=$(cat)
command -v jq >/dev/null 2>&1 || exit 0

# Already continuing because of a Stop hook: never ask twice in a row (no loops).
[ "$(printf '%s' "$input" | jq -r '.stop_hook_active == false' 2>/dev/null)" = "true" ] || exit 0

# Only for sessions started at the top of this repo (not Edit Mode's own Push runs in the example apps).
start="${CLAUDE_PROJECT_DIR:-.}"
root=$(git -C "$start" rev-parse --show-toplevel 2>/dev/null) || exit 0
[ "$root" = "$(cd "$start" && pwd -P)" ] || exit 0
cd "$root" || exit 0

# No log: someone else's clone of the repo. Nothing to ask.
log=docs/process-log.md
[ -f "$log" ] || exit 0

# The log was edited after the last commit: nothing to ask. (macOS's stat, then Linux's.)
committed=$(git log -1 --format=%ct 2>/dev/null) || exit 0
edited=$(/usr/bin/stat -f %m "$log" 2>/dev/null) || edited=$(stat -c %Y "$log" 2>/dev/null) || exit 0
[ "$edited" -gt "$committed" ] && exit 0

# Uncommitted changes outside docs/ and portfolio-assets/ (new files count; ignored files don't).
changed=$(git status --porcelain --untracked-files=all -- . ':(exclude,top)docs' ':(exclude,top)portfolio-assets')
[ -n "$changed" ] || exit 0

jq -n --arg reason "Code changed but docs/process-log.md wasn't updated. Add an entry (what, why, alternatives) before finishing." \
  '{decision: "block", reason: $reason}'
