// ABOUTME: Tests the orchestrator's bookkeeping: rulings.md, the files made from it, and the status and report of a run.
// ABOUTME: The round trip runs the prepared workflow.js with stubbed agents and a journal shaped like the real one.

import { afterEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { causes, compile, findingsOf, parseRulings, prepare, report, status, withSettings } from './conveyor';
import { slicesOf, stepsOf } from './journal';

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'conveyor-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const slice = (id: string) => ({
  id, title: `Title ${id}`, planExcerpt: `do ${id}`, draft: false,
  commits: [{ files: [`${id}.ts`], message: `feat: ${id}` }],
  expectations: [{ id: `${id}-E1`, text: `${id} works.` }],
});
const SETTINGS = { title: "M6 · it's $& here", baseSha: 'base0', checkCommand: 'make check', reviewers: [{ name: 'senior', agent: 'a:senior' }, { name: 'test', agent: 'a:test' }], slices: [slice('s1'), slice('s2')] };

function workspace(settings: Record<string, any> = SETTINGS, rulings = '') {
  const ws = join(tempDir(), 'm6');
  mkdirSync(ws);
  writeFileSync(join(ws, 'settings.json'), JSON.stringify(settings));
  writeFileSync(join(ws, 'plan.md'), '# The plan\n');
  if (rulings) writeFileSync(join(ws, 'rulings.md'), rulings);
  return ws;
}
const ruling = (id: string, lines: string[] = [], door = 'two-way', by = 'orchestrator') =>
  [`## ${id} · ${door} · ${by}`, `Ruling: do ${id}.`, 'Reason: because.', ...(lines.some((l) => l.startsWith('Blocks')) && !lines.some((l) => l.startsWith('Cause')) ? ['Cause: some cause'] : []), ...lines, ''].join('\n');
const parsed = (...texts: string[]) => {
  const { rulings, problems } = parseRulings(texts.join('\n'), ['s1', 's2']);
  expect(problems).toEqual([]);
  return rulings;
};
const problemsOf = (...texts: string[]) => parseRulings(texts.join('\n'), ['s1', 's2']).problems.join('\n');

describe('rulings.md', () => {
  test('every field is read, and a text can go on over several lines', () => {
    const [r] = parsed('# Rulings\n\nWords before the first one are left alone.\n',
      '## R1 · one-way · user\nQuestion: Which?\nRuling: This\n  and that.\nReason: Expect failure.\nApplies: slice s1, s2\nBlocks: slice s1:r1 · senior:a, b · c\nAnswers: design:s1:d1\nCause: No limit was asked for\nCheck: old cause · a lint rule · x\n');
    expect(r).toEqual({
      id: 'R1', door: 'one-way', by: 'user', question: 'Which?', ruling: 'This and that.', reason: 'Expect failure.', applies: ['s1', 's2'], replaces: [], architect: [], full: [],
      findings: [{ round: 'slice s1:r1', id: 'senior:a, b · c', blocks: true }], answers: ['design:s1:d1'],
      cause: 'No limit was asked for', checks: [{ cause: 'old cause', by: 'a lint rule · x' }],
    });
  });

  test('says everything that is wrong at once', () => {
    const problems = problemsOf(
      '## R1 two-way\n', ruling('R2'), ruling('R2'), ruling('R3', ['Applies: s9']), ruling('R4', ['Replaces: R99']),
      ruling('R5', ['Waits: senior:x']), '## R6 · two-way · orchestrator\nRuling: yes.\n', ruling('R7', [], 'one-way'),
      '## R8 · two-way · user\nRuling: yes.\nReason: x.\nBlocks: slice s1:r1 · senior:a\n', ruling('R9', ['Check: a lint rule']));
    for (const part of ['R8 blocks a finding, so it needs a Cause', 'R9: "Check: a lint rule" needs', 'not a ruling heading', 'R2 is used twice', 'R3 applies to "s9"', 'R4 replaces R99', 'R5: "Waits: senior:x"', 'R6 needs a Ruling and a Reason', 'R7 is a one-way door'])
      expect(problems).toContain(part);
  });

  test('the last ruling on a finding wins, and a replaced ruling keeps what its replacement does not name', () => {
    const got = compile(parsed(
      ruling('R1', ['Waits: slice s1:r1 · senior:a', 'Waits: slice s1:r1 · senior:b', 'Answers: implement:s1', 'Answers: design:s1:d1']),
      ruling('R2', ['Replaces: R1', 'Blocks: slice s1:r1 · senior:b', 'Answers: implement:s1'])));
    expect(got.rulings).toEqual({ 'slice s1:r1': { 'senior:a': { blocks: false, ruling: 'R1' }, 'senior:b': { blocks: true, ruling: 'R2' } } });
    expect(got.answers).toEqual({ 'design:s1:d1': ['R1: do R1. Reason: because.'], 'implement:s1': ['R2: do R2. Reason: because.'] });
  });
});

describe('what a ruling asks for besides a fix', () => {
  test('the architect and a full review are asked for by round', () => {
    const rulings = parsed(ruling('R1', ['Blocks: slice s1:r1 · senior:a', 'Architect: slice s1:r1', 'Full review: slice s1:r1']), ruling('R2', ['Architect: milestone:r2']));
    expect(compile(rulings).rounds).toEqual({ 'slice s1:r1': { architect: true, full: true }, 'milestone:r2': { architect: true } });
  });

  test('a round that cannot exist is a problem, in every field that names one', () => {
    for (const line of ['Architect: slice s1', 'Full review: s1:r1', 'Architect: slice s9:r1', 'Blocks: s1:r1 · senior:a'])
      expect(problemsOf(ruling('R1', [line]))).toContain('names no round');
  });
});

describe('causes', () => {
  // Milestones are told apart by age, so each folder is made in turn.
  const milestones = async (...rulings: string[]) => {
    const root = tempDir();
    for (const [i, text] of rulings.entries()) {
      mkdirSync(join(root, `m${9 - i}`));
      writeFileSync(join(root, `m${9 - i}`, 'rulings.md'), text);
      await Bun.sleep(5);
    }
    return causes(join(root, 'not made yet'));
  };
  const blocked = (id: string, cause: string, more: string[] = []) => ruling(id, [`Cause: ${cause}`, 'Blocks: slice s1:r1 · senior:a', ...more]);

  test('one that came up in two rulings needs a check, whichever milestones they are in', async () => {
    const got = await milestones(blocked('R1', 'No limit asked for') + blocked('R2', 'Other'), blocked('R1', 'no limit  asked for'));
    expect(got).toEqual({ repeated: ['- No limit asked for (m9 R1, m8 R1)'], once: ['- Other (m9 R2)'] });
  });

  test('a check settles it, until it comes up again after the check', async () => {
    const twice = blocked('R1', 'A') + blocked('R2', 'A'), check = ruling('R3', ['Check: A · lint rule no-a']);
    expect(await milestones(twice, check)).toEqual({ repeated: [], once: [] });
    expect(await milestones(twice + check, blocked('R1', 'A'))).toEqual({ repeated: ['- A (m8 R1). Got past its check: lint rule no-a'], once: [] });
  });

  test('a ruling that was replaced, or that blocks nothing, does not count', async () => {
    const got = await milestones(blocked('R1', 'A') + blocked('R2', 'A', ['Replaces: R1']) + ruling('R3', ['Cause: A', 'Waits: slice s1:r1 · senior:b']));
    expect(got).toEqual({ repeated: [], once: ['- A (m9 R2)'] });
  });
});

describe('prepare', () => {
  const settingsIn = (ws: string) => JSON.parse(/^const settings = (\{.*\})$/m.exec(readFileSync(join(ws, 'workflow.js'), 'utf8'))![1]);

  test('puts the settings and the title into a new copy, with characters a replace could trip over', () => {
    const ws = workspace();
    prepare(ws);
    const source = readFileSync(join(ws, 'workflow.js'), 'utf8');
    expect(source).toContain(`name: ${JSON.stringify(SETTINGS.title)},`);
    expect(settingsIn(ws)).toMatchObject({ workspace: ws, baseSha: 'base0', slices: SETTINGS.slices, rulings: {}, answers: {} });
    expect(withSettings(source, { a: '$1 $&' })).toContain('const settings = {"a":"$1 $&"}');
  });

  test('a later prepare changes only the settings in the copy', () => {
    const ws = workspace();
    prepare(ws);
    const file = join(ws, 'workflow.js');
    writeFileSync(file, readFileSync(file, 'utf8') + '// kept\n');
    const before = readFileSync(file, 'utf8');
    writeFileSync(join(ws, 'rulings.md'), ruling('R1', ['Answers: implement:s1']));
    prepare(ws);
    const rest = (t: string) => t.replace(/^const settings = .*$/m, '');
    expect(rest(readFileSync(file, 'utf8'))).toBe(rest(before));
    expect(settingsIn(ws).answers).toEqual({ 'implement:s1': ['R1: do R1. Reason: because.'] });
  });

  test('a slice is told the rulings in force that name it or name no slice, and the milestone all of them', () => {
    const ws = workspace(SETTINGS, [ruling('R1', ['Applies: s1']), ruling('R2'), ruling('R3', ['Applies: s2']), ruling('R4', ['Applies: s1', 'Replaces: R1'])].join('\n'));
    prepare(ws);
    const ids = (name: string) => [...readFileSync(join(ws, 'about', name), 'utf8').matchAll(/^- (R\d)/gm)].map((m) => m[1]);
    expect(ids('s1.md')).toEqual(['R2', 'R4']);
    expect(ids('s2.md')).toEqual(['R2', 'R3']);
    expect(ids('milestone.md')).toEqual(['R2', 'R3', 'R4']);
    expect(readFileSync(join(ws, 'about', 's1.md'), 'utf8')).toContain('do s1');
    expect(readFileSync(join(ws, 'about', 's1.md'), 'utf8')).toContain('- s1-E1: s1 works.');
    expect(readFileSync(join(ws, 'about', 'milestone.md'), 'utf8')).toStartWith('# The plan');
  });

  test('writes nothing when something is wrong', () => {
    const ws = workspace(SETTINGS, ruling('R1', ['Applies: s9']));
    expect(() => prepare(ws)).toThrow('R1 applies to "s9"');
    expect(() => readFileSync(join(ws, 'workflow.js'))).toThrow();
    expect(() => prepare(workspace({ ...SETTINGS, slices: [slice('../x')] }))).toThrow("can't name a file");
    expect(() => prepare(workspace({ ...SETTINGS, answers: {} }))).toThrow('belong in rulings.md');
  });
});

const started = (label: string, n = 1) => ({ type: 'started', key: `${label}#${n}`, agentId: `${label}#${n}`, label });
const result = (label: string, value: any, n = 1) => ({ type: 'result', key: `${label}#${n}`, agentId: `${label}#${n}`, result: value });

describe('the journal', () => {
  test('a step that runs again after a resume puts its old record and all after it out of date', () => {
    const steps = stepsOf([
      { type: 'launched' }, started('implement:s1'), result('implement:s1', { shas: ['a'] }), started('simplify:slice s1'), result('simplify:slice s1', { shas: ['old'] }),
      started('implement:s2'), result('implement:s2', { shas: ['old2'] }),
      started('simplify:slice s1', 2),
    ], ['s1', 's2']);
    expect(steps.map((s) => [s.label, s.finished])).toEqual([['implement:s1', true], ['simplify:slice s1', false]]);
    expect(slicesOf(steps)).toEqual([{ id: 's1', shas: ['a'], done: false }]);
  });

  test('a slice put in before one that had started keeps its steps when that one starts again, and a slice taken out is gone', () => {
    const entries = [
      started('implement:s1'), result('implement:s1', { shas: ['a'] }), started('implement:s3'), result('implement:s3', { status: 'question' }),
      started('implement:s2'), result('implement:s2', { shas: ['b'] }), started('implement:s3', 2),
    ];
    const seen = (order: string[]) => stepsOf(entries, order).map((s) => [s.label, s.finished]);
    expect(seen(['s1', 's2', 's3'])).toEqual([['implement:s1', true], ['implement:s2', true], ['implement:s3', false]]);
    expect(seen(['s1', 's3'])).toEqual([['implement:s1', true], ['implement:s3', false]]);
  });

  test('a slice is done when the next slice or the milestone review starts', () => {
    const first = [started('draft:s1:d1'), started('implement:s1'), result('implement:s1', { shas: ['a', 'b'] }), started('review:test:slice s1:r1'), started('consult:slice s1:r1'), started('fix:slice s1:r1'), result('fix:slice s1:r1', { shas: ['c'] })];
    expect(slicesOf(stepsOf(first, ['s1', 's2']))).toEqual([{ id: 's1', shas: ['a', 'b', 'c'], done: false }]);
    expect(slicesOf(stepsOf([...first, started('draft:s2:d1')], ['s1', 's2'])).map((s) => s.done)).toEqual([true, false]);
    expect(slicesOf(stepsOf([...first, started('review:senior:milestone:r1')], ['s1', 's2'])).map((s) => s.done)).toEqual([true]);
  });
});

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

/** Runs a workspace's workflow.js with stubbed agents and writes the journal and transcripts a real run leaves. */
async function runPrepared(ws: string, dir: string, answer: (label: string) => any) {
  const source = readFileSync(join(ws, 'workflow.js'), 'utf8').replace(/^export const meta = \{[\s\S]*?^\};?$/m, '');
  const journal: any[] = [{ type: 'launched' }];
  const agent = async (_prompt: string, opts: any) => {
    const value = answer(opts.label);
    journal.push(started(opts.label), result(opts.label, value));
    const at = (s: number, output_tokens: number) => ({ type: 'assistant', timestamp: new Date(s * 1000).toISOString(), message: { id: 'm1', usage: { input_tokens: 5, output_tokens } } });
    writeFileSync(join(dir, `agent-${opts.label}#1.jsonl`), [at(0, 1), at(90, 7)].map((x) => JSON.stringify(x)).join('\n'));
    return value;
  };
  const parallel = (thunks: Array<() => Promise<any>>) => Promise.all(thunks.map((t) => t()));
  const got = await new AsyncFunction('agent', 'parallel', 'log', 'args', source)(agent, parallel, () => {}, undefined);
  writeFileSync(join(dir, 'journal.jsonl'), journal.map((x) => JSON.stringify(x)).join('\n') + '\n');
  return got;
}

describe('a run from start to report', () => {
  const finding = (id: string) => ({ id, summary: `problem ${id}`, file: `${id}.ts:1`, severity: 'high', evidence: 'saw it' });
  const answer = (label: string) => {
    if (label === 'review:senior:slice s1:r1') return { findings: [finding('a'), finding('a'), finding('b')], facts: ['Node is 26'] };
    if (label.startsWith('review:')) return { findings: [] };
    if (label.startsWith('simplify:')) return { status: 'committed', summary: 'ok', shas: [] };
    const id = label.split(':')[1];
    return { status: 'committed', summary: 'ok', shas: [`sha-${label}`], hookLog: 'ok', decisions: [`chose ${label}`], proof: [{ id: `${id}-E1`, how: `broke ${id}`, output: 'red' }] };
  };

  test('stops for rulings, status gives the lines to rule with, and with them the run completes', async () => {
    const ws = workspace(), dir = tempDir();
    prepare(ws);
    const stopped = await runPrepared(ws, dir, answer);
    expect(stopped.kind).toBe('needs-rulings');

    const now = status(ws, dir);
    expect(now).toContain('- s1: in progress, head sha-implement:s1');
    expect(now).toContain('- s2: not started');
    const lines = now.split('\n').filter((l) => l.startsWith('Waits: '));
    // The ids must be the ones the workflow asks about, a repeated one included.
    expect(lines.map((l) => l.split(' · ')[1])).toEqual(stopped.missing);

    writeFileSync(join(ws, 'rulings.md'), [ruling('R1', ['Cause: nobody asked', lines[0].replace('Waits', 'Blocks')]), ruling('R2', lines.slice(1)), ruling('R3', [], 'one-way', 'user')].join('\n'));
    prepare(ws);
    const done = await runPrepared(ws, dir, answer);
    expect(done.status).toBe('complete');
    expect(status(ws, dir)).not.toContain('need a ruling');

    const said = report(ws, dir);
    expect(said).toBe(`draft: ${join(ws, 'report-draft.md')}`);
    const text = readFileSync(join(ws, 'report-draft.md'), 'utf8');
    const part = (title: string) => text.split(`## ${title}`)[1].split('\n## ')[0];
    expect(part('Slice s1')).toContain('Commits: sha-implement:s1, sha-fix:slice s1:r1. Review rounds: 2.');
    expect(part('Slice s1')).toContain('- s1-E1: s1 works. Proof: broke s1');
    expect(part("The user's rulings")).toContain('R3');
    expect(part("The user's rulings")).not.toContain('R1');
    expect(part("The orchestrator's rulings")).toContain('R1');
    expect(part('Findings that blocked')).toContain('senior:a, slice s1:r1, R1');
    expect(part('Clean-up list')).toContain('senior:a-2, slice s1:r1, R2');
    expect(part('Clean-up list')).toContain('senior:b, slice s1:r1, R2');
    expect(part('Facts for the next milestone')).toContain('- Node is 26');
    expect(part('Time and tokens')).toContain('| implement:s1 | 1.5 | 7 | 5 |');
  });

  test('status remembers the run, so a session that lost its memory needs only the workspace', () => {
    const ws = workspace(), dir = tempDir();
    expect(() => status(ws)).toThrow('which run');
    expect(status(ws, dir)).toContain('- s1: not started');
    writeFileSync(join(dir, 'journal.jsonl'), JSON.stringify(started('implement:s1')));
    expect(status(ws)).toContain('Last step: implement:s1, running');
    expect(status(ws)).toContain(`Run: ${dir.split('/').at(-1)}, transcript dir ${dir}`);
    report(ws);
    expect(readFileSync(join(ws, 'report-draft.md'), 'utf8')).toContain('| implement:s1 |');
  });

  test('where findings wait, status names what a ruling can ask for, and says when a fix did not hold', () => {
    const ws = workspace(), dir = tempDir();
    const journal = (round: number) => writeFileSync(join(dir, 'journal.jsonl'),
      [started(`review:senior:slice s1:r${round}`), result(`review:senior:slice s1:r${round}`, { findings: [finding('a')] })].map((x) => JSON.stringify(x)).join('\n'));
    journal(1);
    expect(status(ws, dir)).toContain('Architect: slice s1:r1\nFull review: slice s1:r1');
    expect(status(ws, dir)).not.toContain('did not settle');
    journal(2);
    expect(status(ws, dir)).toContain('1 fix did not settle slice s1');
    writeFileSync(join(ws, 'rulings.md'), ruling('R1', ['Cause: nobody asked', 'Blocks: slice s1:r1 · senior:a']) + ruling('R2', ['Cause: nobody asked', 'Blocks: slice s1:r1 · test:b']));
    expect(status(ws, dir)).toContain('- nobody asked (m6 R1, m6 R2)');
    report(ws, dir);
    expect(readFileSync(join(ws, 'report-draft.md'), 'utf8')).toContain('## Causes that need a check\n\n- nobody asked (m6 R1, m6 R2)');
  });

  test('a question shows with its label until a ruling answers it', () => {
    const ws = workspace(), dir = tempDir();
    writeFileSync(join(dir, 'journal.jsonl'), [started('implement:s1'), result('implement:s1', { status: 'question', summary: 'unsure', questions: ['Which one?'] })].map((x) => JSON.stringify(x)).join('\n'));
    expect(status(ws, dir)).toContain('- question: unsure Which one?\nAnswers: implement:s1');
    writeFileSync(join(ws, 'rulings.md'), ruling('R1', ['Answers: implement:s1']));
    expect(status(ws, dir)).not.toContain('Answers:');
  });

  test('an expectation without proof stands out', () => {
    const ws = workspace(), dir = tempDir();
    const blank = { shas: [], proof: [{ id: 's1-E1', how: 'trust me', output: ' ' }] };
    writeFileSync(join(dir, 'journal.jsonl'), [started('implement:s1'), result('implement:s1', blank)].map((x) => JSON.stringify(x)).join('\n'));
    report(ws, dir);
    expect(readFileSync(join(ws, 'report-draft.md'), 'utf8')).toContain('- s1-E1: s1 works. Proof: NONE');
  });
});
