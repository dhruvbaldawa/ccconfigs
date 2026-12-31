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

First look for `.conveyor/<milestone>/` in the main checkout. When it exists, the milestone has begun: don't plan it again. Run `status` and go on from what it says (see Watch), or take it over (see Open items). Otherwise read `reference/seed.md` and follow it: plan, expectations, everything to ask the user, pre-flight, and the user's go. Launch nothing before that.

## Files

| File | Written by | Holds |
|---|---|---|
| `plan.md` | you, at seed | what we build and the expectations |
| `context.md` | you, at seed | what every agent needs and no slice changes |
| `rulings.md` | you, during the run | every decision, once |
| `retro.md` | you, at Finish | what to do better, and who decides it |
| `settings.json` | you, at seed | the run's settings |
| `workflow.js`, `about/` | `conveyor.ts prepare` | never edit these |
| `numbers.json` | `retro.ts` | the run's numbers, which outlive its transcripts |

What happened in the run is in its `journal.jsonl`. Don't keep a log of it: ask the script.

`bun <skill-dir>/scripts/conveyor.ts`:
- `prepare <workspace>` checks `rulings.md`, and that every expectation is in `plan.md` in the same words. It writes the settings and rulings into `workflow.js`, and writes `about/<slice id>.md` for each slice and `about/milestone.md`. Run it before every launch and resume.
- `status <workspace> [<transcript dir>]` says what is true now: the slices and their heads, and what runs next, or why the run stopped and the lines to rule with. It works this out from the run's own files, so trust it over your memory. Give the transcript dir once, right after the launch; it is remembered with the run's id.
- `report <workspace> [<transcript dir>]` writes the facts of the final report to `report-draft.md`.

`bun <skill-dir>/scripts/retro.ts <workspace>` shows what earlier milestones left: their numbers, their improvements, and the causes of what blocked. After a run it also measures that run.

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
- **One session, one file.** Never write to another session's. To take over from a session, first have the user confirm that it has ended. Then move its lines to yours. `/clear` and a fork give you a new session id, so the same goes for them.
- **A run can only be resumed by the session that started it** (`claude --resume` keeps that session). To take over its run: `status`, then `report`, and keep that draft under another name. In `settings.json` give every finished slice its last commit as `head`, `prepare`, and launch anew. The run goes on with the first slice that has no `head`, and the milestone review still sees everything.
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
| `slice-done <id> <sha> [<branch>]` | Push it, open its pull request if it gets one, and watch CI (see Pushing and CI). |
| workflow returns `needs-rulings` | Rule on every finding at once (see Rulings), `prepare` and resume. Do it promptly: the run is standing still. |
| workflow returns `question` | Answer from the plan, the principles or a ruling, or ask the user; write a ruling that `Answers` the `answerKey`, `prepare` and resume. |
| CI turns red | See Pushing and CI. |
| workflow returns `complete` | Push `result.head`: it carries the last slice and every milestone-end commit. Once CI is green, do Finish. |
| workflow returns another exception | See Exceptions. |
| `stall <label> <tool> <N>min` | PushNotification to the user with agent, tool and minutes. A permission prompt is the user's to approve. A hung command: stop the run from `/workflows` and resume. |
| agent message | Never reply (see Messaging). Facts and decisions reach later agents by themselves. Write a ruling only when you decide something because of it; what is the user's to decide goes to them. |

## Pushing and CI

Pushes, pull requests, CI and merge conflicts are yours; the agents never touch the remote.

- **Push** a commit by its SHA: `git push <remote> <sha>:refs/heads/<branch>`. Never a bare `git push`: the next agent may already have committed.
- **A pull request per slice**: the base of each is the branch of the slice before it. Commits from the milestone end go on the last one. Ask the user to merge none before `complete`, and then in order.
- **Watch CI** after every push, in the background: `gh pr checks <branch> --watch --fail-fast`, or what the project uses.
- **CI is red**: read why. A test that also fails without the change, or passes when run again, is not this run's fault: run it again, and make it an open item. Otherwise it is work for the run, since you don't write code:
  1. Stop the workflow at the next `slice-done` or return. Look at what the stopped agent left uncommitted, and remove only that.
  2. Put a slice before the first one that has not started. Its one expectation is the failed check, its `planExcerpt` says what CI showed, and `draft` is false. It gets the branch of the slice before it.
  3. `prepare`, and resume. What is finished comes from the cache.
- **A merge conflict** with the base branch waits until `complete`, unless a slice needs what is new there. Then it is a slice like the one above. Tell the user when a conflict changes what was agreed.

## When the user changes an expectation

- Its slice has not started → change `plan.md` and `settings.json` in the same words, `prepare`, and resume at the next stop.
- Its slice has started or is done → leave that slice as it is, or all its work runs again. Write the user's ruling, and add a slice after the current one with the new expectation.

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

No decisions: those are rulings. No principles or code standards: agents preload the `essentials:principles` skill and read the repository's `CLAUDE.md`, and rules for a kind of file load by themselves. What agents report travels in the prompts: all of it within a slice, and from there on only decisions and what the builder learned. An environment fact from another agent that later slices need goes here.

## Exceptions

The workflow returns early with structured state, `done`, `head` and what is needed to decide. Every kind, with what changes the outcome on resume, is in `reference/workflow-skeleton.md`.

Two of them question the plan, so don't just push them through:
- `design-unsettled`: two drafts did not give a design the architect accepts. Settle the design yourself, or with the user when it is a one-way door.
- `fixes-exhausted`: two fixes did not hold. What both assumed is probably wrong. A ruling with `Architect` for that round has the design looked at again and allows one more fix.

Write a ruling, usually one that `Answers` the call that should hear it, then `prepare` and resume. A resume replays every call before the changed one, so a lever on an earlier call re-runs everything after it. Fixing the environment or editing context.md changes no prompt: pair it with a ruling that `Answers` the failed call, or the same result replays from cache. `status` gives every slice's head, also after a resume.

## Finish

When the run is complete and CI is green, read `reference/finish.md` and follow it: look back, improve what is yours and propose the rest, move lasting rulings, report. The milestone is not finished without it.
