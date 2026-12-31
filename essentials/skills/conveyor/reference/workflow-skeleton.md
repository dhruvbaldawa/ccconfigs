# Conveyor workflow script

The script is `../workflow.js`. SKILL.md says how to copy, launch and resume it. This file defines its settings, its flow and what it returns.

## settings.json

`conveyor.ts prepare` adds `workspace`, `rulings`, `answers` and `rounds` and writes it all into the settings block of the copy.

| Field | Meaning |
|---|---|
| `title` | The run's name in /workflows, `<milestone> · <a few words>`. Used once, when the copy is made. |
| `repo` | Absolute path of the checkout the agents work in, usually a worktree of its own. |
| `baseSha` | The commit the milestone starts from. |
| `slices` | `[{ id, title?, planExcerpt, commits: [{ files, message }], expectations: [{ id, text }], draft?, branch?, head? }]`, in order. Each needs at least one expectation, and expectation ids are unique in the milestone. `draft: false` skips the draft and its design review. `branch` is where the slice is pushed; the watcher prints it. `head` is the last commit of a slice that an earlier run finished: the run skips it. `title` names the slice's phase group, which is part of every agent call, so never change it before a resume. An id names a file, so it has only letters, digits, dots, dashes and underscores. |
| `checkCommand` | The commit tier, the repo CLAUDE.md `Check:` line. The pre-commit hook runs it; the script never does. |
| `runCheck` | Optional. The run tier, the `Run check:` line. Runs as `rtk proxy sh -c '<runCheck>'`, so a compound command runs whole. |
| `reviewers` | `[{ name, agent, slices? }]`: a one-word name, the agent type to run, and the ids of the slices it reviews. Without `slices` it reviews every slice, and every slice needs a reviewer. All of them do the milestone review. Every reviewer gets the same prompt and returns findings in the same form; what is special about one is in its agent. For example `{ name: 'senior', agent: 'essentials:senior-engineer-reviewer' }`, `{ name: 'test', agent: 'essentials:test-reviewer' }`, `{ name: 'security', agent: 'essentials:security-reviewer', slices: ['s2'] }`. |
| `standards` | Optional, short orchestrator-specific notes. The agent definitions hold the standards. |

From `rulings.md`, a run gets:
- `rulings`: `{ '<scope>:r<round>': { '<finding id>': { blocks, ruling } } }`, from `Blocks` and `Waits` lines such as `slice s1:r1 · senior:x` or `milestone:r2 · test:y`. A round needs one for each finding it returned.
- `answers`: `{ '<agent label>': [answer, ...] }`, from `Answers` lines such as `design:s2:d1`, `fix:slice s1:r2` or `review:senior:slice s1:r2`. Appended at the end of that one prompt.
- `Cause` and `Check` lines stay out of the run. `conveyor.ts` reads them from the `rulings.md` of every milestone.
- `rounds`: `{ '<scope>:r<round>': { architect?, full? } }`, from `Architect` and `Full review` lines.
- `about/<slice id>.md` and `about/milestone.md`: the rulings in force. Every prompt names the file, so a new ruling changes no prompt.

## Flow

Per slice:
1. **Draft** (`draft:<id>:d1`): `essentials:implementer` leaves a draft uncommitted.
2. **Design** (`design:<id>:d1`): `essentials:architect` approves it, or gives a direction for a second and last draft.
3. **Implement** (`implement:<id>`): the builder finishes and commits it, with proof for each expectation id. Ids without proof go back once (`prove:<id>`).
4. **Simplify** (`simplify:slice <id>`): `essentials:simplifier` invokes the `simplify` skill and commits its edits.
5. **Review** (`review:<reviewer>:slice <id>:r1`): all reviewers, in parallel, on the whole slice. Finding ids come back as `<reviewer>:<id>`.
6. **Rulings**: with findings, the run returns `needs-rulings`. Without, it goes on.
7. **Fix and confirm** (`fix:slice <id>:r1`, then `review:…:r2`): `essentials:fixer` gets what blocks. The reviewers whose findings blocked then judge the fix commits only, with every earlier finding and ruling in view, and name each finding that is gone. What they report needs rulings again. There are at most two fixes, and the second is told to replace the approach. A ruling can change this for a round:
   - `Architect` (`consult:slice <id>:r1`): `essentials:architect` looks at what blocks before the fix, and the fixer gets its direction. With it, a third or later fix is allowed.
   - `Full review`: after the fix, every reviewer judges the whole slice again.

At milestone end:
1. **Review** of all commits (`review:<reviewer>:milestone:r1`), in the same loop, with every finding already ruled on in view. Left out when there is one slice, every reviewer saw it whole, and nothing was fixed since.
2. **Run check** (`run-check:r1`), last. Red → fix, at most twice, and run again. Once green, commits no reviewer has seen are reviewed (`run-check fixes 1`), and if that review changes anything the check runs again. So the last check is always on the final head.

After the run, the orchestrator looks back (`finish.md`) and shifts left what came up twice. The script finds it, so nobody has to remember it:

```text
a ruling that blocks names its Cause ──► report and retro: twice, or past its check?
      ▲                                        └► a check, proven on the old mistake ──► ruling with Check: off the list
      │                                                                                          │
      └── next milestone: a cause that could come back becomes an expectation ◄── comes up again ┘
```

Prompts keep what is stable first and what changes last: the workspace, the task, then findings and rulings, facts, and answers.

## Returns

- `{ status: 'complete', done, head, runCheck, milestone }`. `done[].open`, `milestone.open` and `runCheck.open` hold the findings that did not block, with their rulings.
- or `{ status: 'exception', kind, slice?, …, done, head }`:

| Kind | Meaning | Lever on resume |
|---|---|---|
| `invalid-args` | Nothing launched; `problems` says why. | Fix settings.json or rulings.md, `prepare` and launch. |
| `question` | An agent needs an answer before it goes on. | A ruling that `Answers` the `answerKey`. |
| `needs-rulings` | `findings` of one round. `missing` lists those without a ruling, `unknown` rulings on ids the round did not return. | A `Blocks` or `Waits` line for each, with the `rulingsKey`. |
| `design-unsettled` | The architect turned down the second draft; `direction` is what it wants. | Answer `answerKey` with the design you ruled for. The builder drafts it, and the architect judges that. |
| `unconfirmed` | After a fix a reviewer said nothing about the findings in `missing`. | Answer `answerKey`: it has to say for each whether it is gone. |
| `unproven-expectations` | Still without proof after being sent back; `expectations` lists them. | Answer `answerKey` with a way to prove them. Going on without proof is the user's decision: answer with that ruling, for the builder to cite as the proof. |
| `fixes-exhausted` | Two fixes did not settle it. `findings`, or `tail` for the run check. | A ruling with `Architect` for that round allows another fix, after a look at the design. Or answer the last fixer by label, with a different approach. For a finding that no longer blocks, write a new ruling with a `Waits` line. After fixing the environment, answer the last run check. |
| `implementer-blocked`, `fixer-blocked`, `simplify-blocked`, `architect-blocked` | 3 failed attempts, a missing hook, a dirty tree after a commit, or a builder or fixer that committed nothing. Commits made past `head` stay; a re-run starts from `git log`. | Answer `answerKey`. After fixing the environment, record it in Environment facts AND answer `environment fixed: <what>`, or the blocked result replays from cache. |
| `implementer-null`, `architect-null`, `fixer-null`, `simplify-null`, `reviewers-null`, `run-check-null` | The agent died or was refused; `reviewers-null` lists the `missing` reviewers. Check the run's errors. | Fix the cause, then resume. If the null replays from cache, answer that call's label. |

The behaviour is pinned by `../workflow.test.ts` and the tests in `../scripts` (`bun test`).
