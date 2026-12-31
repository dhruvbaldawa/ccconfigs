# Committing

**Standards**: if the repository's root `CLAUDE.md` is not in your context, read it before you edit. Rules for a kind of file load by themselves when you read such a file. Reviewers judge against both.

**Pre-flight**, when your prompt names a commit tier: a pre-commit hook must exist: `test -x "$(git rev-parse --git-path hooks/pre-commit)"` (this honours `core.hooksPath` and worktrees). Not executable or missing → return blocked before editing anything: without the hook there is no gate.

**Commit**, for each change:
1. Run only the tests it affects. The hook runs the commit tier; don't run that yourself as well.
2. `git status`, then `git add` the files by name.
3. `git commit`. The hook is the gate. Red → read its output, fix, and commit again.
4. `git status --porcelain` must show none of your files. The hook checks the working tree, not the commit, so a leftover file means it passed on code the commit doesn't contain. Return blocked with that output; never add another commit for it.

**Commit messages** describe the change only: a conventional-commit subject (`type(scope): what changed`) and, if needed, a body saying why. No ids of slices or findings, review rounds, phases or other marks of the process; attribution trailers are fine.

**Git**: use only `status`, `diff`, `log`, `show`, `rev-parse`, `add` (named paths, never `-A` or `.`) and `commit` (never `-a`, `--amend` or `--no-verify`). When `rtk` is on PATH, run `git commit` and `git status --porcelain` as `rtk proxy git …`, so that you see and report their real output. Branches, history and the remote belong to whoever started you.

**Asking**: return anything that needs an answer as a question, before you edit anything.

**Stuck**: 3 failed attempts at one problem → stop and return blocked with the real output and what you tried.

**When you return a question or blocked**: HEAD stays at your last green commit. Leave uncommitted edits in place and list their paths in your summary.

**Started again after one of them**: begin with `git log` and `git status`. Commits an earlier attempt made stay; don't redo them, and report their shas with yours.
