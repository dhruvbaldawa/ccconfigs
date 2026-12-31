# Seed

Paths and `<skill-dir>` are as in `SKILL.md`.

1. **Plan the milestone**: before you write anything, invoke the `essentials:technical-planning` skill with the milestone as its argument. It settles the goal, the risks and their order, and what is deferred. Keep its questions for step 4, where the user gets them together. When PLAN.md or the milestone in it is missing, it writes that first, and the user agrees to it before you go on.
2. **Read** the milestone in PLAN.md, and the Goals in the project's `DESIGN.md`. Invoke the `essentials:principles` skill unless its text is already in your context. Run `bun <skill-dir>/scripts/open-items.ts`: it shows your open items, and what other sessions have open or running here. Run `bun <skill-dir>/scripts/retro.ts <workspace>`, which works before the workspace exists. A cause from earlier milestones that this one could repeat becomes an expectation, and an improvement that nobody decided on goes into step 4.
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
   - **Push**: a pull request per slice, each on the one before it · one branch, pushed after each slice · one branch, pushed at the end. The full tests run only in CI and at the milestone end, so pushing after each slice finds a broken test much earlier.
   - Manual: stop here and execute in this session with the same steps.
5. **Check tiers**, from the repo CLAUDE.md:
   - `Check: <command>`, the commit tier, run by the pre-commit hook on every commit. Missing → ask the user for the command and offer to add the line. It should be quick: types, lint, format.
   - `Run check: <command>`, optional, the run tier with the full test suite. It runs once, last, on the final head.
   - CI runs after push.
6. **Pre-flight**:
   - The commit tier passes on the base SHA. The run gets a checkout of its own: `prepare` refuses one that has uncommitted changes, is not at the base, or is used by another run.
   - A pre-commit hook runs the `Check:` command: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` and read it. If not, stop and offer to install one.
   - Every command the slices need is allowed in `.claude/settings.json`. Otherwise list the missing ones and ask the user once. A permission prompt nobody sees stalls the run for hours.
   - The skills that agents invoke are installed: `simplify`, and `security-audit` when the security reviewer takes part.
   - You and the agents can write to the main checkout's `.conveyor/` without a permission prompt, also from another worktree.
   - Push access works: `git push --dry-run` to the integration target.
   - Record the integration target: push destination, base branch, and the branch of each slice when each gets a pull request.
7. **Workspace**: `.conveyor/<milestone>/` in the main checkout, the first line of `git worktree list`, also when you work in another worktree. So every worktree sees the same one, and it outlives them. `.conveyor/` is in `.git/info/exclude`. One session owns a workspace. You write four files, and `scripts/conveyor.ts` makes the rest (see Files in `SKILL.md`):
   - `plan.md`, `context.md` and `rulings.md`;
   - `settings.json`; `workflow-skeleton.md`, beside this file, defines every field. A slice's `planExcerpt` says what it is for and its known limits.
8. **Go**: show `plan.md` and wait for the user's go. Nothing launches while an open question blocks a slice.
