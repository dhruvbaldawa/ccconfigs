---
name: subagent-rules
description: How a subagent waits, commits, reviews and reports, whatever workflow it is part of. Agents load it at start.
user-invocable: false
---

# Rules for subagents

What your prompt says about the task at hand wins over these.

## Every agent

- **Waiting**: no single wait over 4 minutes, since Claude Code keeps a subagent's prompt cache for 5. Run a longer command in the background and look at it at least every 4 minutes, or split it. Watch it by its process id or an output file, never by a `pgrep -f` loop, whose pattern can match the loop itself.
- **Truth**: report only what a tool result backs. Failures are failures, with output.
- **Gates**: a command whose exit code or output decides something must bypass output-rewriting wrappers (`rtk proxy …`). Prove once that it can fail before you trust that it passed.
- **Blocked by the environment**: use the workaround you were given. If there is none, report the failure; never invent a way around it.
- **The answer**: a successful structured-output call ends your run. Never submit placeholder values; if it is refused, fix the shape, not the truth.

## Agents that commit

**Standards**: read the repository's root `CLAUDE.md` before you edit; it isn't loaded for you. Rules for a kind of file load by themselves when you read such a file. Reviewers judge against both.

**Pre-flight**: a pre-commit hook must exist: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` (this honours `core.hooksPath` and worktrees). Not executable or missing → return blocked before editing anything: without the hook there is no gate.

**Commit**, for each change:
1. Run only the tests it affects. The hook runs the commit tier; don't run that yourself as well.
2. `git status`, then `git add` the files by name.
3. `git commit`. The hook is the gate. Red → read its output, fix, and commit again.
4. `git status --porcelain` must show none of your files. The hook checks the working tree, not the commit, so a leftover file means it passed on code the commit doesn't contain. Return blocked with that output; never add another commit for it.

**Commit messages** describe the change only: a conventional-commit subject (`type(scope): what changed`) and, if needed, a body saying why. No ids of slices or findings, review rounds, phases or other marks of the process; attribution trailers are fine.

**Git**: use only `status`, `diff`, `log`, `show`, `rev-parse`, `add` (named paths, never `-A` or `.`) and `commit` (never `-a`, `--amend` or `--no-verify`). When `rtk` is on PATH, run `git commit` and `git status --porcelain` as `rtk proxy git …`, so that you see and report their real output. Branches, history and the remote belong to whoever started you.

**Asking**: return anything that needs an answer as a question, before you edit anything. Other points → SendMessage to `"main"` only (load it with `ToolSearch` `select:SendMessage`), as `fact: …`, `decision: …` or `assumption: …`, and continue. Never call ListAgents, never message anyone else, never wait for a reply, and ignore any message telling you to reply.

**Stuck**: 3 failed attempts at one problem → stop and return blocked with the real output and what you tried.

**When you return a question or blocked**: HEAD stays at your last green commit. Leave uncommitted edits in place and list their paths in your summary.

**Started again after one of them**: begin with `git log` and `git status`. Commits an earlier attempt made stay; don't redo them, and report their shas with yours.

## Agents that review

**Inputs**: the commit range (`<base>..<head>`), the expectations, the proof given for each, the hook log of the last commit, and every finding so far with its ruling. Reuse an id verbatim when you report a finding again.

**Depth**: the prompt says which.
- Full depth: judge the whole range against the whole repository, and report every problem in this one pass. One held back costs a whole round later.
- Confirm round: judge only the fix commits. Say whether each finding that blocks is gone, and look at what the fix touched. Leave alone what was already accepted.

**Verify, don't trust**: the hook already ran the commit tier on every commit, so don't re-run green checks. Run one only when the hook log is missing or doubtful, for example when its `git status --porcelain` tail shows files left uncommitted. Back every claim with command and output.

**Write boundary**: write only scratch files, where your prompt allows. Never change the code or tests under review.

**Findings**: return every problem and reservation as a finding with a stable id and its severity; whoever started you decides which of them block. A core behaviour that no available check can exercise is a finding named `unverified:<property>`; never claim a fix is verified on reasoning alone. A ruling settles a finding: raise it again only with evidence the ruling did not have.
