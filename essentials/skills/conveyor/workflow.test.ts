// ABOUTME: Tests the conveyor workflow script's control flow by running its body with a stubbed agent() and recording calls.
// ABOUTME: Covers drafts, proof, reviews, rulings, the two-fix limit, the architect in a fix, the milestone end, and resume.

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';

const SOURCE = readFileSync(join(import.meta.dir, 'workflow.js'), 'utf8');

const META = /^export const meta = \{[\s\S]*?^\};?$/m;

/** The script body without its `export const meta = {…}` block (a pure literal closed by `}` alone on a line). */
function body(): string {
  const m = SOURCE.match(META);
  if (!m) throw new Error('meta block not found');
  const rest = SOURCE.replace(META, '');
  // A meta block closed some other way would let the match run into the body.
  if (!rest.includes('const WS = settings.workspace')) throw new Error('meta strip cut into the script body');
  return rest;
}

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

interface Call {
  label: string;
  prompt: string;
  opts: Record<string, any>;
}

type Responder = (call: Call, nth: number) => any;

/**
 * Runs the workflow with responders keyed by label prefix (longest prefix
 * wins). Each responder gets the call and how many earlier calls matched the
 * same prefix, so a test can script round-by-round answers.
 */
async function run(args: Record<string, any>, responders: Record<string, Responder>) {
  shaN = 0;
  const calls: Call[] = [];
  const counts: Record<string, number> = {};
  const agent = async (prompt: string, opts: Record<string, any> = {}) => {
    const call = { label: opts.label ?? '', prompt, opts };
    calls.push(call);
    // The real runtime caps a run at 1000 agents; stubbed agents resolve
    // synchronously, so without a cap a runaway loop would hang the suite.
    if (calls.length > 1000) throw new Error('agent cap exceeded: runaway loop');
    const prefix = Object.keys(responders)
      .filter((p) => call.label.startsWith(p))
      .sort((a, b) => b.length - a.length)[0];
    if (!prefix) throw new Error(`no responder for ${call.label}`);
    const nth = counts[prefix] ?? 0;
    counts[prefix] = nth + 1;
    return responders[prefix](call, nth);
  };
  const parallel = (thunks: Array<() => Promise<any>>) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const fn = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', body());
  const logs: string[] = [];
  const result = await fn(agent, parallel, undefined, () => {}, (m: string) => logs.push(m), args);
  return { result, calls, logs, labels: calls.map((c) => c.label) };
}

const REVIEWERS = [
  { name: 'senior', agent: 'essentials:senior-engineer-reviewer' },
  { name: 'test', agent: 'essentials:test-reviewer' },
];
const SLICE = (id: string, over: Record<string, any> = {}) => ({
  id,
  planExcerpt: `do ${id}`,
  commits: [{ files: [`${id}.ts`], message: `feat: ${id}` }],
  expectations: [{ id: `${id}-E1`, text: `${id} works` }],
  ...over,
});
const ARGS = (over: Record<string, any> = {}) => ({
  workspace: '/repo/.conveyor/m1',
  repo: '/repo',
  baseSha: 'base0',
  slices: [SLICE('s1')],
  checkCommand: 'make check',
  reviewers: REVIEWERS,
  ...over,
});

let shaN = 0;
const committed = (extra: Record<string, any> = {}) => ({
  status: 'committed',
  shas: [`sha${++shaN}`],
  hookLog: 'hook: ok',
  summary: 'done',
  ...extra,
});
const proofOf = (...ids: string[]) => ids.map((id) => ({ id, how: 'broke the code', output: `red ${id}` }));
const implemented = (c: Call) => committed({ proof: proofOf(`${c.label.split(':')[1]}-E1`) });
const clean = { findings: [], resolved: ['x', 'y', 'z', 'a', 'b'] }; // in a first review nobody looks at resolved
const found = (...ids: string[]) => ({
  findings: ids.map((id) => ({ id, summary: `problem ${id}`, file: `${id}.ts`, severity: 'high', evidence: `saw ${id}` })),
});
const once = (first: any, later: any = clean): Responder => (_c, n) => (n === 0 ? first : later);
const blocks = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { blocks: true, ruling: 'M1-R1' }]));
const waits = (...ids: string[]) => Object.fromEntries(ids.map((id) => [id, { blocks: false, ruling: 'M1-R2' }]));
const question = { status: 'question', questions: ['which?'], summary: 'unsure' };
const blocked = { status: 'blocked', summary: 'stuck', hookLog: 'red' };

const ok: Record<string, Responder> = {
  'draft:': () => ({ status: 'drafted', summary: 'drafted' }),
  'design:': () => ({ status: 'approve', summary: 'fits' }),
  'implement:': implemented,
  'prove:': () => committed({ shas: [] }),
  'review:': () => clean,
  'fix:': () => committed(),
  'simplify:': () => committed({ shas: [] }),
  'run-check:': () => ({ pass: true, tail: '' }),
};
const promptOf = (calls: Call[], label: string) => {
  const c = calls.find((x) => x.label === label);
  if (!c) throw new Error(`no call ${label}`);
  return c.prompt;
};

describe('the flow', () => {
  test('each slice: draft, design, implement, simplify, one review; then the milestone review and the run check last', async () => {
    const { result, labels } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], runCheck: 'rc' }), ok);
    expect(result.status).toBe('complete');
    const slice = (id: string) => [
      `draft:${id}:d1`, `design:${id}:d1`, `implement:${id}`, `simplify:slice ${id}`,
      `review:senior:slice ${id}:r1`, `review:test:slice ${id}:r1`,
    ];
    expect(labels).toEqual([
      ...slice('s1'), ...slice('s2'), 'review:senior:milestone:r1', 'review:test:milestone:r1', 'run-check:r1',
    ]);
    expect(result.done.map((d: any) => d.slice)).toEqual(['s1', 's2']);
  });

  test('every step is sent to the file of its slice, and the milestone end to its own', async () => {
    const { calls } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], rulings: { 'slice s1:r1': blocks('senior:x') } }), { ...ok, 'review:senior:slice': once(found('x')) });
    for (const c of calls) {
      const id = /[: ](s\d)(:|$)/.exec(c.label)?.[1] ?? 'milestone';
      expect(c.prompt).toContain(`about/${id}.md: what this is for`);
      expect(c.prompt).toContain('Nobody can answer you while you work');
    }
  });

  test('each step runs its own agent', async () => {
    const { calls } = await run(ARGS({ rulings: { 'slice s1:r1': blocks('senior:x') } }), { ...ok, 'review:senior:slice': once(found('x')) });
    const type = (label: string) => calls.find((c) => c.label === label)!.opts.agentType;
    expect(type('draft:s1:d1')).toBe('essentials:implementer');
    expect(type('design:s1:d1')).toBe('essentials:architect');
    expect(type('implement:s1')).toBe('essentials:implementer');
    expect(type('simplify:slice s1')).toBe('essentials:simplifier');
    expect(type('review:senior:slice s1:r1')).toBe('essentials:senior-engineer-reviewer');
    expect(type('review:test:slice s1:r1')).toBe('essentials:test-reviewer');
    expect(type('fix:slice s1:r1')).toBe('essentials:fixer');
  });

  test('reviewers get the whole slice range, its expectations, the proof and the last hook log', async () => {
    const { calls } = await run(ARGS(), {
      ...ok,
      'implement:': () => committed({ shas: ['a1', 'a2'], proof: proofOf('s1-E1') }),
      'simplify:': () => committed({ shas: ['simp'], hookLog: 'HOOK-SIMP' }),
    });
    const p = promptOf(calls, 'review:senior:slice s1:r1');
    for (const part of ['base0..simp', 's1 works', 'red s1-E1', 'HOOK-SIMP']) expect(p).toContain(part);
  });

  test('new commits without a hook log clear the old one', async () => {
    const { calls } = await run(ARGS(), { ...ok, 'simplify:': () => committed({ hookLog: undefined }) });
    expect(promptOf(calls, 'review:senior:slice s1:r1')).toContain('missing');
  });

  test('a reviewer with slices joins only those, and always the milestone review', async () => {
    const extra = { name: 'security', agent: 'essentials:security-reviewer', slices: ['s2'] };
    const slices = [SLICE('s1'), SLICE('s2')];
    const { calls, labels } = await run(ARGS({ slices, reviewers: [...REVIEWERS, extra] }), ok);
    expect(labels.filter((l) => l.startsWith('review:security:'))).toEqual(['review:security:slice s2:r1', 'review:security:milestone:r1']);
    expect(labels.filter((l) => l.startsWith('review:test:')).length).toBe(3);
    expect(calls.find((c) => c.label === 'review:security:slice s2:r1')!.opts.agentType).toBe('essentials:security-reviewer');
  });

  test('every reviewer of a round gets the same prompt: what is special about one is in its agent', async () => {
    const { calls } = await run(ARGS({ reviewers: [...REVIEWERS, { name: 'mine', agent: 'my-plugin:mine' }] }), ok);
    const prompts = calls.filter((c) => /^review:.*:slice s1:r1$/.test(c.label)).map((c) => c.prompt);
    expect(prompts.length).toBe(3);
    expect(new Set(prompts).size).toBe(1);
  });

  test('facts and decisions reach later prompts of the slice at their end', async () => {
    const { calls } = await run(ARGS(), {
      ...ok,
      'design:': () => ({ status: 'approve', summary: 's', facts: ['F1'] }),
      'implement:': (c) => ({ ...implemented(c), decisions: ['D1'] }),
    });
    expect(promptOf(calls, 'draft:s1:d1')).not.toContain('F1');
    expect(promptOf(calls, 'review:test:slice s1:r1').trimEnd().endsWith('- fact: F1\n- decision: D1')).toBe(true);
  });

  test('the next slice gets the decisions and what the builder learned, not the rest', async () => {
    const { calls, result } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')] }), {
      ...ok,
      'design:': () => ({ status: 'approve', summary: 's', facts: ['F-ARCHITECT'], decisions: ['D-ARCHITECT'] }),
      'implement:': (c) => ({ ...implemented(c), facts: ['F-BUILDER'] }),
      'review:senior:slice': () => ({ findings: [], facts: ['F-REVIEWER'] }),
    });
    for (const label of ['draft:s2:d1', 'review:senior:milestone:r1']) {
      const p = promptOf(calls, label);
      for (const kept of ['F-BUILDER', 'D-ARCHITECT']) expect([label, p.includes(kept)]).toEqual([label, true]);
      for (const left of label.startsWith('draft') ? ['F-ARCHITECT', 'F-REVIEWER'] : ['F-REVIEWER']) expect([label, left, p.includes(left)]).toEqual([label, left, false]);
    }
    expect(JSON.stringify(result)).not.toContain('F-BUILDER'); // the orchestrator reads them in the report
  });

  test('later reviewers get findings without their evidence, and the milestone gets proof without its output', async () => {
    const { calls } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], rulings: { 'slice s1:r1': { 'senior:x': { blocks: false, ruling: 'M1-R1' } } } }), {
      ...ok,
      'implement:': (c) => committed({ shas: [c.label], proof: [{ id: `${c.label.split(':')[1]}-E1`, how: 'BROKE-IT', output: 'LONG-OUTPUT' }] }),
      'review:senior:slice s1': () => ({ findings: [{ ...found('x').findings[0], summary: 'SUMMARY', evidence: 'LONG-EVIDENCE' }] }),
    });
    expect(promptOf(calls, 'review:senior:slice s1:r1')).toContain('LONG-OUTPUT');
    const p = promptOf(calls, 'review:senior:milestone:r1');
    for (const kept of ['SUMMARY', 'M1-R1', 'BROKE-IT']) expect(p).toContain(kept);
    for (const left of ['LONG-EVIDENCE', 'LONG-OUTPUT']) expect(p).not.toContain(left);
  });
});

describe('draft and design', () => {
  const redraft = { status: 'redraft', summary: 'no', direction: 'USE-THE-QUEUE' };

  test('a redraft gets the direction, and the second draft can be approved', async () => {
    const { labels, calls, result } = await run(ARGS(), { ...ok, 'design:': once(redraft, { status: 'approve', summary: 'y', direction: 'NOTE' }) });
    expect(labels.slice(0, 5)).toEqual(['draft:s1:d1', 'design:s1:d1', 'draft:s1:d2', 'design:s1:d2', 'implement:s1']);
    expect(promptOf(calls, 'draft:s1:d2')).toContain('USE-THE-QUEUE');
    expect(promptOf(calls, 'implement:s1')).toContain('NOTE');
    expect(result.status).toBe('complete');
  });

  test('a second redraft stops the run', async () => {
    const { result, labels } = await run(ARGS(), { ...ok, 'design:': () => redraft });
    expect(result).toMatchObject({ kind: 'design-unsettled', slice: 's1', direction: 'USE-THE-QUEUE', answerKey: 'draft:s1:d2' });
    expect(labels.at(-1)).toBe('design:s1:d2');
  });

  test('the architect sees what the draft reported', async () => {
    const { calls } = await run(ARGS(), { ...ok, 'draft:': () => ({ status: 'drafted', summary: 'CHOSE-A-TABLE' }) });
    expect(promptOf(calls, 'design:s1:d1')).toContain('CHOSE-A-TABLE');
  });

  test('draft: false skips both', async () => {
    const { labels, calls } = await run(ARGS({ slices: [SLICE('s1', { draft: false })] }), ok);
    expect(labels[0]).toBe('implement:s1');
    expect(promptOf(calls, 'implement:s1')).not.toContain('draft');
  });
});

describe('what the script checks itself', () => {
  const blocked1 = { 'slice s1:r1': { ...blocks('senior:x', 'senior:y') } };

  test('silence about a finding that blocked is not approval', async () => {
    const say = (resolved: string[], again: string[] = []) => run(ARGS({ rulings: blocked1 }), { ...ok, 'review:senior:slice': once(found('x', 'y'), { ...found(...again), resolved }) });
    expect((await say(['x'])).result).toMatchObject({ kind: 'unconfirmed', missing: ['senior:y'], answerKey: 'review:senior:slice s1:r2' });
    expect((await say(['x', 'senior:y'])).result.status).toBe('complete');
    expect((await say(['x'], ['y'])).result).toMatchObject({ kind: 'needs-rulings', missing: ['senior:y'] });
  });

  test('a builder that commits nothing stops the run', async () => {
    const { result, labels } = await run(ARGS(), { ...ok, 'implement:': (c) => ({ ...implemented(c), shas: [] }) });
    expect(result).toMatchObject({ kind: 'implementer-blocked', slice: 's1', answerKey: 'implement:s1' });
    expect(labels.at(-1)).toBe('implement:s1');
  });

  test('the first review sees the planned files and those the builder added', async () => {
    const { calls } = await run(ARGS(), { ...ok, 'implement:': (c) => ({ ...implemented(c), extraFiles: [{ file: 'EXTRA.ts', reason: 'why' }] }) });
    for (const part of ['s1.ts', 'EXTRA.ts']) expect(promptOf(calls, 'review:senior:slice s1:r1')).toContain(part);
  });

  test('one slice that everybody reviewed whole is not reviewed again; after a fix, or with a reviewer missing, it is', async () => {
    const again = async (over: Record<string, any>, responders = {}) => (await run(ARGS(over), { ...ok, ...responders })).labels.some((l) => l.includes(':milestone:'));
    expect(await again({})).toBe(false);
    expect(await again({ rulings: { 'slice s1:r1': blocks('senior:x') } }, { 'review:senior:slice': once(found('x')) })).toBe(true);
    expect(await again({ slices: [SLICE('s1'), SLICE('s2')] })).toBe(true);
    expect(await again({ slices: [SLICE('s1', { head: 'old' })] })).toBe(true);
    expect(await again({ reviewers: [...REVIEWERS, { name: 'security', agent: 'sec', slices: [] }] })).toBe(true);
  });

  test('a slice finished in an earlier run is not built again, and the next one starts from its head', async () => {
    const { calls, labels, result } = await run(ARGS({ slices: [SLICE('s1', { head: 'old1' }), SLICE('s2')] }), ok);
    expect(labels.some((l) => l.includes('s1'))).toBe(false);
    expect(promptOf(calls, 'review:senior:slice s2:r1')).toContain('old1..');
    expect(promptOf(calls, 'review:senior:milestone:r1')).toContain('base0..');
    expect(result.done.map((d: any) => [d.slice, d.base])).toEqual([['s1', 'base0'], ['s2', 'old1']]);
  });

  test('every prompt but the run check names the checkout to work in', async () => {
    const { calls } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], runCheck: 'rc' }), ok);
    for (const c of calls) if (!c.label.startsWith('run-check')) expect([c.label, c.prompt.includes('Checkout: /repo ')]).toEqual([c.label, true]);
  });
});

describe('proof', () => {
  const two = [SLICE('s1', { expectations: [{ id: 'E1', text: 'one' }, { id: 'E2', text: 'two' }] })];

  test('an expectation without proof goes back once, and only that one', async () => {
    const { result, labels, calls } = await run(ARGS({ slices: two }), {
      ...ok,
      'implement:': () => committed({ proof: proofOf('E1') }),
      'prove:': () => committed({ shas: [], proof: proofOf('E2') }),
    });
    expect(result.status).toBe('complete');
    expect(labels.indexOf('prove:s1')).toBe(labels.indexOf('implement:s1') + 1);
    expect(promptOf(calls, 'prove:s1')).toContain('"E2"');
    expect(promptOf(calls, 'prove:s1')).not.toContain('"E1"');
    expect(promptOf(calls, 'review:test:slice s1:r1')).toContain('red E2');
  });

  test('still without proof → stops before the review; empty output is no proof', async () => {
    const { result, labels } = await run(ARGS({ slices: two }), {
      ...ok,
      'implement:': () => committed({ proof: proofOf('E1') }),
      'prove:': () => committed({ shas: [], proof: [{ id: 'E2', how: 'x', output: ' ' }] }),
    });
    expect(result).toMatchObject({ kind: 'unproven-expectations', slice: 's1', answerKey: 'prove:s1', expectations: [{ id: 'E2' }] });
    expect(labels.at(-1)).toBe('prove:s1');
  });
});

describe('rulings', () => {
  const both = { ...ok, 'review:senior:slice': once(found('x', 'y')), 'review:test:slice': once(found('x')) };
  const ids = ['senior:x', 'senior:y', 'test:x'];

  test('findings stop the run and come back whole, each with an id of its own', async () => {
    const { result, labels } = await run(ARGS(), both);
    expect(result).toMatchObject({ kind: 'needs-rulings', slice: 's1', scope: 'slice s1', rulingsKey: 'slice s1:r1', missing: ids, unknown: [] });
    expect(result.findings.map((f: any) => f.id)).toEqual(ids);
    expect(result.findings[0]).toMatchObject({ severity: 'high', evidence: 'saw x' });
    expect(labels.some((l) => l.startsWith('fix:'))).toBe(false);
  });

  test('one reviewer giving an id twice loses neither finding', async () => {
    const { result } = await run(ARGS(), { ...ok, 'review:senior:': () => found('x', 'x') });
    expect(new Set(result.missing).size).toBe(2);
  });

  test('a finding left out of the rulings is refused', async () => {
    const { result } = await run(ARGS({ rulings: { 'slice s1:r1': blocks('senior:x', 'senior:y') } }), both);
    expect(result).toMatchObject({ kind: 'needs-rulings', missing: ['test:x'], unknown: [] });
  });

  test('a ruling on a finding the round did not return shows only while another is missing', async () => {
    const { result } = await run(ARGS({ rulings: { 'slice s1:r1': blocks('senior:x', 'senior:y', 'test:typo') } }), both);
    expect(result).toMatchObject({ kind: 'needs-rulings', missing: ['test:x'], unknown: ['test:typo'] });
    const rerun = await run(ARGS({ rulings: { 'slice s1:r1': waits(...ids, 'senior:gone') } }), both);
    expect(rerun.result.status).toBe('complete');
  });

  test('nothing blocks → no fix; the findings stay open with their rulings', async () => {
    const { result, labels } = await run(ARGS({ rulings: { 'slice s1:r1': waits(...ids) } }), both);
    expect(result.status).toBe('complete');
    expect(labels.some((l) => l.startsWith('fix:'))).toBe(false);
    expect(result.done[0].open.map((f: any) => [f.id, f.ruling])).toEqual(ids.map((id) => [id, 'M1-R2']));
  });

  test('the milestone reviewers see what was already ruled', async () => {
    const { calls } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], rulings: { 'slice s1:r1': waits(...ids), 'slice s2:r1': waits(...ids) } }), both);
    const p = promptOf(calls, 'review:senior:milestone:r1');
    expect(p).toContain('senior:y');
    expect(p).toContain('M1-R2');
    expect(promptOf(calls, 'review:senior:slice s1:r1')).not.toContain('M1-R2');
  });
});

describe('fix and confirm', () => {
  const first = { 'slice s1:r1': { ...blocks('senior:x'), ...waits('test:y') } };
  const mixed = { ...ok, 'review:senior:slice': once(found('x')), 'review:test:slice': once(found('y')) };

  test('only what blocks is fixed; only its reviewer confirms, on the fix commits, seeing every finding', async () => {
    const { calls, labels, result } = await run(ARGS({ rulings: first }), {
      ...mixed,
      'implement:': () => committed({ shas: ['impl'], proof: proofOf('s1-E1') }),
      'fix:': () => committed({ shas: ['fixed'], proof: proofOf('senior:x') }),
    });
    const fix = promptOf(calls, 'fix:slice s1:r1');
    expect(fix).toContain('senior:x');
    expect(fix).toContain('M1-R1');
    expect(fix).not.toContain('test:y');
    expect(labels.filter((l) => l.endsWith('slice s1:r2'))).toEqual(['review:senior:slice s1:r2']);
    const confirm = promptOf(calls, 'review:senior:slice s1:r2');
    for (const part of ['impl..fixed', 'senior:x', 'test:y', 'red senior:x']) expect(confirm).toContain(part);
    expect(confirm).not.toContain('base0..');
    expect(result.done[0]).toMatchObject({ rounds: 2, head: 'fixed' });
    expect(result.done[0].open.map((f: any) => f.id)).toEqual(['test:y']);
  });

  test('a new finding in a confirm round comes back for a ruling', async () => {
    const { result } = await run(ARGS({ rulings: first }), { ...mixed, 'review:senior:slice': once(found('x'), { ...found('new'), resolved: ['x'] }) });
    expect(result).toMatchObject({ kind: 'needs-rulings', rulingsKey: 'slice s1:r2', missing: ['senior:new'] });
  });

  test('a finding flagged again keeps its id', async () => {
    const { result } = await run(ARGS({ rulings: first }), { ...mixed, 'review:senior:slice': once(found('x'), found('senior:x')) });
    expect(result.missing).toEqual(['senior:x']);
  });

  test('the second fix is told to replace the approach; a third is never started', async () => {
    const rulings = { ...first, 'slice s1:r2': blocks('senior:x'), 'slice s1:r3': blocks('senior:x') };
    const { result, calls, labels } = await run(ARGS({ rulings }), { ...mixed, 'review:senior:slice': () => found('x') });
    expect(promptOf(calls, 'fix:slice s1:r1')).not.toContain('Replace the approach');
    expect(promptOf(calls, 'fix:slice s1:r2')).toContain('Replace the approach');
    expect(result).toMatchObject({ kind: 'fixes-exhausted', scope: 'slice s1', slice: 's1', findings: [{ id: 'senior:x' }] });
    expect(labels.at(-1)).toBe('review:senior:slice s1:r3');
  });

  test('a fixer that commits nothing stops the run', async () => {
    const { result } = await run(ARGS({ rulings: first }), { ...mixed, 'fix:': () => committed({ shas: [] }) });
    expect(result).toMatchObject({ kind: 'fixer-blocked', scope: 'slice s1' });
  });
});

describe('milestone end', () => {
  const red = { pass: false, tail: 'TAIL-RED' };

  test('the milestone review covers every commit and expectation, and its fixes come before the run check', async () => {
    const { calls, labels } = await run(
      ARGS({ slices: [SLICE('s1'), SLICE('s2')], runCheck: 'rc', rulings: { 'milestone:r1': blocks('senior:m') } }),
      { ...ok, 'review:senior:milestone': once(found('m'), { findings: [], resolved: ['m'] }), 'fix:': () => committed({ shas: ['last'] }) },
    );
    const p = promptOf(calls, 'review:senior:milestone:r1');
    for (const part of ['base0..', 's1 works', 's2 works']) expect(p).toContain(part);
    expect(labels.slice(-3)).toEqual(['fix:milestone:r1', 'review:senior:milestone:r2', 'run-check:r1']);
  });

  test('red → fix with the tail → green → the fix is reviewed; no new commits, so that check stands', async () => {
    const { result, calls, labels } = await run(ARGS({ runCheck: "a && echo 'ok'" }), { ...ok, 'run-check:': once(red, { pass: true, tail: '' }) });
    expect(result.status).toBe('complete');
    expect(labels.slice(labels.indexOf('run-check:r1'))).toEqual([
      'run-check:r1', 'fix:run-check:r1', 'run-check:r2', 'review:senior:run-check fixes 1:r1', 'review:test:run-check fixes 1:r1',
    ]);
    expect(promptOf(calls, 'fix:run-check:r1')).toContain('TAIL-RED');
    expect(promptOf(calls, 'run-check:r1')).toContain(`rtk proxy sh -c 'a && echo '\\''ok'\\'''`);
    expect(promptOf(calls, 'run-check:r1')).toContain('at least every 4 minutes');
    expect(calls.find((c) => c.label === 'run-check:r1')!.opts.model).toBe('haiku');
  });

  test('commits made by that review are checked again, so the last check is on the final head', async () => {
    const { result, labels } = await run(ARGS({ runCheck: 'rc', rulings: { 'run-check fixes 1:r1': blocks('senior:z') } }), {
      ...ok,
      'run-check:': once(red, { pass: true, tail: '' }),
      'review:senior:run-check': once(found('z')),
    });
    expect(result.status).toBe('complete');
    expect(labels.slice(-3)).toEqual(['fix:run-check fixes 1:r1', 'review:senior:run-check fixes 1:r2', 'run-check:r3']);
  });

  test('red after two fixes → fixes-exhausted; the second was told to replace the approach', async () => {
    const { result, calls, labels } = await run(ARGS({ runCheck: 'rc' }), { ...ok, 'run-check:': () => red });
    expect(result).toMatchObject({ kind: 'fixes-exhausted', scope: 'run-check', tail: 'TAIL-RED' });
    expect(promptOf(calls, 'fix:run-check:r2')).toContain('Replace the approach');
    expect(labels.at(-1)).toBe('run-check:r3');
  });
});

describe('exceptions', () => {
  const finding = { 'review:senior:slice': () => found('x') };
  const rulings = { 'slice s1:r1': blocks('senior:x') };
  const red = { 'run-check:': () => ({ pass: false, tail: 't' }) };
  const cases: Array<[string, Record<string, any>, Record<string, Responder>, Record<string, any>, string]> = [
    ['draft question', {}, { 'draft:': () => question }, { kind: 'question', slice: 's1', answerKey: 'draft:s1:d1', questions: ['which?'] }, 'draft:s1:d1'],
    ['draft null', {}, { 'draft:': () => null }, { kind: 'implementer-null' }, 'draft:s1:d1'],
    ['architect question', {}, { 'design:': () => question }, { kind: 'question', answerKey: 'design:s1:d1' }, 'design:s1:d1'],
    ['architect null', {}, { 'design:': () => null }, { kind: 'architect-null' }, 'design:s1:d1'],
    ['implementer question', {}, { 'implement:': () => question }, { kind: 'question', answerKey: 'implement:s1' }, 'implement:s1'],
    ['implementer blocked', {}, { 'implement:': () => blocked }, { kind: 'implementer-blocked', hookLog: 'red' }, 'implement:s1'],
    ['simplify null', {}, { 'simplify:': () => null }, { kind: 'simplify-null', slice: 's1' }, 'simplify:slice s1'],
    ['simplify blocked', {}, { 'simplify:': () => blocked }, { kind: 'simplify-blocked', slice: 's1' }, 'simplify:slice s1'],
    ['one reviewer null', {}, { 'review:test:': () => null }, { kind: 'reviewers-null', slice: 's1', missing: ['test'] }, 'review:test:slice s1:r1'],
    ['fixer null', { rulings }, { ...finding, 'fix:': () => null }, { kind: 'fixer-null', slice: 's1', scope: 'slice s1' }, 'fix:slice s1:r1'],
    ['fixer question', { rulings }, { ...finding, 'fix:': () => question }, { kind: 'question', answerKey: 'fix:slice s1:r1' }, 'fix:slice s1:r1'],
    ['run check null', { runCheck: 'rc' }, { 'run-check:': () => null }, { kind: 'run-check-null' }, 'run-check:r1'],
    ['run-check fixer blocked', { runCheck: 'rc' }, { ...red, 'fix:': () => blocked }, { kind: 'fixer-blocked', scope: 'run-check' }, 'fix:run-check:r1'],
  ];
  for (const [name, over, responders, expected, last] of cases) {
    test(`${name} → ${expected.kind}, and nothing runs after it`, async () => {
      const { result, labels } = await run(ARGS(over), { ...ok, ...responders });
      expect(result).toMatchObject({ status: 'exception', ...expected });
      expect(labels.at(-1)).toBe(last);
    });
  }

  test('an exception carries the finished slices and the head', async () => {
    const { result } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')] }), {
      ...ok,
      'implement:s1': () => committed({ shas: ['h1'], proof: proofOf('s1-E1') }),
      'implement:s2': () => blocked,
    });
    expect(result).toMatchObject({ slice: 's2', head: 'h1', done: [{ slice: 's1', base: 'base0', head: 'h1', rounds: 1 }] });
  });
});

describe('resume', () => {
  const responders = { ...ok, 'review:senior:slice': once(found('x'), found('x')) };
  const same = (a: Call[], b: Call[], n: number) => expect(b.slice(0, n).map((c) => [c.prompt, c.opts])).toEqual(a.slice(0, n).map((c) => [c.prompt, c.opts]));

  test('rulings change no call made before the stop', async () => {
    const stopped = await run(ARGS(), responders);
    const resumed = await run(ARGS({ rulings: { 'slice s1:r1': blocks('senior:x') } }), responders);
    same(stopped.calls, resumed.calls, stopped.calls.length);
    expect(resumed.labels[stopped.calls.length]).toBe('fix:slice s1:r1');
    const again = await run(ARGS({ rulings: { 'slice s1:r1': blocks('senior:x'), 'slice s1:r2': waits('senior:x') } }), responders);
    same(resumed.calls, again.calls, resumed.calls.length);
  });

  test('an answer rides at the end of the asking prompt only', async () => {
    const before = await run(ARGS(), ok);
    const after = await run(ARGS({ answers: { 'implement:s1': ['use v2'] } }), ok);
    const i = after.labels.indexOf('implement:s1');
    same(before.calls, after.calls, i);
    expect(after.calls[i].prompt.trimEnd().endsWith('- use v2')).toBe(true);
    expect(after.calls.filter((c) => c.prompt.includes('use v2'))).toHaveLength(1);
  });

  test('what changes between runs comes after what stays the same', async () => {
    const { calls } = await run(ARGS({ slices: [SLICE('s1'), SLICE('s2')], standards: 'NOTES', answers: { 'review:senior:milestone:r1': ['ANSWER'] }, rulings: { 'slice s1:r1': waits('senior:x') } }), {
      ...ok,
      'implement:': (c) => ({ ...implemented(c), facts: ['FACT'] }),
      'review:senior:slice s1': () => found('x'),
    });
    const p = promptOf(calls, 'review:senior:milestone:r1');
    const at = ['NOTES', 'Workspace: ', 'Full depth', 's1 works', 'M1-R2', 'FACT', 'ANSWER'].map((part) => p.indexOf(part));
    expect(at[0]).toBe(0);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  test('answers reach a reviewer and the run check', async () => {
    const { calls } = await run(ARGS({ runCheck: 'rc', answers: { 'review:senior:slice s1:r1': ['A1'], 'run-check:r1': ['A2'] } }), ok);
    expect(promptOf(calls, 'review:senior:slice s1:r1')).toContain('A1');
    expect(promptOf(calls, 'review:test:slice s1:r1')).not.toContain('A1');
    expect(promptOf(calls, 'run-check:r1')).toContain('A2');
  });
});

describe('what a ruling can ask for besides a fix', () => {
  const K = 'slice s1:r1';
  const again = { ...ok, 'review:senior:slice': once(found('x')) };

  test('the architect looks at the findings together before the fix, and the fixer gets its direction', async () => {
    const { calls, labels, result } = await run(ARGS({ rulings: { [K]: blocks('senior:x') }, rounds: { [K]: { architect: true } } }),
      { ...again, 'consult:': () => ({ status: 'redraft', summary: 's', direction: 'ONE-LIST' }) });
    expect(result.status).toBe('complete');
    expect(labels.slice(labels.indexOf(`review:test:${K}`) + 1).slice(0, 2)).toEqual([`consult:${K}`, `fix:${K}`]);
    const consult = calls.find((c) => c.label === `consult:${K}`)!;
    expect(consult.opts.agentType).toBe('essentials:architect');
    expect(consult.prompt).toContain('problem x');
    expect(consult.prompt).toContain('s1 works');
    expect(promptOf(calls, `fix:${K}`)).toContain('ONE-LIST');
  });

  test('without asking for it there is no architect in a fix, and its question stops the run', async () => {
    const plain = await run(ARGS({ rulings: { [K]: blocks('senior:x') } }), again);
    expect(plain.labels.some((l) => l.startsWith('consult:'))).toBe(false);
    const { result } = await run(ARGS({ rulings: { [K]: blocks('senior:x') }, rounds: { [K]: { architect: true } } }), { ...again, 'consult:': () => question });
    expect(result).toMatchObject({ kind: 'question', answerKey: `consult:${K}` });
  });

  test('after two fixes that did not hold, only a look by the architect allows a third', async () => {
    const rulings = Object.fromEntries([1, 2, 3].map((n) => [`slice s1:r${n}`, blocks('senior:x')]));
    const thrice = { ...ok, 'review:senior:slice': (_c: Call, n: number) => (n < 3 ? found('x') : clean), 'consult:': () => ({ status: 'approve', summary: 'the cause is Y' }) };
    expect((await run(ARGS({ rulings }), thrice)).result.kind).toBe('fixes-exhausted');
    const { result, calls } = await run(ARGS({ rulings, rounds: { 'slice s1:r3': { architect: true } } }), thrice);
    expect(result.status).toBe('complete');
    expect(promptOf(calls, 'fix:slice s1:r3')).toContain('the cause is Y');
  });

  test('a full review after a fix asks every reviewer about the whole slice again', async () => {
    const args = ARGS({ reviewers: [...REVIEWERS, { name: 'security', agent: 'x', slices: ['s1'] }], rulings: { [K]: blocks('senior:x') }, rounds: { [K]: { full: true } } });
    const { calls, labels } = await run(args, again);
    expect(labels.filter((l) => l.endsWith('slice s1:r2'))).toEqual(['senior', 'test', 'security'].map((k) => `review:${k}:slice s1:r2`));
    expect(promptOf(calls, 'review:test:slice s1:r2')).toMatch(/base0\.\.sha\d/);
    expect(promptOf(calls, 'review:test:slice s1:r2')).toContain('Full depth');
    const delta = await run({ ...args, rounds: {} }, again);
    expect(delta.labels.filter((l) => l.endsWith('slice s1:r2'))).toEqual(['review:senior:slice s1:r2']);
  });
});

describe('a reviewer of your own', () => {
  test('runs under its name with its agent, beside the others', async () => {
    const { calls } = await run(ARGS({ reviewers: [REVIEWERS[1], { name: 'a11y', agent: 'my-plugin:a11y-reviewer' }] }), ok);
    expect(calls.find((c) => c.label === 'review:a11y:slice s1:r1')!.opts.agentType).toBe('my-plugin:a11y-reviewer');
  });
});

describe('invalid args', () => {
  const cases: Array<[string, Record<string, any>, string]> = [
    ['no reviewers', { reviewers: [] }, 'reviewer'],
    ['a reviewer that is only a name', { reviewers: ['senior'] }, 'reviewers must'],
    ['a reviewer for a slice that does not exist', { reviewers: [...REVIEWERS, { name: 'x', agent: 'x', slices: ['s9'] }] }, 's9'],
    ['a slice that nobody reviews', { reviewers: [{ name: 'x', agent: 'x', slices: [] }] }, 's1 has no reviewer'],
    ['no slices', { slices: undefined }, 'slices'],
    ['no expectations', { slices: [SLICE('s1', { expectations: undefined })] }, 's1 needs expectations'],
    ['empty expectations', { slices: [SLICE('s1', { expectations: [] })] }, 's1 needs expectations'],
    ['an expectation without text', { slices: [SLICE('s1', { expectations: [{ id: 'E1' }] })] }, 's1 needs expectations'],
    ['an expectation id used twice', { slices: [SLICE('s1'), SLICE('s2', { expectations: [{ id: 's1-E1', text: 't' }] })] }, 's1-E1'],
    ['an answer that is not a list', { answers: { 'implement:s1': 'x' } }, 'answers'],
    ['a ruling without an id', { rulings: { 'slice s1:r1': { x: { blocks: true } } } }, 'rulings'],
    ['a ruling without a decision', { rulings: { 'slice s1:r1': { x: { ruling: 'M1-R1' } } } }, 'rulings'],
    ['a reviewer without an agent', { reviewers: [{ name: 'a11y' }] }, 'reviewers must'],
    ['two reviewers of one name', { reviewers: [...REVIEWERS, { name: 'test', agent: 'x' }] }, 'used twice'],
  ];
  for (const [name, over, problem] of cases) {
    test(`${name} is refused before anything runs`, async () => {
      const { result, labels } = await run(ARGS(over), ok);
      expect(result).toMatchObject({ status: 'exception', kind: 'invalid-args' });
      expect(result.problems.join('\n')).toContain(problem);
      expect(labels).toEqual([]);
    });
  }
});

describe('meta', () => {
  const nameOf = (source: string) => new Function(`return (${source.match(META)![0].replace(/^export const meta = /, '').replace(/;$/, '')})`)().name;

  test('is a literal whose name the seed can replace', () => {
    expect(nameOf(SOURCE)).toBe('conveyor-run');
    expect(nameOf(SOURCE.replace("name: 'conveyor-run',", "name: 'm7 · auth',"))).toBe('m7 · auth');
    expect(body()).toContain("return { status: 'complete'");
  });
});

describe('live status', () => {
  test('a phase is named by the slice title, else by its first commit without the prefix', async () => {
    const scoped = SLICE('s2', { commits: [{ files: ['a.ts'], message: 'feat(auth)!: add refresh\n\nbody' }] });
    const { calls } = await run(ARGS({ slices: [SLICE('s1', { title: 'token check' }), scoped], runCheck: 'rc' }), ok);
    const phase = (label: string) => calls.find((c) => c.label === label)!.opts.phase;
    expect(phase('implement:s1')).toBe('Slice s1 · token check');
    expect(phase('implement:s2')).toBe('Slice s2 · add refresh');
    expect(phase('run-check:r1')).toBe('Milestone end');
  });

  test('the last line says where the run stopped and which key resumes it', async () => {
    const asked = await run(ARGS(), { ...ok, 'implement:': () => question });
    expect(asked.logs.at(-1)).toBe('s1 (1/1) · stopped: question (answer key implement:s1)');
    const ruled = await run(ARGS(), { ...ok, 'review:senior:': () => found('x') });
    expect(ruled.logs.at(-1)).toBe('s1 (1/1) · stopped: needs-rulings (rulings key slice s1:r1)');
    expect((await run(ARGS(), ok)).logs.at(-1)).toMatch(/^milestone end · complete: 1 slice\(s\), head /);
  });
});

describe('schemas', () => {
  test('every schema has type object and requires only what it names', async () => {
    const { calls } = await run(ARGS({ runCheck: 'x' }), ok);
    const check = (s: any): void => {
      expect(s.type).toBe('object');
      for (const r of s.required ?? []) expect(Object.keys(s.properties)).toContain(r);
      for (const p of Object.values<any>(s.properties)) if (p.items?.type === 'object') check(p.items);
    };
    const schemas = new Set(calls.map((c) => c.opts.schema));
    schemas.forEach(check);
    expect(schemas.size).toBe(5); // draft, design, commit, findings, run check
  });
});
