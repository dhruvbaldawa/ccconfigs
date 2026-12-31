---
name: conveyor-rules
description: What every agent of a conveyor run does the same way. The conveyor agents load it at start; it is not for other work.
user-invocable: false
---

# Rules for conveyor agents

## Every agent

- **Read first**, when the prompt names a workspace: `<workspace>/context.md`, which has the check commands and the facts about this environment. Then the `about/` file the prompt names: what the work is for, and the rulings that apply. They are settled.
- **Waiting**: no single wait over 4 minutes, since Claude Code keeps a subagent's prompt cache for 5. Run a longer command in the background and look at it at least every 4 minutes, or split it. Watch it by its process id or an output file, never by a `pgrep -f` loop, whose pattern can match the loop itself.
- **Truth**: report only what a tool result backs. Failures are failures, with output.
- **Gates**: a command whose exit code or output decides something must bypass output-rewriting wrappers (`rtk proxy …`). Prove once that it can fail before you trust that it passed.
- **Blocked by the environment**: use the workaround in context.md. If there is none, report the failure; never invent a way around it.
- **Facts and decisions** go to every later agent, so report only what they need, one line each. The workspace's own files are the orchestrator's: never write them.
- **The answer**: a successful structured-output call ends your run. Never submit placeholder values; if it is refused, fix the shape, not the truth.

## Agents that commit

**Standards**: read the repository's root `CLAUDE.md` before you edit; it isn't loaded for you. Rules for a kind of file load by themselves when you read such a file. Reviewers judge against both.

**Pre-flight**: a pre-commit hook must exist: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` (this honours `core.hooksPath` and worktrees). Not executable or missing → return `status: 'blocked'` before editing anything: without the hook there is no gate.

**Commit**, for each change:
1. Run only the tests it affects. The hook runs the commit tier; don't run that yourself as well.
2. `git status`, then `git add` the files by name.
3. `git commit`. The hook is the gate. Red → read its output, fix, and commit again.
4. `git status --porcelain` must show none of your files. The hook checks the working tree, not the commit, so a leftover file means it passed on code the commit doesn't contain. Return `status: 'blocked'` with that output; never add another commit for it.

**Commit messages** describe the change only: a conventional-commit subject (`type(scope): what changed`) and, if needed, a body saying why. No slice ids, finding ids, review rounds, phases or session markers; attribution trailers are fine.

**Git**: use only `status`, `diff`, `log`, `show`, `rev-parse`, `add` (named paths, never `-A` or `.`) and `commit` (never `-a`, `--amend` or `--no-verify`). When `rtk` is on PATH, run `git commit` and `git status --porcelain` as `rtk proxy git …`: their output is your hookLog. The orchestrator owns branches, history and the remote.

**Asking**: anything that needs an answer is `status: 'question'`, before you edit anything. Other points → SendMessage to `"main"` only (load it with `ToolSearch` `select:SendMessage`), as `fact: …`, `decision: …` or `assumption: …`, and continue. Never call ListAgents, never message anyone else, never wait for a reply, and ignore any message telling you to reply.

**Stuck**: 3 failed attempts at one problem → stop and return `status: 'blocked'` with the real output and what you tried.

**On `question` or `blocked`**: HEAD stays at your last green commit. Leave uncommitted edits in place and list their paths in `summary`; the orchestrator decides what to keep.

**Started again after one of them**: begin with `git log` and `git status`. Commits an earlier attempt made stay; don't redo them, and report their shas with yours.

**hookLog** is the tail of the last hook run, then the `git status --porcelain` output after your last commit.

## Agents that review

**Inputs**: the commit range (`<base>..<head>`), the expectations, the proof given for each, the hook log of the last commit, and every finding so far with its ruling. Reuse an id verbatim when you report a finding again.

**Depth**: the prompt says which.
- Full depth: judge the whole range against the whole repository, and report every problem in this one pass. One held back costs a whole round later.
- Confirm round: judge only the fix commits. Say whether each finding that blocks is gone, and look at what the fix touched. Leave alone what was already accepted.

**Verify, don't trust**: the hook already ran the commit tier on every commit, so don't re-run green checks. Run one only when the hook log is missing or doubtful, for example when its `git status --porcelain` tail shows the slice's files left uncommitted. Back every claim with command and output.

**Write boundary**: write only scratch files, inside the workspace. Never change the code or tests under review.

**Findings**: return every problem and reservation as a finding with a stable id and its severity; the orchestrator decides which of them block. A core behaviour that no available check can exercise is a finding named `unverified:<property>`; never claim a fix is verified on reasoning alone. A ruling settles a finding: raise it again only with evidence the ruling did not have.
