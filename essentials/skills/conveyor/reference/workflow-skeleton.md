# Conveyor workflow script

The script is `../workflow.js`. SKILL.md says how to copy, launch and resume it. This file defines its args, its flow and what it returns.

## args

| Field | Meaning |
|---|---|
| `workspace` | Absolute path to `.conveyor/<milestone>`. Agents read `context.md` there first. |
| `baseSha` | The commit the milestone starts from. |
| `slices` | `[{ id, title?, planExcerpt, commits: [{ files, message }], expectations: [{ id, text }], draft?, risk? }]`, in order. Each needs at least one expectation, and expectation ids are unique in the milestone. `draft: false` skips the draft and its design review. `risk: true` adds security-audit to its review. `title` names the slice's phase group, which is part of every agent call, so never change it before a resume. |
| `checkCommand` | The commit tier, the repo CLAUDE.md `Check:` line. The pre-commit hook runs it; the script never does. |
| `runCheck` | Optional. The run tier, the `Run check:` line. Runs as `rtk proxy sh -c '<runCheck>'`, so a compound command runs whole. |
| `reviewers` | Non-empty subset of `['senior', 'paystack', 'test']`. |
| `paystack` | With the `paystack` reviewer: `{ repo, skill, safety? }`. `repo` is the worktree the slices are built in, `skill` the folder of the paystack-review skill, and `safety` the rules for commands on this machine, since its agents don't read context.md. Needs `paystack.py`, `plan.md` and `about/<slice id>.md` in the workspace, and the skill's two agents installed. |
| `rulings` | `{ '<scope>:r<round>': { '<finding id>': { blocks: true or false, ruling: 'M6-R12' } } }`, e.g. `'slice s1:r1'`, `'milestone:r2'`. A round needs one entry for each finding it returned and no others. |
| `answers` | `{ '<agent label>': [answer, ...] }`, e.g. `'design:s2:d1'`, `'fix:slice s1:r2'`, `'review:senior:slice s1:r2'`. Appended at the end of that one prompt. For the Paystack review the label is `review:paystack:<scope>:r<round>`. |
| `standards` | Optional, short orchestrator-specific notes. The agent definitions hold the standards. |

## Flow

Per slice:
1. **Draft** (`draft:<id>:d1`): `essentials:implementer` leaves a draft uncommitted.
2. **Design** (`design:<id>:d1`): `essentials:architect` approves it, or gives a direction for a second and last draft.
3. **Implement** (`implement:<id>`): the builder finishes and commits it, with proof for each expectation id. Ids without proof go back once (`prove:<id>`).
4. **Simplify** (`simplify:slice <id>`): a default subagent runs the simplify skill and commits its edits.
5. **Review** (`review:<reviewer>:slice <id>:r1`): all reviewers, in parallel, on the whole slice. Finding ids come back as `<reviewer>:<id>`.
6. **Rulings**: with findings, the run returns `needs-rulings`. Without, it goes on.
7. **Fix and confirm** (`fix:slice <id>:r1`, then `review:…:r2`): `essentials:fixer` gets what blocks. The reviewers whose findings blocked then judge the fix commits only, with every earlier finding and ruling in view. What they report needs rulings again. There are at most two fixes, and the second is told to replace the approach.

At milestone end:
1. **Review** of all commits (`review:<reviewer>:milestone:r1`), in the same loop, with every finding already ruled on in view.
2. **Run check** (`run-check:r1`), last. Red → fix, at most twice, and run again. Once green, commits no reviewer has seen are reviewed (`run-check fixes 1`), and if that review changes anything the check runs again. So the last check is always on the final head.

Prompts keep what is stable first and what changes last: the workspace, the task, then findings and rulings, facts, and answers.

## Returns

- `{ status: 'complete', done, head, runCheck, milestone, facts, decisions }`. `done[].open`, `milestone.open` and `runCheck.open` hold the findings that did not block, with their rulings.
- or `{ status: 'exception', kind, slice?, …, done, head, facts, decisions }`:

| Kind | Meaning | Lever on resume |
|---|---|---|
| `invalid-args` | Nothing launched; `problems` says why. | Fix args and launch. |
| `question` | An agent needs an answer before it goes on. | `answers[answerKey]`. |
| `needs-rulings` | `findings` of one round. `missing` lists those without a ruling, `unknown` rulings on ids the round did not return. | `rulings[rulingsKey]`, complete. |
| `design-unsettled` | The architect turned down the second draft; `direction` is what it wants. | Answer `answerKey` with the design you ruled for. |
| `unproven-expectations` | Still without proof after being sent back; `expectations` lists them. | Answer `answerKey` with a way to prove them. Going on without proof is Dhruv's decision: answer with that ruling, for the builder to cite as the proof. |
| `fixes-exhausted` | Two fixes did not settle it. `findings`, or `tail` for the run check. | Answer the last fixer by label, with a different approach. For a finding that no longer blocks, change its entry in `rulings`. After fixing the environment, answer the last run check. |
| `implementer-blocked`, `fixer-blocked`, `simplify-blocked`, `architect-blocked` | 3 failed attempts, a missing hook, a dirty tree after a commit, or a fixer that committed nothing. Commits made past `head` stay; a re-run starts from `git log`. | Answer `answerKey`. After fixing the environment, record it in Environment facts AND answer `environment fixed: <what>`, or the blocked result replays from cache. |
| `implementer-null`, `architect-null`, `fixer-null`, `simplify-null`, `reviewers-null`, `run-check-null` | The agent died or was refused; `reviewers-null` lists the `missing` reviewers. Check the run's errors. | Fix the cause, then resume. If the null replays from cache, answer that call's label. |

The behaviour is pinned by `../workflow.test.ts` and `../scripts/paystack.test.ts` (`bun test`).
