#!/bin/sh
# ABOUTME: SubagentStart hook: gives every subagent the subagent-rules skill's text and the folder its references are in.
# ABOUTME: Prints JSON, because Claude Code ignores plain output from this event. Needs only awk.
dir="$CLAUDE_PLUGIN_ROOT/skills/subagent-rules"
[ -r "$dir/SKILL.md" ] || exit 0
awk -v dir="$dir" '
  function json(s) { gsub(/\\/, "\\\\", s); gsub(/"/, "\\\"", s); gsub(/\t/, "\\t", s); return s }
  BEGIN { printf "{\"hookSpecificOutput\":{\"hookEventName\":\"SubagentStart\",\"additionalContext\":\"Base directory of these rules: %s\\n", json(dir) }
  n > 1 { printf "%s\\n", json($0) }
  /^---$/ && n < 2 { n++ }
  END { printf "\"}}\n" }
' "$dir/SKILL.md"
