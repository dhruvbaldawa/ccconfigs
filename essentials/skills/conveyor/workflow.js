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
const SLICES = settings.slices                    // [{ id, title?, planExcerpt, commits, expectations: [{ id, text }], draft?, risk? }]
const CHECK = settings.checkCommand               // commit tier; the pre-commit hook runs it
const RUN_CHECK = settings.runCheck || null       // optional run tier, on the final head
const REVIEWERS = settings.reviewers || []        // subset of ['senior', 'paystack', 'test']
const PAYSTACK = settings.paystack || {}          // { repo, skill, safety? }, for the paystack reviewer
const ANSWERS = settings.answers || {}            // { <label of the asking call>: [answer, ...] }
const RULINGS = settings.rulings || {}            // { '<scope>:r<round>': { <finding id>: { blocks, ruling } } }
const STANDARDS = settings.standards || ''        // short orchestrator-specific notes only
const DRAFTS = 2, FIXES = 2                   // past these, the plan or the approach is wrong, and the orchestrator decides
let head = settings.baseSha                       // commit ranges start here

const TYPE = { senior: 'essentials:senior-engineer-reviewer', test: 'essentials:test-reviewer' }
const isMap = x => !!x && typeof x === 'object' && !Array.isArray(x)

const invalid = []
if (!WS || !CHECK || !head || !Array.isArray(SLICES)) invalid.push('workspace, checkCommand, baseSha and slices are required')
if (!REVIEWERS.length) invalid.push('reviewers must name at least one reviewer, or commits go unreviewed')
if (REVIEWERS.some(r => r !== 'paystack' && !TYPE[r])) invalid.push('reviewers must be a subset of senior, paystack, test')
if (Array.isArray(SLICES) && SLICES.some(s => !/^[\w.-]+$/.test(s.id) || s.id === 'milestone')) invalid.push('slice ids are letters, digits, dots, dashes and underscores, and not "milestone"')
if (REVIEWERS.includes('paystack') && !(PAYSTACK.repo && PAYSTACK.skill)) invalid.push('paystack needs repo, where the slices are built, and skill, the folder of the review skill')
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
if (invalid.length) return { status: 'exception', kind: 'invalid-args', problems: invalid, done: [], head, facts: [], decisions: [] }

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
  fixed: { type: 'array', items: { type: 'object', required: ['id', 'sha'],
    properties: { id: { type: 'string' }, sha: { type: 'string' } } } },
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
const facts = []
const decisions = []
const absorb = r => {
  for (const f of r.facts || []) if (!facts.includes(f)) facts.push(f)
  for (const d of r.decisions || []) if (!decisions.includes(d)) decisions.push(d)
}
const carried = () => (facts.length || decisions.length)
  ? '\n\n## Carried facts and decisions\n' + facts.map(f => '- fact: ' + f).concat(decisions.map(d => '- decision: ' + d)).join('\n')
  : ''
const answered = key => (ANSWERS[key] || []).length
  ? '\n\n## Answers from the orchestrator\n' + ANSWERS[key].map(a => '- ' + a).join('\n')
  : ''
// What the current work is for and the rulings that apply to it. The prompt only names the file: a new ruling must not
// change the prompt of a step that already ran, or a resume would run it again.
let about = 'about/milestone.md'
const prompt = (body, label) => (STANDARDS ? STANDARDS + '\n' : '') +
  'Workspace: ' + WS + ' (read context.md there first, then ' + about + ': what this is for and the rulings that apply). Commit tier: ' + CHECK + '\n' + body + carried() + answered(label)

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
  return { status: 'exception', kind, ...current, ...extra, done, head, facts, decisions }
}
// Single-quotes a string for sh, so a compound Run check (a && b) runs whole under rtk proxy.
const shellQuote = s => "'" + s.replace(/'/g, "'\\''") + "'"

// Runs an agent that reports a status. Returns { r }, or { exception } when it has no result, asks, or is blocked.
// New commits move head, and without a hook log they clear the old one, so reviewers don't trust an older agent's log.
let lastHookLog = null
async function work(role, label, body, opts, extra) {
  const r = await agent(prompt(body, label), { label, ...opts })
  if (!r) return { exception: exit(role + '-null', { ...extra, answerKey: label }) }
  absorb(r)
  if (r.status === 'question') return { exception: exit('question', { ...extra, answerKey: label, questions: r.questions || [], summary: r.summary }) }
  if (r.status === 'blocked') return { exception: exit(role + '-blocked', { ...extra, answerKey: label, summary: r.summary, hookLog: r.hookLog }) }
  if (r.shas && r.shas.length) { head = r.shas[r.shas.length - 1]; lastHookLog = r.hookLog || null }
  return { r }
}

// ---- the paystack review skill as a reviewer ----
// A workflow agent can't start agents, so the skill's steps run from here: prepare, find, check, show. The two agents
// get the skill's own prompts, and paystack.py does the file work. An agent that ends without a good file is started
// once more, as the skill says.
const STEP = {
  type: 'object', required: ['ok'],
  properties: {
    ok: { type: 'boolean' }, error: { type: 'string' },
    checkout: { type: 'string' }, scratch: { type: 'string' }, base: { type: 'string' }, head: { type: 'string' }, about: { type: 'string' },
    candidates: { type: 'number' }, total: { type: 'number' }, raised: { type: 'number' },
    findings: { type: 'array', items: { type: 'object', required: ['id', 'file', 'severity', 'summary'],
      properties: { id: { type: 'string' }, file: { type: 'string' }, severity: { type: 'string' }, summary: { type: 'string' } } } },
  },
}
const WROTE = { type: 'object', required: ['file'], properties: { file: { type: 'string' }, note: { type: 'string' } } }
const recordOf = (scope, round) => WS + '/reviews/' + scope.replace(/\W+/g, '-') + '-r' + round + '.json'

// blockers: the ids of this reviewer's findings that the last fix was for; the verifier says of each whether it is gone.
async function paystackReview({ scope, base, round, blockers, context, label, P }) {
  const step = (name, words) => agent(
    'Run exactly this command and change nothing: python3 -I ' + [WS + '/paystack.py', ...words].map(shellQuote).join(' ') +
    '\nIt works only on files of this review in a temporary folder and the workspace. It prints one line of JSON. Return its fields exactly as printed.' + answered(label),
    { label: label + ':' + name, model: 'haiku', schema: STEP, phase: P })
  const ready = await step('prepare', ['start', PAYSTACK.skill, PAYSTACK.repo, base, WS + '/' + about])
  if (!ready || !ready.ok) { say('paystack review not prepared: ' + (ready && ready.error)); return null }
  const lines = '\ninstructions: ' + PAYSTACK.skill + '/references' +
    ['checkout', 'scratch', 'base', 'head', 'about'].map(k => '\n' + k + ': ' + ready[k]).join('') +
    '\n\n' + (PAYSTACK.safety ? PAYSTACK.safety + '\n\n' : '') + context + answered(label)
  const ask = (name, agentType, first) => agent(first + lines, { label: label + ':' + name, agentType, schema: WROTE, phase: P })

  let combined = null, shown = null
  for (const again of ['', ':again']) {
    await ask('find' + again, 'paystack-reviewer', 'Review this change and report your findings. Write over any findings.json already there.')
    combined = await step('combine' + again, ['combine', ready.scratch, ...(blockers.length ? [recordOf(scope, round - 1), ...blockers] : [])])
    if (combined && combined.ok) break
  }
  if (!combined || !combined.ok) return null
  for (const again of ['', ':again']) {
    if (combined.candidates) await ask('check' + again, 'paystack-verifier', 'Check these candidate findings against the code and decide for each whether it holds.')
    shown = await step('show' + again, ['collect', PAYSTACK.skill, ready.scratch, recordOf(scope, round)])
    if (shown && shown.ok) break
  }
  const findings = (shown && shown.findings) || []
  if (!shown || !shown.ok || findings.length !== shown.total) return null
  say('paystack review: ' + shown.raised + ' checked, ' + findings.length + ' held')
  return { findings: findings.map(f => ({ ...f, evidence: recordOf(scope, round) + ', id ' + f.id })) }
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

// known: findings already ruled on elsewhere.
async function reviewLoop({ scope, base, risk, P, expectations, proof, known }) {
  const ledger = []         // every finding of this scope with its ruling
  let asked = REVIEWERS.concat(risk ? ['security'] : [])
  let blockers = [], fixBase = null, fixProof = []
  for (let round = 1; ; round++) {
    say((round === 1 ? 'review' : 'confirm') + ' r' + round + ' (' + asked.join(', ') + ')')
    const from = round === 1 ? base : fixBase
    const range = from + '..' + head
    const ruled = known.concat(ledger)
    const context = 'Expectations: ' + JSON.stringify(expectations) +
      (ruled.length ? '\nFindings already ruled on (rulings.md in the workspace has each ruling): ' + JSON.stringify(ruled) +
        '\nReport one of these again, with the same id, only when its fix does not hold or you have evidence the ruling did not have.' : '')
    const task = round === 1
      ? 'First review, full depth: judge ' + scope + ' (commit range ' + range + ') against the whole repo and the expectations. Report every problem you find, in this one pass.' +
        '\nProof the builder gave: ' + JSON.stringify(proof)
      : 'Confirm round on ' + scope + ': judge only the fix commits, ' + range + '. Say whether each finding that blocks is gone, and report what the fix broke.' +
        '\nProof the fixer gave: ' + JSON.stringify(fixProof)
    const reviews = (await parallel(asked.map(k => async () => {
      const label = 'review:' + k + ':' + scope + ':r' + round
      const mine = blockers.map(f => f.id).filter(id => id.startsWith(k + ':')).map(id => id.slice(k.length + 1))
      const v = k === 'paystack'
        ? await paystackReview({ scope, base: from, round, blockers: mine, context: task + '\n' + context, label, P })
        : await agent(prompt(
          (k === 'security' ? 'Invoke the security-audit skill in focused-review mode on commit range ' + range + '. Do not spawn agents. Return its results as findings.\n' : '') +
          task + '\n' + context + '\nHook log from the last commit: ' + (lastHookLog || '(missing: run the commit tier yourself)'), label),
          { label, schema: FINDINGS, phase: P, ...(TYPE[k] ? { agentType: TYPE[k] } : {}) })
      return v && { k, v }
    }))).filter(Boolean)
    // A reviewer without a result is an exception: its silence is neither approval nor rejection.
    const silent = asked.filter(k => !reviews.some(r => r.k === k))
    if (silent.length) return { exception: exit('reviewers-null', { scope, missing: silent }) }
    reviews.forEach(({ v }) => absorb(v))

    const findings = reviews.flatMap(({ k, v }) => named(k, v.findings))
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
    if (round > FIXES) return { exception: exit('fixes-exhausted', { scope, findings: blockers }) }

    fixBase = head
    const label = 'fix:' + scope + ':r' + round
    say('fixing ' + blockers.length + ' finding(s) from r' + round + ': ' + blockers.map(f => f.id).join(', '))
    const fix = await work('fixer', label,
      'Fix exactly these findings on ' + scope + ' (commit range ' + base + '..' + head + '):\n' + JSON.stringify(blockers) + replaceApproach(round),
      { agentType: 'essentials:fixer', schema: COMMITS, phase: P }, { scope })
    if (fix.exception) return fix
    if (head === fixBase) return { exception: exit('fixer-blocked', { scope, answerKey: label, summary: 'committed nothing: ' + fix.r.summary }) }
    fixProof = fix.r.proof || []
    asked = asked.filter(k => blockers.some(f => f.id.startsWith(k + ':')))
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
      else if (d >= DRAFTS) return exit('design-unsettled', { answerKey: label, direction, summary: design.r.summary })
    }
  }

  say('implementing' + (name ? ': ' + name : ''))
  const impl = await work('implementer', 'implement:' + slice.id, 'Implement ' + spec + approved, { ...builder, schema: COMMITS })
  if (impl.exception) return impl.exception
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
    'Invoke the simplify skill on commit range ' + base + '..' + head + ' (' + scope + '). Apply its edits, run the tests that cover what you changed, then commit through the pre-commit hook as new commits whose messages describe the change only, with a conventional-commit subject such as `refactor(scope): what changed` (never --no-verify or --amend). No edits worth making → status committed with no shas. ' +
    'Report hookLog: the tail of the last hook run, then `git status --porcelain` after your last commit. A path you edited still showing there means the hook passed on code the commit lacks → status blocked with that output.',
    { schema: COMMITS, phase: P })
  if (simple.exception) return simple.exception

  const review = await reviewLoop({ scope, base, risk: slice.risk, P, expectations: slice.expectations, proof, known: [] })
  if (review.exception) return review.exception
  ledger.push(...review.ledger)
  done.push({ slice: slice.id, base, head, rounds: review.rounds, extraFiles: impl.r.extraFiles || [], open: review.open })
  say('done in ' + review.rounds + ' review round(s), head ' + short(head))
}

// ---- milestone end: one review of the whole, then the run check on the final head ----
where = 'milestone end'
current = {}
about = 'about/milestone.md'
const P = 'Milestone end'
const whole = { risk: SLICES.some(s => s.risk), P, expectations: SLICES.flatMap(s => s.expectations), proof: allProof }

const milestone = await reviewLoop({ ...whole, scope: 'milestone', base: settings.baseSha, known: ledger })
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
return { status: 'complete', done, head, runCheck, milestone: { rounds: milestone.rounds, open: milestone.open }, facts, decisions }
