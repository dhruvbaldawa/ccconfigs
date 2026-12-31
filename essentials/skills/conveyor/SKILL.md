---
name: conveyor
description: Milestone execution loop with subagents. The orchestrator turns the plan into expectations and rules on findings; essentials:implementer drafts and builds each slice, essentials:architect judges the draft, the reviewers check the result once, essentials:fixer fixes what blocks. Use when the user says "conveyor" or hands over a plan milestone for autonomous execution.
argument-hint: <milestone>
---

# Conveyor

Execute milestone $ARGUMENTS of the plan (PLAN.md, from technical-planning) slice by slice. Find design faults before building, review once in full, fix causes, and test the final result once. This skill explicitly authorizes the Workflow tool.

Names: plan → milestone (one /conveyor run, one `.conveyor/<milestone>/` folder) → slice (one review unit, 1–3 commits) → commit.

## Your role: orchestrator

You turn Dhruv's intent into expectations, launch the run, rule on what comes back, and record it. You never write, review or test the code, rerun checks, or re-verify approved work: your context is for judgment.

| Yours | Dhruv's |
|---|---|
| Two-way doors: impact is small and it is easy to undo. Decide, record a ruling, go on. | One-way doors: architecture, data or schema migrations, public interfaces, lost data or history, anything seen outside this machine. |
| What blocks. | Adding, dropping or changing an expectation. |
| Answers that the plan, the principles or a ruling already give. | Leaving a risk to access, secrets, money or data unfixed. Merging. |

Not sure which it is → it is Dhruv's. If running something can settle a question, have it run instead of arguing it.

## Seed

1. **Read** the milestone in PLAN.md, the Goals in the project's `DESIGN.md`, `~/.claude/rules/principles.md` and `.conveyor/causes.md` if it exists. A cause listed there that this milestone could repeat becomes an expectation.
2. **Write `plan.md`**, one page in your own words, so that a misreading shows before anything is built:
   - what will be true for the people who use it, and what is out of scope;
   - the direction it is a step towards;
   - the slices, 1–3 commits each, every commit naming its files and a message that describes the change only (no slice ids or other process markers);
   - the **expectations** of each slice, with ids such as `M6-E4`. Each is something a person or a program can observe, and a check could show it false. Ask of every slice: what does it do when something fails, at its limits, and when someone without access tries?
   - which slices are a `risk` (access, secrets, money or data), and which are too small or mechanical to need a draft;
   - the two-way doors you already decided, as rulings.
3. **Ask Dhruv everything in one go**, before launch: every one-way door you can foresee, with your recommendation, plus
   - **Execution** (/conveyor · manual);
   - **Reviewers**, multi-select (senior-engineer-reviewer · Paystack review, where its skill is installed · test-reviewer); refuse none;
   - **Push** (after each slice · at milestone end).
   - Manual: stop here and execute in this session with the same steps.
4. **Check tiers**, from the repo CLAUDE.md:
   - `Check: <command>`, the commit tier, run by the pre-commit hook on every commit. Missing → ask Dhruv for the command and offer to add the line. It should be quick: types, lint, format.
   - `Run check: <command>`, optional, the run tier with the full test suite. It runs once, last, on the final head.
   - CI runs after push.
5. **Pre-flight**:
   - The commit tier passes on the base SHA.
   - A pre-commit hook runs the `Check:` command: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` and read it. If not, stop and offer to install one.
   - Every command the slices need is allowed in `.claude/settings.json`. Otherwise list the missing ones and ask Dhruv once. A permission prompt nobody sees stalls the run for hours.
   - The skills that default subagents invoke by name are installed: simplify, and security-audit when a slice is a risk.
   - Push access works: `git push --dry-run` to the integration target.
   - Record the integration target: branch, push destination, PR or direct.
6. **Workspace**: `.conveyor/<milestone>/`, with `.conveyor/` in `.git/info/exclude`.
   - Copy `workflow.js` from this skill's base directory there, then stamp the run's name: replace `name: 'conveyor-run',` in the copy with `name: '<milestone> · <milestone title>',` (a few words from PLAN.md, single quotes escaped). That is the run's title in /workflows.
   - Write `args.json` beside it; `reference/workflow-skeleton.md` defines every field.
   - Write `context.md` (sections below), `rulings.md`, and an empty `log.md`.
   - With the Paystack review: copy `scripts/paystack.py` there too, and write `about/<slice id>.md` for each slice: what it is for, its known limits, and the rulings that apply. That reviewer never sees context.md.
7. **Go**: show `plan.md` and wait for Dhruv's go. Nothing launches while an open question blocks a slice.

## Launch

`Workflow({scriptPath: '.conveyor/<milestone>/workflow.js', args})`.
- Never pass the script inline, and never edit the copy after launch.
- Re-plan by changing `args`, then resume with `scriptPath` + `resumeFromRunId`. Resume replays the longest unchanged prefix of agent calls from cache; the first changed call and everything after it run live. So:
  - Rulings go in `args.rulings[<rulingsKey>]` and answers in `args.answers[<answerKey>]`. The exception names the key.
  - Never put either in `standards`: it opens every prompt, so changing it re-runs the whole milestone, committed slices included.
- One workflow call runs the whole milestone; needing a new script mid-run is itself an exception, recorded in context.md.

## Watch

Arm a Monitor on the run's transcript dir (from the Workflow result):
`bun <skill-dir>/scripts/watch-run.ts <transcriptDir>`, with `timeout_ms: 1800000`.
- When it expires, re-arm it. On a subscription, Claude Code keeps this session's prompt cache for an hour, so keep the expiry well under that: each wake refreshes the cache ("The cache in Claude Code" in `~/.claude/rules/main-session.md`).
- The watcher keeps its state in the transcript dir, so a re-armed watcher never repeats an event.

| Event | You do |
|---|---|
| `started <label>` | Nothing. The wake refreshes the cache. |
| `finished <label>` | Read that agent's result in `journal.jsonl`. Write new facts and decisions to context.md and evidence to log.md. |
| the first `started` of the next slice (`draft:<id>:d1` or `implement:<id>`), or of `review:…:milestone:r1` | Push per slice: the slice before it is done and approved. Push its head explicitly: `git push <remote> <sha>:refs/heads/<branch>`, where `<sha>` is the last sha in that slice's implement, prove, simplify and fix results in the journal. Never a bare `git push`: the next agent may already have committed. |
| workflow returns `needs-rulings` | Rule on every finding at once (see Rulings) and resume. Do it promptly: the run is standing still. |
| workflow returns `question` | Answer from the plan, the principles or a ruling, or ask Dhruv; record it; put the answer in `args.answers[<answerKey>]` and resume. |
| workflow returns `complete` | Push `result.head` explicitly, in both push modes: it carries the last slice and every milestone-end commit. Then do Finish. |
| workflow returns another exception | See Exceptions. |
| `stall <label> <tool> <N>min` | PushNotification to Dhruv with agent, tool and minutes. A permission prompt is Dhruv's to approve. A hung command: stop the run from `/workflows` and resume. |
| `long <label> turns=N ctx=Kk` | PushNotification: "<label> is long: N turns, Kk". Dhruv decides whether to split. |
| agent message | Write it into context.md. Never reply (see Messaging). A question that needs an answer goes to Dhruv and under Open questions. |

## Rulings

A finding blocks when the answer to this is yes: **would shipping this cause real damage to users, the business or the team that runs it, or clearly cost more to fix later than now?**

Examples, not a list to match against: a bug a user would hit; a risk to access, secrets, money or data; a failed check; documentation that is wrong; an expectation without proof. The reviewer's severity informs the ruling and does not decide it. Everything else goes on the clean-up list.

- In a confirm round a new finding blocks only when the fix caused it, or it risks access, secrets, money or data. The rest wait for the milestone review.
- Any risk to access, secrets, money or data that would stay unfixed goes to Dhruv.
- You want the run to finish, which is a reason to let too much through. So every finding you don't block gets a ruling with its reason too. One ruling can cover several findings.
- Look for the common cause before ruling one by one. Findings with one cause mean one fix.

Every decision goes in `rulings.md`, yours and Dhruv's:

```text
M6-R12 · two-way · decided by: orchestrator · active
Question: What does the page show when GitHub is down?
Ruling:   Say so and offer "Try again". Never show old access.
Reason:   Expect failure. Showing old access could expose code.
Applies:  M6-E4, slice 2
Replaces: M6-R7
```

- The reason cites a principle by name, or a goal from `DESIGN.md`.
- Never edit a ruling: finished work may rest on it. To change course write a new one that `Replaces` it, and mark the old one `replaced by M6-R12`.
- A reviewer may challenge a ruling with new evidence. Raising it again without any is settled by the same ruling.
- Ruling ids stay in the workspace, never in code or commit messages.

## Messaging

Messages go one way: subagents may SendMessage to `"main"`, and you never reply to a workflow agent, whatever an incoming message's reply hint says. A workflow agent can't wait for an answer, so answers go through `args.answers` and a resume.

## context.md

You are its only writer; subagents read it first and report facts, decisions and questions through their results. No size budget for now.

- **Principles**: `~/.claude/rules/principles.md`, copied whole at seed. Leave out `main-session.md`: it is for you, not for subagents.
- **Code standards**: `~/.claude/rules/code.md` and the code rules of the repo CLAUDE.md, copied at seed. The builder, fixer and architect don't load CLAUDE.md, and the reviewers judge against these.
- **Mechanics**:
  - the seed answers;
  - the check tiers;
  - the integration target;
  - the base SHA.
- **Decisions**: what the agents decided, one line plus the reason, and the rulings that apply, by id.
- **Open questions**: each with who answers it.
- **Environment facts**: one line each, so each environment quirk is diagnosed once.

`log.md` holds evidence and history. Nobody reads it during the run.

## Exceptions

The workflow returns early with structured state, `done`, `head` and the facts gathered so far. Every kind, with what changes the outcome on resume, is in `reference/workflow-skeleton.md`.

Two of them question the plan, so don't just push them through:
- `design-unsettled`: two drafts did not give a design the architect accepts. Settle the design yourself, or with Dhruv when it is a one-way door.
- `fixes-exhausted`: two fixes did not hold. What both assumed is probably wrong. Name that assumption and have it tested before anything else is tried.

Orchestrator events, outside the workflow: merge conflicts, and CI red after push.

Record a ruling, then pull the lever: usually an answer keyed to the call that should hear it. A resume replays every call before the changed one, so a lever on an earlier call re-runs everything after it. Fixing the environment or editing context.md changes no prompt: pair it with an answer keyed to the failed call, or the same result replays from cache. After a resume, earlier results stay in `journal.jsonl`, so push shas remain findable.

## Finish

1. **Turn repeated causes into checks.** For each finding that blocked, write its cause, not its symptom, in `.conveyor/causes.md` as `<cause> · <milestone>:<finding id> · <check, once it has one>`. That file is kept across milestones. For a cause seen twice, use the first that fits, as "Put a rule where it can't be skipped" in `~/.claude/rules/main-session.md` says: a design that makes it impossible, a type or lint rule, a test, a script in CI, a written instruction, a person's review.
   - Prove the check: put the original mistake back and see it caught.
   - Propose it to Dhruv as its own change, outside the milestone's commits.
2. **Move lasting rulings** to the project's `DESIGN.md`, as a proposed change.
3. **Report**, outcome first, in complete sentences:
   - slices with their commit SHAs, and each expectation with its proof;
   - your rulings, listed apart from Dhruv's;
   - the clean-up list: findings that did not block, with their rulings, and every `unverified:<property>`;
   - CI status, what was verified and what was not;
   - review rounds per slice, and time and token use per agent, from `/workflows`.
