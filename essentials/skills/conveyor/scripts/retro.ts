// ABOUTME: Looks back at a conveyor run: measures it, keeps the numbers, and sets them beside those of earlier milestones.
// ABOUTME: Also lists the improvements and causes of earlier milestones, so that the next plan and the next retro start from them.
// usage: bun retro.ts <workspace>    before the run it shows only what earlier milestones left

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';

import { causesText, compile, findingsOf, load, read, runDir } from './conveyor';
import { costOf, parseLines, readSteps, sliceOf } from './journal';

export interface Numbers {
  slices: number;
  rounds: Record<string, number>; // review rounds of each slice
  redrafts: number;
  questions: number; // calls that came back with a question or blocked
  blocked: { first: number; later: number; end: number }; // in a slice's first review, in its later rounds, at the milestone end
  minutes: Record<string, number>; // agent minutes by kind of step
  output: number; // output tokens
  opening: { first: number; last: number }; // tokens with which the first and the last builder started
  waiting: number; // minutes in which no agent worked
  thrownAway: { steps: number; minutes: number }; // steps that ran, but were run again
  rewritten: number; // tokens written to the cache again after a wait of more than 5 minutes
}

const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 10) / 10;

export function measure(ws: string): { numbers: Numbers; longest: string[] } {
  const dir = runDir(ws);
  const { settings, rulings } = load(ws);
  const ids: string[] = settings.slices.map((s: any) => s.id);
  const steps = readSteps(dir, ids);
  const ruled = compile(rulings).rulings;
  const blocked = findingsOf(steps).filter((f) => ruled[f.round]?.[f.id]?.blocks).map((f) => f.round);
  const counted = steps.map((s) => ({ ...s, kind: s.label.split(':')[0], cost: costOf(dir, s.agentId) }));
  const agents: string[] = parseLines(read(join(dir, 'journal.jsonl'))).filter((e) => e.type === 'started' && e.agentId).map((e) => e.agentId);
  const costs = new Map([...new Set(agents)].map((id) => [id, costOf(dir, id)]));
  const thrown = [...costs].filter(([id]) => !steps.some((s) => s.agentId === id)).map(([, c]) => c.minutes);

  let busy = 0, until = 0;
  const spans = [...costs.values()].filter((c) => c.end).sort((a, b) => a.start - b.start);
  for (const { start, end } of spans) {
    busy += Math.max(0, end - Math.max(start, until));
    until = Math.max(until, end);
  }
  const minutes: Record<string, number> = {};
  for (const s of counted) minutes[s.kind] = sum([minutes[s.kind] ?? 0, s.cost.minutes]);
  const built = counted.filter((s) => s.kind === 'implement');
  const numbers: Numbers = {
    slices: ids.length,
    rounds: Object.fromEntries(ids.map((id) => [id, new Set(counted.filter((s) => s.kind === 'review' && sliceOf(s.label) === id).map((s) => s.label.split(':').at(-1))).size])),
    redrafts: counted.filter((s) => s.kind === 'design' && s.result?.status === 'redraft').length,
    questions: parseLines(read(join(dir, 'journal.jsonl'))).filter((e) => e.type === 'result' && ['question', 'blocked'].includes(e.result?.status)).length,
    blocked: {
      first: blocked.filter((r) => /^slice .*:r1$/.test(r)).length,
      later: blocked.filter((r) => /^slice /.test(r) && !r.endsWith(':r1')).length,
      end: blocked.filter((r) => !r.startsWith('slice ')).length,
    },
    minutes,
    output: [...costs.values()].reduce((a, c) => a + c.output, 0),
    opening: { first: built[0]?.cost.opening ?? 0, last: built.at(-1)?.cost.opening ?? 0 },
    waiting: spans.length ? sum([(until - spans[0].start - busy) / 60_000]) : 0,
    thrownAway: { steps: thrown.length, minutes: sum(thrown) },
    rewritten: [...costs.values()].reduce((a, c) => a + c.rewritten, 0),
  };
  const longest = counted.sort((a, b) => b.cost.minutes - a.cost.minutes).slice(0, 5).map((s) => `- ${s.label}: ${s.cost.minutes} min, ${s.cost.output} output tokens`);
  return { numbers, longest };
}

const IMPROVEMENT = /^- (\S+) · (done|proposed|declined) · (.+) · (.+)$/;

/** The improvements in one retro.md. */
export function improvementsIn(text: string): { id: string; state: string; line: string }[] {
  return text.split('\n').filter((l) => l.startsWith('- ')).map((line) => {
    const m = IMPROVEMENT.exec(line.trimEnd());
    if (!m) throw new Error(`retro.md: expected "- <id> · done|proposed|declined · <what was wrong, with its number> · <what changes>": ${line}`);
    return { id: m[1], state: m[2], line: line.trimEnd() };
  });
}

const thousands = (n: number) => `${Math.round(n / 1000)}k`;
function row(name: string, n: Numbers): string {
  const m = (...kinds: string[]) => sum(kinds.map((k) => n.minutes[k] ?? 0));
  return `| ${[
    name, n.slices, Object.entries(n.rounds).map(([id, r]) => `${id} ${r}`).join(', '), `${n.blocked.first} / ${n.blocked.later} / ${n.blocked.end}`, `${n.redrafts} / ${n.questions}`,
    `${m('draft', 'design', 'consult')} / ${m('implement', 'prove', 'simplify')} / ${m('review')} / ${m('fix')} / ${m('run-check')}`,
    n.waiting, `${n.thrownAway.steps} steps, ${n.thrownAway.minutes}`, `${thousands(n.output)} / ${thousands(n.rewritten)}`, `${thousands(n.opening.first)} → ${thousands(n.opening.last)}`,
  ].join(' | ')} |`;
}

export function retro(ws: string): string {
  const out: string[] = [];
  let longest: string[] = [];
  if (existsSync(join(ws, 'run.json'))) {
    const now = measure(ws);
    longest = now.longest;
    // Claude Code deletes old transcripts, so the numbers are kept beside the plan.
    writeFileSync(join(ws, 'numbers.json'), JSON.stringify(now.numbers, null, 2) + '\n');
  }
  const root = dirname(ws);
  const all = (existsSync(root) ? readdirSync(root) : []).map((name) => join(root, name)).filter((dir) => existsSync(join(dir, 'numbers.json')) || existsSync(join(dir, 'retro.md')))
    .sort((a, b) => statSync(a).birthtimeMs - statSync(b).birthtimeMs);
  const measured = all.filter((dir) => existsSync(join(dir, 'numbers.json')));
  if (measured.length) out.push(
    '| Milestone | Slices | Review rounds | Blocked: first review / later rounds / milestone end | Redrafts / questions | Agent minutes: design / build / review / fix / run check | Minutes nobody worked | Run again, minutes | Tokens: output / cache lost | A builder starts with, first → last slice |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...measured.map((dir) => row(basename(dir), JSON.parse(readFileSync(join(dir, 'numbers.json'), 'utf8')))));
  if (longest.length) out.push('', 'The longest steps of this run:', ...longest);

  // A later milestone can settle an earlier improvement: the last line with its id counts.
  const known = new Map<string, { state: string; line: string }>();
  for (const dir of all) for (const i of improvementsIn(read(join(dir, 'retro.md')))) known.set(i.id, i);
  const lines = (state: string) => [...known.values()].filter((i) => i.state === state).map((i) => i.line);
  if (lines('done').length) out.push('', 'Improvements made. Do the numbers show that they helped?', ...lines('done').slice(-10));
  if (lines('proposed').length) out.push('', 'Improvements the user has not decided on:', ...lines('proposed'));
  return [...out, '', causesText(ws)].join('\n').trim() + '\n';
}

if (import.meta.main) {
  const ws = process.argv[2];
  if (!ws) {
    console.error('usage: bun retro.ts <workspace>');
    process.exit(2);
  }
  try {
    console.log(retro(resolve(ws)).trimEnd());
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
