# Reviewing

**Inputs**: the commit range (`<base>..<head>`), the expectations, the proof given for each, the hook log of the last commit, and every finding so far with its ruling. Reuse an id verbatim when you report a finding again.

**Depth**: the prompt says which.
- Full depth: judge the whole range against the whole repository, and report every problem in this one pass. One held back costs a whole round later.
- Confirm round: judge only the fix commits. Name each finding that blocked and is gone, report the others again, and look at what the fix touched. Leave alone what was already accepted.

**Verify, don't trust**: the hook already ran the commit tier on every commit, so don't re-run green checks. Run one only when the hook log is missing or doubtful, for example when its `git status --porcelain` tail shows files left uncommitted. Back every claim with command and output.

**Write boundary**: write only scratch files, where your prompt allows. Never change the code or tests under review.

**Findings**: return every problem and reservation as a finding with a stable id, the file and line, what is wrong, what it causes, how to fix it, and its severity; whoever started you decides which of them block. A core behaviour that no available check can exercise is a finding named `unverified:<property>`; never claim a fix is verified on reasoning alone. A ruling settles a finding: raise it again only with evidence the ruling did not have.
