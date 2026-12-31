// ABOUTME: Canonical conveyor Workflow script: per slice draft → design → implement → simplify → review → fix, then the milestone end.
// ABOUTME: Copied to .conveyor/<milestone>/workflow.js and launched only by scriptPath; everything task-specific is in the settings block.

// conveyor.ts writes the milestone's title over the name below in the copy: it
// is the run's title in /workflows. The live status is the log() line.
export const meta = {
  name: 'conveyor-run',
  description: 'Draft, build, review and fix every slice; return early when the orchestrator has to decide',
  // No phases entry: each slice declares its own phase() group below.
}

// ---- settings (see reference/workflow-skeleton.md) ----
// settings:begin, written by `conveyor.ts prepare` from settings.json and rulings.md; never edit it by hand
const settings = args
// settings:end
const WS = settings.workspace                     // absolute path to .conveyor/<milestone>
const REPO = settings.repo                        // absolute path of the checkout the agents work in
const SLICES = settings.slices                    // [{ id, title?, planExcerpt, commits, expectations: [{ id, text }], draft?, head? }]
const CHECK = settings.checkCommand               // commit tier; the pre-commit hook runs it
const RUN_CHECK = settings.runCheck || null       // optional run tier, on the final head
const REVIEWERS = settings.reviewers || []        // [{ name, agent, slices? }]; with slices it joins only those, and the milestone review
const ANSWERS = settings.answers || {}            // { <label of the asking call>: [answer, ...] }
const RULINGS = settings.rulings || {}            // { '<scope>:r<round>': { <finding id>: { blocks, ruling } } }
const ROUNDS = settings.rounds || {}              // { '<scope>:r<round>': { architect?, full? } }, what a ruling asks for besides a fix
const STANDARDS = settings.standards || ''        // short orchestrator-specific notes only
const DRAFTS = 2, FIXES = 2                   // past these, the plan or the approach is wrong, and the orchestrator decides
let head = settings.baseSha                       // commit ranges start here

const AGENT = Object.fromEntries(REVIEWERS.map(r => [r.name, r.agent]))
const reviewersOf = sliceId => REVIEWERS.filter(r => !r.slices || r.slices.includes(sliceId)).map(r => r.name)
const isMap = x => !!x && typeof x === 'object' && !Array.isArray(x)

const invalid = []
if (!WS || !REPO || !CHECK || !head || !Array.isArray(SLICES)) invalid.push('workspace, repo, checkCommand, baseSha and slices are required')
if (!REVIEWERS.length) invalid.push('reviewers must name at least one reviewer, or commits go unreviewed')
if (REVIEWERS.some(r => !r.agent || !/^\w+$/.test(r.name))) invalid.push('reviewers must be { name, agent, slices? } with a one-word name')
if (new Set(REVIEWERS.map(r => r.name)).size < REVIEWERS.length) invalid.push('a reviewer name is used twice')
for (const id of REVIEWERS.flatMap(r => r.slices || [])) if (!(SLICES || []).some(s => s.id === id)) invalid.push('a reviewer names slice ' + id + ', which does not exist')
for (const s of Array.isArray(SLICES) ? SLICES : []) if (!reviewersOf(s.id).length) invalid.push('slice ' + s.id + ' has no reviewer')
if (Array.isArray(SLICES) && SLICES.some(s => !/^[\w.-]+$/.test(s.id) || s.id === 'milestone')) invalid.push('slice ids are letters, digits, dots, dashes and underscores, and not "milestone"')
const expectationIds = []
for (const slice of Array.isArray(SLICES) ? SLICES : []) {
  const wanted = Array.isArray(slice.expectations) ? slice.expectations : []
  if (!wanted.length || wanted.some(e => !e.id || !e.text)) invalid.push('slice ' + slice.id + ' needs expectations, each with an id and a text')
  for (const e of wanted) {
    if (expectationIds.includes(e.id)) invalid.push('expectation id ' + e.id + ' is used twice')
    expectationIds.push(e.id)
  }
}
if (!isMap(ANSWERS) || Object.values(ANSWERS).some(v => !Array.isArray(v) || v.some(x => typeof x !== 'string')))
  invalid.push('answers must map each agent label to a list of strings')
if (!isMap(RULINGS) || Object.values(RULINGS).some(round => !isMap(round) ||
    Object.values(round).some(r => !isMap(r) || typeof r.blocks !== 'boolean' || typeof r.ruling !== 'string' || !r.ruling)))
  invalid.push('rulings must map each scope and round to { <finding id>: { blocks: true | false, ruling: <ruling id> } }')
if (invalid.length) return { status: 'exception', kind: 'invalid-args', problems: invalid, done: [], head }

// ---- schemas ----
// Only what every result has is required: unfillable required fields pressure
// agents into placeholder values, and a successful StructuredOutput is final.
const strings = { type: 'array', items: { type: 'string' } }
const report = (statuses, extra) => ({
  type: 'object', required: ['status', 'summary'],
  properties: {
    status: { enum: [...statuses, 'question', 'blocked'] },
    summary: { type: 'string' }, facts: strings, decisions: strings, questions: strings, ...extra,
  },
})
const DRAFT = report(['drafted'], {})
const DESIGN = report(['approve', 'redraft'], {
  direction: { type: 'string', description: 'redraft: the design to build instead. approve: notes for the builder, if any' },
})
const COMMITS = report(['committed'], {
  shas: strings,
  hookLog: { type: 'string', description: 'tail of the last hook run, then git status --porcelain after the last commit' },
  proof: { type: 'array', items: { type: 'object', required: ['id', 'how', 'output'],
    properties: {
      id: { type: 'string', description: 'the expectation or finding it proves' },
      how: { type: 'string', description: 'the test that failed when you broke or had not yet fixed the code, or the real run' },
      output: { type: 'string', description: 'the last lines it printed' },
    } } },
  extraFiles: { type: 'array', items: { type: 'object', required: ['file', 'reason'],
    properties: { file: { type: 'string' }, reason: { type: 'string' } } } },
})
const FINDINGS = {
  type: 'object', required: ['findings'],
  properties: {
    findings: { type: 'array', description: 'every problem you found; empty means you would ship this as it is', items: { type: 'object',
      required: ['id', 'summary', 'file', 'severity', 'evidence'],
      properties: {
        id: { type: 'string', description: 'stable slug: <file>-<short-issue>; reuse the exact id when you report it again' },
        summary: { type: 'string', description: 'what is wrong and what it causes' },
        file: { type: 'string', description: 'repo-relative path, with the line' },
        severity: { enum: ['critical', 'high', 'medium', 'low'] },
        evidence: { type: 'string', description: 'what you ran or read that shows it' },
      } } },
    facts: { type: 'array', items: { type: 'string' }, description: 'reusable environment facts, passed on to later agents' },
  },
}
// After a fix, silence about a finding must not pass for "gone".
const CONFIRM = {
  type: 'object', required: ['findings', 'resolved'],
  properties: { ...FINDINGS.properties,
    resolved: { type: 'array', items: { type: 'string' }, description: 'ids of the findings that blocked and are gone; report the others again in findings' } },
}
const CHECK_RESULT = {
  type: 'object', required: ['pass', 'tail'],
  properties: {
    pass: { type: 'boolean', description: 'true only when the command exited 0' },
    exitCode: { type: 'number' },
    tail: { type: 'string', description: 'last 80 lines of output' },
  },
}

// ---- facts carry-forward and answers ----
// Every prompt has its stable part first and what changes last: facts and
// decisions from every result ride at the END of later prompts, so the shared
// prefix stays cacheable and replayed calls keep their keys. Answers are keyed
// by the label of the call that asked and ride at the very end of that one
// prompt, so a resume replays every earlier call from cache and re-runs only
// the asking call onward.
// Every later agent pays for them, so only what a builder learned and what was
// decided goes on to the next slice; the rest stays with the slice it came from.
const facts = []
const decisions = []
const sliceFacts = []
const absorb = (r, kept) => {
  for (const f of r.facts || []) if (!facts.concat(sliceFacts).includes(f)) (kept ? facts : sliceFacts).push(f)
  for (const d of r.decisions || []) if (!decisions.includes(d)) decisions.push(d)
}
const carried = () => (facts.length || sliceFacts.length || decisions.length)
  ? '\n\n## Carried facts and decisions\n' + facts.concat(sliceFacts).map(f => '- fact: ' + f).concat(decisions.map(d => '- decision: ' + d)).join('\n')
  : ''
const answered = key => (ANSWERS[key] || []).length
  ? '\n\n## Answers from the orchestrator\n' + ANSWERS[key].map(a => '- ' + a).join('\n')
  : ''
// What the current work is for and the rulings that apply to it. The prompt only names the file: a new ruling must not
// change the prompt of a step that already ran, or a resume would run it again.
let about = 'about/milestone.md'
const RUN = 'Nobody can answer you while you work: return what needs a decision as a question or a finding. If you have SendMessage, you may tell "main" what it should know now; never wait for a reply, and message nobody else. The workspace files are the orchestrator\'s; reviewers may add scratch files. ' +
  'Facts and decisions you return go to every later agent, so give only what they need, one line each.\n'
const prompt = (body, label) => (STANDARDS ? STANDARDS + '\n' : '') +
  'Checkout: ' + REPO + ' (work only there). Workspace: ' + WS + ' (read context.md there first, then ' + about + ': what this is for and the rulings that apply). Commit tier: ' + CHECK + '\n' + RUN + body + carried() + answered(label)

// ---- live status: one narrator line per step, so the run reads as what it is doing ----
const short = sha => (sha || '').slice(0, 7)
// A slice's display name: its title, else its first commit subject without the conventional prefix.
const sliceName = slice => slice.title ||
  ((slice.commits && slice.commits[0] && slice.commits[0].message) || '').split('\n')[0].replace(/^\w+(\([^)]*\))?!?:\s*/, '')
let where = 'starting'
let current = {}         // { slice } while one is being built, so an exception names it
const say = what => log(where + ' · ' + what)

const done = []
const exit = (kind, extra) => {
  const key = extra.answerKey ? ' (answer key ' + extra.answerKey + ')' : extra.rulingsKey ? ' (rulings key ' + extra.rulingsKey + ')' : ''
  say('stopped: ' + kind + key)
  return { status: 'exception', kind, ...current, ...extra, done, head }
}
// Single-quotes a string for sh, so a compound Run check (a && b) runs whole under rtk proxy.
const shellQuote = s => "'" + s.replace(/'/g, "'\\''") + "'"

// Runs an agent that reports a status. Returns { r }, or { exception } when it has no result, asks, or is blocked.
// New commits move head, and without a hook log they clear the old one, so reviewers don't trust an older agent's log.
let lastHookLog = null
async function work(role, label, body, opts, extra) {
  const r = await agent(prompt(body, label), { label, ...opts })
  if (!r) return { exception: exit(role + '-null', { ...extra, answerKey: label }) }
  absorb(r, role === 'implementer')
  if (r.status === 'question') return { exception: exit('question', { ...extra, answerKey: label, questions: r.questions || [], summary: r.summary }) }
  if (r.status === 'blocked') return { exception: exit(role + '-blocked', { ...extra, answerKey: label, summary: r.summary, hookLog: r.hookLog }) }
  if (r.shas && r.shas.length) { head = r.shas[r.shas.length - 1]; lastHookLog = r.hookLog || null }
  return { r }
}

// ---- review, rulings and fixes: shared by slices, the milestone and run-check fixes ----
// Each finding is named <reviewer>:<id>, so two reviewers' findings stay apart and one ruling covers one finding.
function named(k, findings) {
  const used = []
  return findings.map(f => {
    let id = f.id.startsWith(k + ':') ? f.id : k + ':' + f.id
    while (used.includes(id)) id += '-2'
    used.push(id)
    return { ...f, id }
  })
}
const replaceApproach = n => n < FIXES ? '' :
  '\nAn earlier fix did not settle this. Replace the approach: do not add to it. Say in decisions which assumption was wrong.'

// known: findings already ruled on elsewhere. plan: what the builder was to commit, and what it added.
async function reviewLoop({ scope, base, everyone, P, expectations, proof, known, plan }) {
  const ledger = []         // every finding of this scope with its ruling
  let asked = everyone
  let blockers = [], fixBase = null, fixProof = [], full = true
  for (let round = 1; ; round++) {
    say((full ? 'review' : 'confirm') + ' r' + round + ' (' + asked.join(', ') + ')')
    const range = (full ? base : fixBase) + '..' + head
    const ruled = known.concat(ledger)
    const context = 'Expectations: ' + JSON.stringify(expectations) +
      (ruled.length ? '\nFindings already ruled on (rulings.md in the workspace has each ruling): ' + JSON.stringify(ruled.map(({ id, round, file, summary, blocks, ruling }) => ({ id, round, file, summary, blocks, ruling }))) +
        '\nReport one of these again, with the same id, only when its fix does not hold or you have evidence the ruling did not have.' : '')
    const task = full
      ? 'Full depth: judge ' + scope + ' (commit range ' + range + ') against the whole repo and the expectations. Report every problem you find, in this one pass.' +
        (plan ? '\n' + plan : '') +
        '\nProof given: ' + JSON.stringify(proof.concat(fixProof))
      : 'Confirm round on ' + scope + ': judge only the fix commits, ' + range + '. Say whether each finding that blocks is gone, and report what the fix broke.' +
        '\nProof the fixer gave: ' + JSON.stringify(fixProof)
    const reviews = (await parallel(asked.map(k => async () => {
      const label = 'review:' + k + ':' + scope + ':r' + round
      const v = await agent(prompt(task + '\n' + context + '\nHook log from the last commit: ' + (lastHookLog || '(missing: run the commit tier yourself)'), label),
        { label, schema: round > 1 ? CONFIRM : FINDINGS, phase: P, agentType: AGENT[k] })
      return v && { k, v }
    }))).filter(Boolean)
    // A reviewer without a result is an exception: its silence is neither approval nor rejection.
    const silent = asked.filter(k => !reviews.some(r => r.k === k))
    if (silent.length) return { exception: exit('reviewers-null', { scope, missing: silent }) }
    reviews.forEach(({ v }) => absorb(v, false))

    const findings = reviews.flatMap(({ k, v }) => named(k, v.findings))
    const unsaid = blockers.filter(b => !findings.some(f => f.id === b.id) && !reviews.some(({ k, v }) => named(k, (v.resolved || []).map(id => ({ id }))).some(r => r.id === b.id)))
    if (unsaid.length) return { exception: exit('unconfirmed', { scope, missing: unsaid.map(b => b.id), answerKey: 'review:' + unsaid[0].id.split(':')[0] + ':' + scope + ':r' + round }) }
    const rulingsKey = scope + ':r' + round
    const rulings = RULINGS[rulingsKey] || {}
    const missing = findings.map(f => f.id).filter(id => !rulings[id])
    const unknown = Object.keys(rulings).filter(id => !findings.some(f => f.id === id))
    // A round that ran again can return fewer findings. rulings.md is never edited, so an old ruling must not stop the run.
    if (missing.length) return { exception: exit('needs-rulings', { scope, rulingsKey, findings, missing, unknown }) }
    const now = findings.map(f => ({ ...f, round, ...rulings[f.id] }))
    ledger.push(...now)
    blockers = now.filter(f => f.blocks)
    if (!blockers.length) {
      say('approved in ' + round + ' round(s)')
      return { rounds: round, ledger, open: ledger.filter(f => !f.blocks) }
    }
    const { architect, full: again } = ROUNDS[rulingsKey] || {}
    if (round > FIXES && !architect) return { exception: exit('fixes-exhausted', { scope, findings: blockers }) }

    // The same trouble coming back can mean that the design is wrong, which the fixer can't see from one finding.
    let advice = ''
    if (architect) {
      say('asking the architect about ' + blockers.length + ' finding(s) from r' + round)
      const consult = await work('architect', 'consult:' + scope + ':r' + round,
        'Consult mode. Look at these findings on ' + scope + ' (commit range ' + base + '..' + head + ') together and settle what to do about them: ' + JSON.stringify(blockers) + '\n' + context,
        { agentType: 'essentials:architect', schema: DESIGN, phase: P }, { scope })
      if (consult.exception) return consult
      advice = '\nThe architect looked at these findings together. Follow its direction, also where it changes the design: ' + (consult.r.direction || consult.r.summary)
    }
    fixBase = head
    const label = 'fix:' + scope + ':r' + round
    say('fixing ' + blockers.length + ' finding(s) from r' + round + ': ' + blockers.map(f => f.id).join(', '))
    const fix = await work('fixer', label,
      'Fix exactly these findings on ' + scope + ' (commit range ' + base + '..' + head + '):\n' + JSON.stringify(blockers) + replaceApproach(round) + advice,
      { agentType: 'essentials:fixer', schema: COMMITS, phase: P }, { scope })
    if (fix.exception) return fix
    if (head === fixBase) return { exception: exit('fixer-blocked', { scope, answerKey: label, summary: 'committed nothing: ' + fix.r.summary }) }
    fixProof = fix.r.proof || []
    full = !!again
    asked = full ? everyone : everyone.filter(k => blockers.some(f => f.id.startsWith(k + ':')))
  }
}

// ---- per slice ----
const allProof = [], ledger = []

for (const [i, slice] of SLICES.entries()) {
  const name = sliceName(slice)
  const P = 'Slice ' + slice.id + (name ? ' · ' + name : '')
  const base = head
  const scope = 'slice ' + slice.id
  const spec = scope + ': ' + slice.planExcerpt +
    '\nPlanned commits, in order: ' + JSON.stringify(slice.commits) +
    '\nExpectations: ' + JSON.stringify(slice.expectations)
  const builder = { agentType: 'essentials:implementer', phase: P }
  where = slice.id + ' (' + (i + 1) + '/' + SLICES.length + ')'
  current = { slice: slice.id }
  about = 'about/' + slice.id + '.md'
  sliceFacts.length = 0
  if (slice.head) {        // finished in an earlier run, which another session started
    head = slice.head
    done.push({ slice: slice.id, base, head, rounds: 0, extraFiles: [], open: [] })
    continue
  }

  let approved = ''
  if (slice.draft !== false) {
    let direction = ''
    for (let d = 1; !approved; d++) {
      say('drafting d' + d + (name ? ': ' + name : ''))
      const draft = await work('implementer', 'draft:' + slice.id + ':d' + d,
        'Draft mode. Draft ' + spec + (direction ? '\nThe architect turned the last draft down. Build this instead: ' + direction : ''), { ...builder, schema: DRAFT })
      if (draft.exception) return draft.exception
      say('design review d' + d)
      const label = 'design:' + slice.id + ':d' + d
      const design = await work('architect', label,
        'Judge the uncommitted draft of ' + spec + '\nWhat the builder says about it: ' + draft.r.summary,
        { agentType: 'essentials:architect', schema: DESIGN, phase: P })
      if (design.exception) return design.exception
      direction = design.r.direction || design.r.summary
      if (design.r.status === 'approve') approved = '\nYour draft is in the working tree, uncommitted, and its design is approved: ' + direction
      // The builder needs the answer: the architect would only judge the same draft again.
      else if (d >= DRAFTS) return exit('design-unsettled', { answerKey: 'draft:' + slice.id + ':d' + d, direction, summary: design.r.summary })
    }
  }

  say('implementing' + (name ? ': ' + name : ''))
  const impl = await work('implementer', 'implement:' + slice.id, 'Implement ' + spec + approved, { ...builder, schema: COMMITS })
  if (impl.exception) return impl.exception
  if (head === base) return exit('implementer-blocked', { answerKey: 'implement:' + slice.id, summary: 'committed nothing: ' + impl.r.summary })
  const proof = [...(impl.r.proof || [])]
  const unproven = () => slice.expectations.filter(e => !proof.some(p => p.id === e.id && p.output.trim()))
  if (unproven().length) {
    const label = 'prove:' + slice.id
    say('proving ' + unproven().map(e => e.id).join(', '))
    const more = await work('implementer', label,
      'Slice ' + slice.id + ' is committed (' + base + '..' + head + '), but these expectations came back without proof: ' + JSON.stringify(unproven()) +
      '\nProve each one. If the code or a test is missing, add it as a new commit.', { ...builder, schema: COMMITS })
    if (more.exception) return more.exception
    proof.push(...(more.r.proof || []))
    if (unproven().length) return exit('unproven-expectations', { answerKey: label, expectations: unproven(), summary: more.r.summary })
  }
  allProof.push(...proof)

  say('simplifying')
  const simple = await work('simplify', 'simplify:' + scope,
    'Simplify commit range ' + base + '..' + head + ' (' + scope + ').',
    { agentType: 'essentials:simplifier', schema: COMMITS, phase: P })
  if (simple.exception) return simple.exception

  const review = await reviewLoop({ scope, base, everyone: reviewersOf(slice.id), P, expectations: slice.expectations, proof, known: [],
    plan: 'Planned commits: ' + JSON.stringify(slice.commits) + '\nFiles added beyond the plan: ' + JSON.stringify(impl.r.extraFiles || []) })
  if (review.exception) return review.exception
  ledger.push(...review.ledger)
  done.push({ slice: slice.id, base, head, rounds: review.rounds, extraFiles: impl.r.extraFiles || [], open: review.open })
  say('done in ' + review.rounds + ' review round(s), head ' + short(head))
}

// ---- milestone end: one review of the whole, then the run check on the final head ----
where = 'milestone end'
current = {}
about = 'about/milestone.md'
sliceFacts.length = 0
const P = 'Milestone end'
const whole = { everyone: REVIEWERS.map(r => r.name), P, expectations: SLICES.flatMap(s => s.expectations), proof: allProof.map(({ id, how }) => ({ id, how })) }

// With one slice that everybody just reviewed whole, and no fix since, the same review would only run twice.
const seen = done.length === 1 && done[0].rounds === 1 && reviewersOf(SLICES[0].id).length === REVIEWERS.length
const milestone = seen ? { rounds: 0, ledger: [], open: [] } : await reviewLoop({ ...whole, scope: 'milestone', base: settings.baseSha, known: ledger })
if (milestone.exception) return milestone.exception
ledger.push(...milestone.ledger)

// The run check has an agent of its own with next to nothing in context, so a long command costs little to wait for.
const runCheck = { rounds: 0, open: [] }
let reviewed = head, reviews = 0, fixes = 0
while (RUN_CHECK) {
  runCheck.rounds++
  const label = 'run-check:r' + runCheck.rounds
  say('run check r' + runCheck.rounds)
  const check = await agent(
    'Run exactly this command from the repo root and report the result; change nothing: rtk proxy sh -c ' + shellQuote(RUN_CHECK) +
    '\n(rtk proxy bypasses output rewriting; if rtk is not installed, run sh -c with the same argument.)' +
    '\nIf it can take more than 4 minutes, run it in the background with its output and exit code going to a file, and look at that file at least every 4 minutes.' +
    '\npass is true only when the exit code is 0. tail is the last 80 lines of output.' + answered(label),
    { label, model: 'haiku', schema: CHECK_RESULT, phase: P })
  if (!check) return exit('run-check-null', { answerKey: label })
  if (!check.pass) {
    if (fixes === FIXES) return exit('fixes-exhausted', { scope: 'run-check', answerKey: label, tail: check.tail })
    fixes++
    say('run check red, fixing')
    const fixBase = head
    const fixLabel = 'fix:run-check:r' + runCheck.rounds
    const fix = await work('fixer', fixLabel,
      'The milestone run check is red. Fix exactly this finding, as new commits (commit range ' + settings.baseSha + '..' + head + '):\n' +
      JSON.stringify([{ id: 'run-check-red', file: '', summary: RUN_CHECK + ' failed; last 80 lines:\n' + check.tail }]) + replaceApproach(fixes),
      { agentType: 'essentials:fixer', schema: COMMITS, phase: P }, { scope: 'run-check' })
    if (fix.exception) return fix.exception
    if (head === fixBase) return exit('fixer-blocked', { scope: 'run-check', answerKey: fixLabel, summary: 'committed nothing: ' + fix.r.summary })
    continue
  }
  // Green. Commits no reviewer has seen are reviewed now, and what that review changes is checked again.
  const checkedHead = head
  if (head !== reviewed) {
    const r = await reviewLoop({ ...whole, scope: 'run-check fixes ' + (++reviews), base: reviewed, known: ledger })
    if (r.exception) return r.exception
    ledger.push(...r.ledger)
    runCheck.open.push(...r.open)
    reviewed = head
  }
  if (head === checkedHead) break
}

say('complete: ' + done.length + ' slice(s), head ' + short(head))
return { status: 'complete', done, head, runCheck, milestone: { rounds: milestone.rounds, open: milestone.open } }
