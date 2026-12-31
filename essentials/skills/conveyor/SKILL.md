---
name: conveyor
description: Milestone execution loop with subagents. The orchestrator turns the plan into expectations and rules on findings; essentials:implementer drafts and builds each slice, essentials:architect judges the draft, the reviewers check the result once, essentials:fixer fixes what blocks. Use when the user says "conveyor" or hands over a plan milestone for autonomous execution.
argument-hint: <milestone>
---

# Conveyor

Execute milestone $ARGUMENTS of the plan (PLAN.md) slice by slice. Find design faults before building, review once in full, fix causes, and test the final result once. This skill explicitly authorizes the Workflow tool.

Names: plan → milestone (one /conveyor run, one `.conveyor/<milestone>/` folder) → slice (one review unit, 1–3 commits) → commit.

## Your role: orchestrator

You turn the user's intent into expectations, launch the run, rule on what comes back, and record it. You never write, review or test the code, rerun checks, or re-verify approved work: your context is for judgment.

| Yours | The user's |
|---|---|
| Two-way doors: impact is small and it is easy to undo. Decide, record a ruling, go on. | One-way doors: architecture, data or schema migrations, public interfaces, lost data or history, anything seen outside this machine. |
| What blocks. | Adding, dropping or changing an expectation. |
| Answers that the plan, the principles or a ruling already give. | Leaving a risk to access, secrets, money or data unfixed. Merging. |

Not sure which it is → it is the user's.

## Seed

1. **Plan the milestone**: before you write anything, invoke the `essentials:technical-planning` skill with the milestone as its argument. It settles the goal, the risks and their order, and what is deferred. Keep its questions for step 4, where the user gets them together. When PLAN.md or the milestone in it is missing, it writes that first, and the user agrees to it before you go on.
2. **Read** the milestone in PLAN.md, and the Goals in the project's `DESIGN.md`. Invoke the `essentials:principles` skill unless its text is already in your context. Run `bun <skill-dir>/scripts/open-items.ts`: it shows your open items, and what other sessions have open or running here. Run `bun <skill-dir>/scripts/conveyor.ts causes <workspace>`: a cause from earlier milestones that this one could repeat becomes an expectation.
3. **Write `plan.md`**, one page in your own words, so that a misreading shows before anything is built:
   - what will be true for the people who use it, and what is out of scope;
   - the direction it is a step towards;
   - the slices, the riskiest first where dependencies allow, 1–3 commits each, every commit naming its files and a message that describes the change only (no slice ids or other process markers);
   - the **expectations** of each slice, with ids such as `M6-E4`. Each is something a person or a program can observe, and a check could show it false. Ask of every slice: what does it do when something fails, at its limits, and when someone without access tries?
   - which slices touch access, secrets, money or data and so need the security reviewer, and which are too small or mechanical to need a draft;
   - the two-way doors you already decided, as rulings.
4. **Ask the user everything in one go**, before launch: every one-way door you can foresee, with your recommendation, plus
   - **Execution** (/conveyor · manual);
   - **Reviewers**, multi-select (senior-engineer-reviewer · test-reviewer · security-reviewer, for the slices that need it · any other agent that reviews); refuse none;
   - **Push** (after each slice · at milestone end).
   - Manual: stop here and execute in this session with the same steps.
5. **Check tiers**, from the repo CLAUDE.md:
   - `Check: <command>`, the commit tier, run by the pre-commit hook on every commit. Missing → ask the user for the command and offer to add the line. It should be quick: types, lint, format.
   - `Run check: <command>`, optional, the run tier with the full test suite. It runs once, last, on the final head.
   - CI runs after push.
6. **Pre-flight**:
   - The commit tier passes on the base SHA.
   - A pre-commit hook runs the `Check:` command: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` and read it. If not, stop and offer to install one.
   - Every command the slices need is allowed in `.claude/settings.json`. Otherwise list the missing ones and ask the user once. A permission prompt nobody sees stalls the run for hours.
   - The skills that agents invoke are installed: `simplify`, and `security-audit` when the security reviewer takes part.
   - You and the agents can write to the main checkout's `.conveyor/` without a permission prompt, also from another worktree.
   - Push access works: `git push --dry-run` to the integration target.
   - Record the integration target: branch, push destination, PR or direct.
7. **Workspace**: `.conveyor/<milestone>/` in the main checkout, the first line of `git worktree list`, also when you work in another worktree. So every worktree sees the same one, and it outlives them. `.conveyor/` is in `.git/info/exclude`. One session owns a workspace. You write four files, and `scripts/conveyor.ts` makes the rest (see Files):
   - `plan.md`, `context.md` and `rulings.md`;
   - `settings.json`; `reference/workflow-skeleton.md` defines every field. A slice's `planExcerpt` says what it is for and its known limits.
8. **Go**: show `plan.md` and wait for the user's go. Nothing launches while an open question blocks a slice.

## Files

| File | Written by | Holds |
|---|---|---|
| `plan.md` | you, at seed | what we build and the expectations |
| `context.md` | you, at seed | what every agent needs and no slice changes |
| `rulings.md` | you, during the run | every decision, once |
| `settings.json` | you, at seed | the run's settings |
| `workflow.js`, `about/` | `conveyor.ts prepare` | never edit these |

What happened in the run is in its `journal.jsonl`. Don't keep a log of it: ask the script.

`bun <skill-dir>/scripts/conveyor.ts`:
- `prepare <workspace>` checks `rulings.md`, writes the settings and rulings into `workflow.js`, and writes `about/<slice id>.md` for each slice and `about/milestone.md`. Run it before every launch and resume.
- `status <workspace> [<transcript dir>]` says what is true now: the slices and their heads, the last step, and the findings and questions that wait for you, with the lines to rule on them. Give the transcript dir once, right after the launch; it is remembered with the run's id.
- `report <workspace> [<transcript dir>]` writes the facts of the final report to `report-draft.md`.
- `causes <workspace>` lists the causes of what blocked, in this milestone and the earlier ones, and which of them need a check.

## Open items

A long session is compacted many times, and a summary loses things. Your open items are what you still owe that no run's files hold. After a compaction a hook tells you how many you have. Run the script below and trust it over the summary. Then run `status` for a run that is going on, and read its `rulings.md`.

`bun <skill-dir>/scripts/open-items.ts` prints its path, `<main checkout>/.conveyor/open-items/<your session id>.md`, from any worktree. One line each:

```text
- F12 · waits for: the user · Which of the two names do we keep?
- F13 · waits for: M6 merged · Open the page to everyone. From M6-R7.
- F14 · waits for: PR 51 · Put in DESIGN.md: every release goes out on a Tuesday, since support is staffed then.
```

- **Only what is open.** Write down what is promised, postponed or asked for and not done, when it comes up: a compaction gives no warning. Delete the line when it is done. Only the user drops one that isn't.
- **A decision is an item only until it is written where it belongs**: a ruling for the current milestone, the project's own documents for the rest. There other sessions find it too.
- **Don't note which run is active.** The script reads that from the runs' files, with the last activity. A run that is not finished and has been silent for long has probably stopped: `status` it, don't assume.
- **One session, one file.** Never write to another session's. To take over from a session, first have the user confirm that it has ended. Then move its lines to yours, and give `status` your own transcript dir once you resume its run. `/clear` and a fork give you a new session id, so the same goes for them.
- At Finish, the clean-up list becomes one line that points to the report. The script shows only the newest items of a long list, and tells you to clean it up.

## Launch

`prepare`, then `Workflow({scriptPath: '<workspace>/workflow.js'})`, without args. To go on after a stop: write the ruling, `prepare`, and call it again with `resumeFromRunId`.
- Never pass the script or the settings inline.
- A resume takes the longest unchanged prefix of agent calls from cache; the first changed call and everything after it run live. An answer changes only the prompt of the call it names. A ruling's text goes to the agents through `about/`, which changes no prompt.
- Never put a decision in `standards`: it opens every prompt, so changing it re-runs the whole milestone, committed slices included.
- One workflow call runs the whole milestone; needing a new script mid-run is itself an exception.

## Watch

Arm a Monitor on the run's transcript dir (from the Workflow result):
`bun <skill-dir>/scripts/watch-run.ts <transcriptDir>`, with `timeout_ms: 1800000`, and `--slices <workspace>/settings.json` when you push after each slice. It speaks only when there is something for you to do; the user follows the steps in `/workflows`. The workflow itself wakes you when it returns.
- When it expires, re-arm it and say nothing. On a subscription, Claude Code keeps this session's prompt cache for an hour, so keep the expiry well under that: each wake refreshes the cache.
- The watcher keeps its state in the transcript dir, so a re-armed watcher never repeats an event.

| Event | You do |
|---|---|
| `slice-done <id> <sha>` | Push it: `git push <remote> <sha>:refs/heads/<branch>`. Never a bare `git push`: the next agent may already have committed. |
| workflow returns `needs-rulings` | Rule on every finding at once (see Rulings), `prepare` and resume. Do it promptly: the run is standing still. |
| workflow returns `question` | Answer from the plan, the principles or a ruling, or ask the user; write a ruling that `Answers` the `answerKey`, `prepare` and resume. |
| workflow returns `complete` | Push `result.head` explicitly, in both push modes: it carries the last slice and every milestone-end commit. Then do Finish. |
| workflow returns another exception | See Exceptions. |
| `stall <label> <tool> <N>min` | PushNotification to the user with agent, tool and minutes. A permission prompt is the user's to approve. A hung command: stop the run from `/workflows` and resume. |
| `long <label> turns=N ctx=Kk` | PushNotification: "<label> is long: N turns, Kk". The user decides whether to split. |
| agent message | Never reply (see Messaging). Facts and decisions reach later agents by themselves. Write a ruling only when you decide something because of it; what is the user's to decide goes to them. |

## Rulings

A finding blocks when the answer to this is yes: **would shipping this cause real damage to users, the business or the team that runs it, or clearly cost more to fix later than now?**

Examples, not a list to match against: a bug a user would hit; a risk to access, secrets, money or data; a failed check; documentation that is wrong; an expectation without proof. The reviewer's severity informs the ruling and does not decide it. Everything else goes on the clean-up list.

- In a confirm round a new finding blocks only when the fix caused it, or it risks access, secrets, money or data. The rest wait for the milestone review.
- Any risk to access, secrets, money or data that would stay unfixed goes to the user.
- You want the run to finish, which is a reason to let too much through. So every finding you don't block gets a ruling with its reason too. One ruling can cover several findings.
- Look for the common cause before ruling one by one. Findings with one cause mean one fix.

Every decision goes in `rulings.md`, yours and the user's, and nowhere else:

```text
## M6-R12 · two-way · orchestrator
Question: What does the page show when GitHub is down?
Ruling: Say so and offer "Try again". Never show old access.
Reason: Expect failure. Showing old access could expose code.
Applies: s2
Replaces: M6-R7
Blocks: slice s2:r1 · senior:page.ts-old-access
Cause: no expectation said what happens when a service is down
Waits: slice s2:r1 · test:page.test.ts-wording
Answers: design:s2:d1
Architect: slice s2:r1
Full review: slice s2:r1
```

- The heading has the id, the door and who decided it: `orchestrator` or `user`. A one-way door is never the orchestrator's.
- `Applies` names the slices whose agents must know it. Leave it out when another slice might need it too: a slice you forget never sees the ruling.
- `Blocks` and `Waits` take one finding a line. `status` prints each line ready to use, as `Waits`: change it where the finding blocks.
- `Cause` says why the mistake could happen, not what it looked like. Every ruling that blocks needs one, so give findings with different causes a ruling each. Use the words of an earlier ruling when the cause is the same: `status` lists them.
- `Answers` names the call that waits for this ruling, one a line. That agent gets the ruling and its reason.
- `Architect` and `Full review` name a round and change what happens after its ruling: see below.
- The reason cites a principle by name, or a goal from `DESIGN.md`.
- Never edit a ruling: finished work may rest on it. To change course write a new one that `Replaces` it. The old one then no longer reaches new agents.
- A reviewer may challenge a ruling with new evidence. Raising it again without any is settled by the same ruling.
- Ruling ids stay in the workspace, never in code or commit messages.

### After a fix

You decide how much looking a round's fix gets. Decide it with the ruling, before you resume: the fix starts right after.

| What you see | What to ask for |
|---|---|
| Nothing blocks | Nothing. The run goes on without another round. |
| Separate mistakes, each with a clear cause | Nothing. The reviewers whose findings blocked judge the fix commits. |
| Several findings with one cause you can't name, the same trouble again, or behaviour the tests can't pin down | `Architect`: it looks at the findings together before the fix, and the fixer follows its direction. |
| The fix will change the design, an interface or a data shape, or reach files the findings don't name | `Full review`: afterwards every reviewer judges the whole slice again. |
| The architect is likely to turn the design around | Both. |
| Two fixes did not hold | `Architect`. Without it the run stops here. |

A full review costs about as much as the first one, so don't ask for it to feel safe: the milestone review still sees everything. If a fix turns out bigger than you expected, ask for `Full review` in the ruling on the next round.

## Messaging

Messages go one way: subagents may SendMessage to `"main"`, and you never reply to a workflow agent, whatever an incoming message's reply hint says. A workflow agent can't wait for an answer, so answers go through a ruling and a resume.

## context.md

Every agent reads it first, so keep it short and leave out what only some slices need. You write it at seed, and afterwards only add an environment fact that you found out yourself.

- **Mechanics**: the check tiers, the integration target and the base SHA.
- **Environment facts**: one line each, so each environment quirk is diagnosed once. Start from the facts in the last milestone's report that still hold.

No decisions: those are rulings. No principles or code standards: agents preload the `essentials:principles` skill and read the repository's `CLAUDE.md`, and rules for a kind of file load by themselves. The facts and decisions that agents report travel to later agents in their prompts.

## Exceptions

The workflow returns early with structured state, `done`, `head` and the facts gathered so far. Every kind, with what changes the outcome on resume, is in `reference/workflow-skeleton.md`.

Two of them question the plan, so don't just push them through:
- `design-unsettled`: two drafts did not give a design the architect accepts. Settle the design yourself, or with the user when it is a one-way door.
- `fixes-exhausted`: two fixes did not hold. What both assumed is probably wrong. A ruling with `Architect` for that round has the design looked at again and allows one more fix.

Orchestrator events, outside the workflow: merge conflicts, and CI red after push.

Write a ruling, usually one that `Answers` the call that should hear it, then `prepare` and resume. A resume replays every call before the changed one, so a lever on an earlier call re-runs everything after it. Fixing the environment or editing context.md changes no prompt: pair it with a ruling that `Answers` the failed call, or the same result replays from cache. `status` gives every slice's head, also after a resume.

## Finish

1. **Shift left.** `report` lists every cause that came up twice, in this milestone or an earlier one, or that got past its check. Each gets something that stops it earlier next time, chosen by the principle "Put a rule where it can't be skipped".
   - Propose it to the user as its own change, outside the milestone's commits.
   - Prove it: put the original mistake back and see it caught.
   - Then write a ruling with `Check: <cause> · <what catches it>`, which takes the cause off the list. If it comes up again after that, it is listed again.
   - Not now → an open item. You are not finished while the list has a cause with neither.
2. **Move lasting rulings** and the decisions among your open items to the project's `DESIGN.md`, as a proposed change, and delete the items that are done.
3. **Report**, outcome first, in complete sentences. `conveyor.ts report` drafts everything below except CI status and what was not verified:
   - slices with their commit SHAs, and each expectation with its proof;
   - your rulings, listed apart from the user's;
   - the clean-up list: findings that did not block, with their rulings, and every `unverified:<property>`;
   - CI status, what was verified and what was not;
   - review rounds per slice, and time and token use per agent.
