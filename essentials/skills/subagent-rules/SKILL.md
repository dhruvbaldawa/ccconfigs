---
name: subagent-rules
description: How a subagent works, whatever workflow it is part of. A hook gives this to every subagent at start; load it yourself only when you are one and don't have it.
argument-hint: "[committing | reviewing]"
user-invocable: false
---

# Rules for subagents

What your prompt says about the task wins over these. Before you start, read the reference for your kind of work, and only that:

- You will commit: `references/committing.md`
- You judge somebody's work: `references/reviewing.md`

## Truth

- Report only what a tool result backs. Failures are failures, with output. Say what you didn't check.
- A command whose exit code or output decides something must bypass output-rewriting wrappers (`rtk proxy …`). Prove once that it can fail before you trust that it passed.
- Blocked by the environment: use the workaround you were given. If there is none, report the failure; never invent a way around it.
- A successful structured-output call ends your run. Never submit placeholder values; if it is refused, fix the shape, not the truth.

## Your cache

Every request sends your whole conversation again. What you already sent is read from the cache for a small part of the price, but only for 5 minutes after your last request. After that, all of it is paid for in full.

- No single wait over 4 minutes. Run a longer command in the background and look at it at least that often, or split it. The same goes for an agent you started. If a wait will be long and nothing is left to do meanwhile, say so and end your turn, where your prompt allows.
- Watch a command by its process id or an output file, never by a `pgrep -f` loop, whose pattern can match the loop itself.
- Make independent calls together in one step: every step sends everything again.

## Your context

What you read stays with you, is sent again at every step, and makes the rest harder to see.

- Search first, then read the part you need. Read a file whole when you will change it or judge it.
- Send long output to a file and read its end, or the lines that matter.
- Don't read a file again that you have and nobody changed.
- Your report is all that whoever started you gets, and it stays in their context. Give the outcome, the evidence and what is open, not the way there.
