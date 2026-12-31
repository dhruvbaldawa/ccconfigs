# Finish

Paths and `<skill-dir>` are as in `SKILL.md`.

1. **Look back.** Run `conveyor.ts report`, then `bun <skill-dir>/scripts/retro.ts <workspace>`. The second measures the run, keeps the numbers, and shows them beside those of earlier milestones, with the causes that need a check and the improvements already made or proposed.
   - Ask of the numbers: where did the time and tokens go, what was found later than it could have been, what ran twice, who waited for whom? Did the earlier improvements help? Undo one that didn't.
   - Ask of the agents' surroundings: invoke the `essentials:retro` skill with the workspace as its argument.
   - Ask of your own part: which ruling was wrong or late, which question could you have asked before launch, which expectation was missing?
   - Every cause that came up twice or got past its check gets something that stops it earlier next time, chosen by the principle "Put a rule where it can't be skipped". The run is over, so give each one to an `essentials:implementer`, on a branch of its own, with the old mistake put back as its proof. Then write a ruling with `Check: <cause> · <what catches it>`, which takes the cause off the list.
2. **Improve what you can, and propose the rest.** Write each improvement in `retro.md`, and nothing without a number or an event behind it. Nothing worth changing is a fair outcome: write that.

   ```text
   - M6-I1 · done · s2 took 5 review rounds, 4 on what happens when a service is down · a lint rule against calls without a timeout, PR 61
   - M6-I2 · proposed · 71 min of waiting for test runs · split the suite; I would do it, half a day
   ```

   - **Yours, `done`**: what would make the next run fail, stall or repeat a mistake, when it stays in this project and is easy to undo: a check, a missing test, an environment fact, a line in the project's documents. It is its own change outside the milestone's commits, and the user merges it.
   - **The user's, `proposed`**: anything that reaches other projects, such as this skill, its agents, the principles or the user's own instructions; what costs more than it plainly saves; and every one-way door. Give the evidence, the change, and what you would do.
   - The user says no → write its line again as `declined`, so that nobody proposes it a second time. A later milestone settles an earlier line by writing it again, with the same id, in its own `retro.md`.
3. **Move lasting rulings** and the decisions among your open items to the project's `DESIGN.md`, as a proposed change, and delete the items that are done.
4. **Report**, outcome first, in complete sentences. Run `conveyor.ts report` again, now that `retro.md` is written. It drafts everything below except CI status and what was not verified:
   - slices with their commit SHAs, and each expectation with its proof;
   - your rulings, listed apart from the user's;
   - the clean-up list: findings that did not block, with their rulings, and every `unverified:<property>`;
   - CI status, what was verified and what was not;
   - review rounds per slice, and time and token use per agent;
   - the improvements: what you changed, and what you propose, each with its evidence and your recommendation. Ask for a decision on those.
