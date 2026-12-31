// ABOUTME: Tests the look back at a run: what is counted from its journal and transcripts, and what earlier milestones pass on.
// ABOUTME: Each test builds a .conveyor folder with real files; nothing is stubbed.

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { improvementsIn, measure, retro } from './retro';

let root: string;
beforeEach(() => (root = mkdtempSync(join(tmpdir(), 'retro-'))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** A milestone's workspace. Steps: label, the minutes it started and ended, and its result. */
type Ran = [label: string, from: number, to: number, result?: any];
async function milestone(name: string, steps: Ran[] = [], rulings = '') {
  const ws = join(root, name), dir = join(root, `${name}-run`);
  mkdirSync(ws);
  mkdirSync(dir);
  writeFileSync(join(ws, 'settings.json'), JSON.stringify({ slices: [{ id: 's1' }, { id: 's2' }] }));
  writeFileSync(join(ws, 'rulings.md'), rulings);
  if (steps.length) writeFileSync(join(ws, 'run.json'), JSON.stringify({ transcriptDir: dir }));
  const journal = steps.flatMap(([label, , , result], i) => [
    { type: 'started', key: `k${i}`, agentId: `a${i}`, label }, { type: 'result', key: `k${i}`, agentId: `a${i}`, result: result ?? {} }]);
  writeFileSync(join(dir, 'journal.jsonl'), journal.map((x) => JSON.stringify(x)).join('\n'));
  steps.forEach(([, from, to], i) => transcript(dir, `a${i}`, [[from, 10, 0], [to, 20, 100]]));
  await Bun.sleep(5); // milestones are told apart by age
  return { ws, dir };
}
/** Messages of one agent: minute, output tokens, tokens read from the cache, tokens written to it. */
const transcript = (dir: string, id: string, messages: [number, number, number, number?][]) =>
  writeFileSync(join(dir, `agent-${id}.jsonl`), messages.map(([minute, output_tokens, cache_read_input_tokens, cache_creation_input_tokens = 0], i) =>
    JSON.stringify({ type: 'assistant', timestamp: new Date(minute * 60_000).toISOString(), message: { id: `m${i}`, usage: { output_tokens, cache_read_input_tokens, cache_creation_input_tokens } } })).join('\n'));
const found = (...ids: string[]) => ({ findings: ids.map((id) => ({ id, file: 'f', severity: 'high', summary: 's' })) });
const ruling = (id: string, ...lines: string[]) => [`## ${id} · two-way · orchestrator`, 'Ruling: x.', 'Reason: y.', 'Cause: z', ...lines, ''].join('\n');

test('counts rounds, what blocked where, redrafts, and minutes by kind of step', async () => {
  const { ws } = await milestone('m1', [
    ['draft:s1:d1', 0, 2], ['design:s1:d1', 2, 3, { status: 'redraft' }], ['draft:s1:d2', 3, 4], ['design:s1:d2', 4, 5, { status: 'approve' }],
    ['implement:s1', 5, 10], ['review:senior:slice s1:r1', 10, 14, found('a', 'b')], ['fix:slice s1:r1', 14, 16], ['review:senior:slice s1:r2', 16, 17, found('c')],
    ['implement:s2', 17, 20, { status: 'question' }], ['review:senior:milestone:r1', 20, 21, found('d')],
  ], ruling('R1', 'Blocks: slice s1:r1 · senior:a', 'Waits: slice s1:r1 · senior:b', 'Blocks: slice s1:r2 · senior:c', 'Blocks: milestone:r1 · senior:d'));
  const { numbers, longest } = measure(ws);
  expect(numbers).toMatchObject({ slices: 2, rounds: { s1: 2, s2: 0 }, redrafts: 1, questions: 1, blocked: { first: 1, later: 1, end: 1 } });
  expect(numbers.minutes).toEqual({ draft: 3, design: 2, implement: 8, review: 6, fix: 2 });
  expect(numbers.output).toBe(300);
  expect(longest[0]).toBe('- implement:s1: 5 min, 30 output tokens');
});

test('time in which nobody worked does not count reviewers that ran together twice', async () => {
  const { ws } = await milestone('m1', [['implement:s1', 0, 10], ['review:a:slice s1:r1', 10, 20], ['review:b:slice s1:r1', 12, 15], ['implement:s2', 50, 60]]);
  expect(measure(ws).numbers.waiting).toBe(30);
});

test('a step that ran again counts as thrown away, with its minutes', async () => {
  const { ws } = await milestone('m1', [['implement:s1', 0, 7], ['implement:s1', 10, 14]]);
  const { numbers } = measure(ws);
  expect(numbers.thrownAway).toEqual({ steps: 1, minutes: 7 });
  expect(numbers.minutes).toEqual({ implement: 4 });
});

test('tokens are lost to the cache only after a wait of more than 5 minutes that wrote them again', async () => {
  const { ws, dir } = await milestone('m1', [['implement:s1', 0, 1]]);
  transcript(dir, 'a0', [[0, 1, 0, 9000], [4, 1, 0, 700], [10, 1, 0, 5000], [16, 1, 5000, 60]]);
  expect(measure(ws).numbers).toMatchObject({ rewritten: 5000, opening: { first: 9000, last: 9000 } });
});

test('numbers outlive the transcripts and stand beside those of the next milestone', async () => {
  const first = await milestone('m1', [['implement:s1', 0, 10]]);
  retro(first.ws);
  rmSync(first.dir, { recursive: true });
  const second = await milestone('m2', [['implement:s1', 0, 4]]);
  const rows = retro(second.ws).split('\n').filter((l) => /^\| m\d/.test(l));
  expect(rows.map((r) => r.split(' | ')[0])).toEqual(['| m1', '| m2']);
  expect(rows[0]).toContain('0 / 10 / 0 / 0 / 0');
});

test('before its run a milestone sees what earlier ones left: improvements, numbers and causes', async () => {
  const first = await milestone('m1', [['implement:s1', 0, 10]], ruling('R1', 'Blocks: slice s1:r1 · senior:a') + ruling('R2', 'Blocks: slice s1:r1 · senior:b'));
  retro(first.ws);
  writeFileSync(join(first.ws, 'retro.md'), '# Retro\n\n- M1-I1 · done · 5 rounds on s1 · architect earlier\n- M1-I2 · proposed · 40 min of tests · split them\n- M1-I3 · proposed · x · y\n');
  const second = await milestone('m2');
  writeFileSync(join(second.ws, 'retro.md'), '- M1-I3 · declined · x · the user said no\n');
  const third = join(root, 'not made yet');
  const said = retro(third);
  expect(said).toContain('| m1 |');
  expect(said).toContain('Do the numbers show that they helped?\n- M1-I1 · done');
  expect(said).toContain('has not decided on:\n- M1-I2 · proposed');
  expect(said).not.toContain('M1-I3');
  expect(said).toContain('- z (m1 R1, m1 R2)');
});

test('an improvement without a state or a problem is refused', () => {
  expect(improvementsIn('Words.\n- I1 · done · a · b · c\n')).toEqual([{ id: 'I1', state: 'done', line: '- I1 · done · a · b · c' }]);
  for (const line of ['- I1 · later · a · b', '- I1 · done · a']) expect(() => improvementsIn(line)).toThrow('retro.md: expected');
});
