# The Essentials Plugin

## Slash Commands

**`/optimize-doc [DOCUMENT]`**: Optimizes documentation for conciseness and clarity. Strengthens vague instructions, removes redundancy while preserving correctness. Can run idempotently - multiple passes won't degrade quality.

**`/catchup`**: Summarizes all changes between the current branch and main (haiku).

Planning and execution go through the **technical-planning** skill and **conveyor**; there are no separate plan/execute commands.

## Skills

**debugging**: Systematic debugging using UNDERSTAND methodology (10-step checklist). Focuses on root cause analysis over symptom treatment. Includes antipattern awareness and reference materials on common debugging failures.

**technical-planning**: Risk-first development methodology with Last Responsible Moment decision-making. Four-phase approach: Requirements & Risk Analysis, Milestone Planning, Implementation Strategy, Execution Framework. Emphasizes "what" over "how", defers implementation decisions until execution, manages deferral explicitly, and addresses highest-risk challenges first. Includes decision timing framework (what to decide early vs. defer), task breakdown guidelines (outcome-focused vs. prescriptive), and decision framework for handling unclear requirements. Writes `PLAN.md`; with a milestone as argument it plans only that one.

**conveyor**: Milestone execution loop (v3). The orchestrator session invokes `essentials:technical-planning` for the milestone, restates it from PLAN.md as a one-page `plan.md` with an id for every expectation, asks the user all foreseeable one-way doors before launch, then has `scripts/conveyor.ts prepare` copy `essentials/skills/conveyor/workflow.js` to `.conveyor/<milestone>/` with the settings and rulings written into it, and launches it only by `scriptPath` (settings in `settings.json`; `reference/workflow-skeleton.md` documents them). Per slice: `essentials:implementer` drafts, `essentials:architect` approves or redirects the draft, the implementer commits with proof per expectation, `essentials:simplifier` tidies up, and the reviewers (any agents, each for all slices or for some) review once in full. With findings the run pauses: the orchestrator rules which ones block, by harm, and records each decision once, with an id, in `rulings.md`, from which `conveyor.ts` makes the run's rulings, its answers and each slice's `about/` file. `essentials:fixer` fixes causes, at most twice, and only the reviewers whose findings blocked confirm the fix commits; a ruling can send a round's findings back to the architect first, or ask for a full review after the fix. Milestone end: one review of the whole, then the optional `Run check:` last, on the final head. Each session keeps its open items in the main checkout, `.conveyor/open-items/<session id>.md`; `hooks/hooks.json` runs `scripts/open-items.ts` after a compaction, which tells the session in one line how much it has open and how to see it. Every ruling that blocks names its `Cause`; `scripts/retro.ts` lists those that came up twice or got past their check, in any milestone, and each gets a check. It also measures the run and sets it beside earlier ones; the orchestrator then fixes what is this project's and easy to undo, and proposes the rest to the user, in `retro.md`. `scripts/watch-run.ts` wakes the orchestrator only for what it must act on; `scripts/conveyor.ts status` replays `workflow.js` on the run's journal to say what runs next or why it stopped, and `report` drafts the report. Pushes, pull requests and CI are the orchestrator's; red CI becomes a slice of its own. `SKILL.md` stays under the 5,000 tokens that survive a compaction; `reference/seed.md` and `reference/finish.md` hold the two ends of a run.

**principles**: How to choose when a request leaves room: design and ways of working. The one source for them: agents preload it, and the dotfiles link it into the user's rules so that every session has it.

**subagent-rules**: How any subagent works: truth, its cache, its context. `references/committing.md` and `references/reviewing.md` hold the rules for those kinds of work, and an agent reads only its own. General, not part of conveyor: what only holds in a conveyor run is in the prompts of its `workflow.js`. The plugin's agents preload it; the `SubagentStart` hook tells every other subagent to invoke it. A rule for more than one agent goes here, not into the agents.

**grill-me**: Relentless interview that maps a plan as a **design tree** and works it in **rounds**. The **frontier** is every decision whose prerequisites are settled; ask the whole frontier per round (multiple AskUserQuestion calls if wider than 4), never a question that depends on one still open in the same round. Each round's answers push the frontier outward. Finding facts is the agent's job — explore the codebase, dispatch a sub-agent for broad lookups, and don't block: only questions downstream of a running exploration wait. Decisions stay the user's. Done when the frontier is empty; don't act until the user confirms shared understanding.

**improve-codebase-architecture**: Scans for deepening opportunities (scoped by git hot spots unless the user names a direction), renders them as a self-contained Tailwind + Mermaid HTML report in the OS temp dir with before/after diagrams and strength badges, then runs `essentials:grill-me` on whichever candidate the user picks. Local temp file by design — hand off to `essentials:explainer-artifact` to share. `reference/html-report.md` holds the scaffold, five diagram patterns, and the vocabulary discipline; `reference/vocabulary.md` the deep-module glossary; `reference/deepening.md` dependency categories and replace-don't-layer testing; `reference/design-it-twice.md` parallel sub-agents that explore different interfaces.

**prototype**: Throwaway code that answers one design question. Branches on the question: state/logic → `reference/logic.md` (one shareable HTML file, pure liftable logic module, free-play buttons plus tabbed guided walkthroughs a non-developer can drive); what-should-this-look-like → `reference/ui.md` (3 structurally different variants on one route behind `?variant=`, floating switcher, hidden in production). Shared rules: throwaway and marked as such, trivial to run, no persistence, no tests, surface the state, capture the answer and park the prototype on a throwaway branch.

**teach**: Stateful multi-session learning workspace — `MISSION.md` (why), `RESOURCES.md` (trusted sources + communities), `GLOSSARY.md`, numbered `learning-records/`, HTML `lessons/` built from reusable `assets/`, and printable `reference/`. Splits fluency strength from storage strength and designs for the latter via retrieval practice, spacing, and interleaving; targets the zone of proximal development from the learning records. Knowledge from trusted sources only (never parametric), skills through tight feedback loops, wisdom delegated to communities. Four format docs under `reference/`.

**handoff**: Compacts the conversation into a handoff document in the OS temp dir — goal, verified-vs-assumed state, decisions with reasoning, open threads, gotchas, and a suggested-skills section. References existing artifacts by path rather than duplicating them; redacts secrets. Takes an argument describing what the next session will focus on.

**wait-what**: The last message did not land. Re-pitch it with context, in ASD-STE100 Simplified Technical English, using the project's established vocabulary — starting from the step the user fell off at, not louder.

**retro**: Retrospective on a coding session (current by default, or one named from session logs) that proposes improvements to the agent's *environment*, not the code: navigation pointers, automated checks and guardrails (mechanical violations get a deterministic check, not a rule), reviewer coding standards, oversized CLAUDE.md, tool economy, no-op instructions, information access. Candidates presented in order of severity. Conveyor invokes it at the end of a run.

**explainer-artifact**: Turns a debugging or design session into a concept-first Artifact for an engineer who wasn't there. Also has a change-walkthrough mode for a commit, PR, or branch: background, intuition, code walkthrough, verification, alternatives, and a quiz.

**writing-documentation**: Strunk & White principles applied to technical documentation.

**pr**: PR body template — Summary (smallest useful visual: pseudocode, call/component/file tree, Mermaid, or diff-sketch), Evidence (before/after; screenshots or test output), Merge Danger (one-way vs two-way door, blast radius). Credits Dex Horthy's `show-me` via mattpocock/skills.

## Agents

**senior-engineer-reviewer** (claude-opus-5-6, medium): Brutal architecture/maintainability review with a round-aware contract — first review judges the diff against the whole repo; confirm rounds read only the fix commits. Reviews the commit range plus the hook log; writes only scratch files in the task workspace, never context.md or the code under review. Returns findings; whoever started it decides which block.

**test-reviewer** (claude-sonnet-5-6, medium): Judges tests and proof against the slice's expectations and reports every gap in one pass; also useless tests, flaky patterns, missing assertions and isolation failures. Same round-aware contract.

**architect** (claude-opus-5-6, high, read-only): Judges the uncommitted draft of a conveyor slice against the whole system, by the principles. Approves it or gives the design to build instead. Can search the web. Looks at findings that keep coming back when a ruling asks for it.

**implementer** (claude-sonnet-5-6, tools allowlist without ListAgents/Agent/Workflow, omitClaudeMd): Builds one conveyor slice in two calls: an uncommitted draft, then the planned commits through the pre-commit hook. Reads the workspace context.md first, asks before building (status `question`), runs only the affected tests, and proves each expectation by breaking the code and by a real run. Messages only "main".

**fixer** (claude-sonnet-5-6, same allowlist, omitClaudeMd): Reproduces the findings ruled as blocking and fixes their causes everywhere they occur, as new commits. No reproduction means a question; the second fix replaces the approach.

**simplifier** (session's model, omitClaudeMd): Runs the simplify skill on a slice's commits before the review and commits its edits.

**security-reviewer** (session's model, medium): Runs the security-audit skill as a focused review and returns the results as findings. Takes part only in the slices its `slices` setting names, and in the milestone review.

## Research

There is no research command or agent. Use the built-in `/deep-research` for cited multi-source research, and WebSearch/WebFetch or the `mcp` plugin's gateway tools (Context7, Parallel, Brave) for quick lookups.
