// ABOUTME: The orchestrator's bookkeeping: turns settings.json and rulings.md into what a run reads, and a run into a status or report.
// ABOUTME: rulings.md is the only place a decision is written; everything else that needs one is generated from it here.
// usage: bun conveyor.ts prepare <workspace>
//        bun conveyor.ts status <workspace> [<transcript dir>]
//        bun conveyor.ts report <workspace> [<transcript dir>]
//        bun conveyor.ts causes <workspace>
// The transcript dir is needed once: status and report remember it.

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'fs';
import { basename, dirname, join, resolve } from 'path';

import { parseLines, readSteps, slicesOf, type Step } from './journal';

const SKILL = join(import.meta.dir, '..');

export interface Ruling {
  id: string;
  door: string;
  by: string;
  question: string;
  ruling: string;
  reason: string;
  applies: string[]; // slice ids, or empty for every slice
  replaces: string[];
  findings: { round: string; id: string; blocks: boolean }[];
  answers: string[]; // labels of the calls it answers
  architect: string[]; // rounds whose findings the architect looks at before the fix
  full: string[]; // rounds after whose fix every reviewer judges the whole again
  cause: string; // why the findings it blocks could happen
  checks: { cause: string; by: string }[]; // what now catches a cause
}

const HEADING = /^## (\S+) · (one-way|two-way) · (\S.*)$/;
const FIELD = /^(Question|Ruling|Reason|Applies|Replaces|Blocks|Waits|Answers|Architect|Full review|Cause|Check):\s*(.*)$/;
const list = (text: string) => text.split(',').map((x) => x.trim()).filter(Boolean);

/** Reads rulings.md. Everything wrong with it is reported at once, so one edit can fix it. */
export function parseRulings(text: string, sliceIds: string[]): { rulings: Ruling[]; problems: string[] } {
  const rulings: Ruling[] = [];
  const problems: string[] = [];
  const isRound = (text: string) => {
    const m = /^(?:slice (\S+)|milestone|run-check fixes \d+):r\d+$/.exec(text);
    return !!m && (!m[1] || sliceIds.includes(m[1]));
  };
  let r: Ruling | null = null;
  let open: 'question' | 'ruling' | 'reason' | null = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      const h = HEADING.exec(line.trimEnd());
      open = null;
      r = null;
      if (!h) {
        problems.push(`not a ruling heading, expected "## <id> · one-way|two-way · <who decided>": ${line}`);
        continue;
      }
      r = { id: h[1], door: h[2], by: h[3], question: '', ruling: '', reason: '', applies: [], replaces: [], findings: [], answers: [], architect: [], full: [], cause: '', checks: [] };
      if (rulings.some((x) => x.id === h[1])) problems.push(`${h[1]} is used twice`);
      rulings.push(r);
      continue;
    }
    if (!r) continue;
    const f = FIELD.exec(line);
    if (!f) {
      if (open && line.trim()) r[open] += ' ' + line.trim();
      continue;
    }
    const [, name, value] = f;
    open = null;
    if (name === 'Question' || name === 'Ruling' || name === 'Reason') {
      open = name.toLowerCase() as 'question' | 'ruling' | 'reason';
      r[open] = value.trim();
    } else if (name === 'Applies') {
      r.applies = list(value).map((x) => x.replace(/^slices? /, '')).filter((x) => x !== 'all');
      for (const id of r.applies) if (!sliceIds.includes(id)) problems.push(`${r.id} applies to "${id}", which is not a slice`);
    } else if (name === 'Replaces') r.replaces.push(...list(value));
    else if (name === 'Answers') r.answers.push(value.trim());
    else if (name === 'Cause') r.cause = value.trim();
    else if (name === 'Check') {
      const at = value.indexOf(' · ');
      if (at < 0) problems.push(`${r.id}: "${line}" needs "<cause> · <what catches it>"`);
      else r.checks.push({ cause: value.slice(0, at).trim(), by: value.slice(at + 3).trim() });
    }
    else {
      const at = value.indexOf(' · ');
      const round = (at < 0 ? value : value.slice(0, at)).trim();
      if (!isRound(round)) problems.push(`${r.id}: "${line}" names no round, such as "slice ${sliceIds[0]}:r1" or "milestone:r1"`);
      if (name === 'Architect' || name === 'Full review') {
        r[name === 'Architect' ? 'architect' : 'full'].push(round);
        continue;
      }
      if (at < 0) problems.push(`${r.id}: "${line}" needs "<scope>:r<round> · <finding id>"`);
      else r.findings.push({ round, id: value.slice(at + 3).trim(), blocks: name === 'Blocks' });
    }
  }
  for (const x of rulings) {
    if (!x.ruling || !x.reason) problems.push(`${x.id} needs a Ruling and a Reason`);
    if (!x.cause && x.findings.some((f) => f.blocks)) problems.push(`${x.id} blocks a finding, so it needs a Cause: why could this happen?`);
    if (x.door === 'one-way' && /orchestrator/i.test(x.by)) problems.push(`${x.id} is a one-way door, which is not the orchestrator's to decide`);
    for (const id of x.replaces) if (!rulings.some((y) => y.id === id)) problems.push(`${x.id} replaces ${id}, which does not exist`);
  }
  return { rulings, problems };
}

const inForce = (rulings: Ruling[]) => rulings.filter((r) => !rulings.some((x) => x.replaces.includes(r.id)));

/**
 * The rulings and answers in the shape workflow.js takes. The last ruling on a
 * finding wins. A replaced ruling keeps the findings and answers that its
 * replacement doesn't name: finished work rests on them.
 */
export function compile(rulings: Ruling[]) {
  const byRound: Record<string, Record<string, { blocks: boolean; ruling: string }>> = {};
  const answers: Record<string, string[]> = {};
  const rounds: Record<string, { architect?: true; full?: true }> = {};
  for (const r of rulings) {
    for (const f of r.findings) (byRound[f.round] ??= {})[f.id] = { blocks: f.blocks, ruling: r.id };
    for (const round of r.architect) (rounds[round] ??= {}).architect = true;
    for (const round of r.full) (rounds[round] ??= {}).full = true;
    for (const label of r.answers) {
      if (rulings.some((x) => x.replaces.includes(r.id) && x.answers.includes(label))) continue;
      (answers[label] ??= []).push(`${r.id}: ${r.ruling} Reason: ${r.reason}`);
    }
  }
  return { rulings: byRound, answers, rounds };
}

/** The rulings a slice's agents need: those in force that name the slice or name none. */
const rulingLines = (rulings: Ruling[], sliceId?: string) => {
  const lines = inForce(rulings)
    .filter((r) => !sliceId || !r.applies.length || r.applies.includes(sliceId))
    .map((r) => `- ${r.id}, decided by ${r.by}: ${r.question ? r.question + ' ' : ''}${r.ruling} Reason: ${r.reason}`);
  return ['## Rulings that apply', '', ...(lines.length ? lines : ['None yet.']), ''].join('\n');
};

const SETTINGS_BLOCK = /(\/\/ settings:begin[^\n]*\n)[\s\S]*?(\/\/ settings:end)/;

/** Writes the settings into workflow.js. Only this block changes, so a resume reuses every step whose prompt is the same. */
export function withSettings(source: string, settings: unknown): string {
  if (!SETTINGS_BLOCK.test(source)) throw new Error('workflow.js has no settings block');
  return source.replace(SETTINGS_BLOCK, (_all, begin, end) => `${begin}const settings = ${JSON.stringify(settings)}\n${end}`);
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : '');

function load(ws: string) {
  const settings = JSON.parse(readFileSync(join(ws, 'settings.json'), 'utf8'));
  const ids: string[] = (settings.slices ?? []).map((s: any) => s.id);
  const { rulings, problems } = parseRulings(read(join(ws, 'rulings.md')), ids);
  for (const id of ids) if (!/^[\w.-]+$/.test(id) || id === 'milestone') problems.push(`slice id "${id}" can't name a file`);
  if (settings.rulings || settings.answers || settings.rounds) problems.push('rulings, answers and rounds belong in rulings.md, not in settings.json');
  if (problems.length) throw new Error(problems.join('\n'));
  return { settings, rulings };
}

export function prepare(ws: string): string {
  const { settings, rulings } = load(ws);
  const script = join(ws, 'workflow.js');
  const { title, ...rest } = settings;
  let source = read(script);
  if (!source) {
    if (!title) throw new Error("settings.json needs a title: the run's name in /workflows");
    source = readFileSync(join(SKILL, 'workflow.js'), 'utf8').replace("name: 'conveyor-run',", () => `name: ${JSON.stringify(title)},`);
  }
  const next = withSettings(source, { ...rest, workspace: ws, ...compile(rulings) });
  mkdirSync(join(ws, 'about'), { recursive: true });
  for (const s of settings.slices) {
    const text = [`# Slice ${s.id}${s.title ? ' · ' + s.title : ''}`, '', s.planExcerpt, '', '## Expectations', '',
      ...(s.expectations ?? []).map((e: any) => `- ${e.id}: ${e.text}`), '', rulingLines(rulings, s.id)].join('\n');
    writeFileSync(join(ws, 'about', `${s.id}.md`), text);
  }
  writeFileSync(join(ws, 'about', 'milestone.md'), read(join(ws, 'plan.md')).trimEnd() + '\n\n' + rulingLines(rulings));
  writeFileSync(script, next);
  return `ready: ${script}`;
}

/**
 * Every cause that blocked something, in this milestone and the earlier ones
 * beside it, oldest milestone first. Those that came up twice, or again after
 * their check, are the ones to stop earlier.
 */
export function causes(ws: string): { repeated: string[]; once: string[] } {
  const root = dirname(ws);
  const all = (existsSync(root) ? readdirSync(root) : []).map((name) => join(root, name)).filter((dir) => existsSync(join(dir, 'rulings.md')));
  const age = (dir: string) => statSync(dir).birthtimeMs;
  const known = new Map<string, { cause: string; seen: string[]; check: string }>();
  const at = (cause: string) => {
    const key = cause.toLowerCase().replace(/\s+/g, ' ');
    if (!known.has(key)) known.set(key, { cause, seen: [], check: '' });
    return known.get(key)!;
  };
  for (const dir of all.sort((a, b) => age(a) - age(b)))
    for (const r of inForce(parseRulings(read(join(dir, 'rulings.md')), []).rulings)) {
      if (r.cause && r.findings.some((f) => f.blocks)) at(r.cause).seen.push(`${basename(dir)} ${r.id}`);
      for (const c of r.checks) Object.assign(at(c.cause), { seen: [], check: c.by });
    }
  const open = [...known.values()].filter((k) => k.seen.length);
  const needs = (k: (typeof open)[number]) => k.seen.length > 1 || !!k.check;
  return {
    repeated: open.filter(needs).map((k) => `- ${k.cause} (${k.seen.join(', ')})${k.check ? `. Got past its check: ${k.check}` : ''}`),
    once: open.filter((k) => !needs(k)).map((k) => `- ${k.cause} (${k.seen[0]})`),
  };
}

const causesText = (ws: string) => {
  const { repeated, once } = causes(ws);
  return ['Came up more than once, or got past their check. Each needs a check:', ...(repeated.length ? repeated : ['None.']),
    '', 'Came up once:', ...(once.length ? once.slice(-20) : ['None.'])].join('\n');
};

export interface Finding {
  round: string; // <scope>:r<round>
  id: string;
  file: string;
  severity: string;
  summary: string;
}

/** Every finding of the run, named as workflow.js names them: <reviewer>:<id>, and -2 for a repeated id. */
export function findingsOf(steps: Step[]): Finding[] {
  const out: Finding[] = [];
  for (const step of steps) {
    const m = /^review:(\w+):(.+:r\d+)$/.exec(step.label);
    if (!m) continue;
    const used: string[] = [];
    for (const f of step.result?.findings ?? []) {
      let id = f.id.startsWith(m[1] + ':') ? f.id : `${m[1]}:${f.id}`;
      while (used.includes(id)) id += '-2';
      used.push(id);
      out.push({ round: m[2], id, file: f.file, severity: f.severity, summary: f.summary });
    }
  }
  return out;
}

/** The run's transcript dir: the one given, which is kept, or the one kept last. A session that lost its memory has only the workspace. */
function runDir(ws: string, given?: string): string {
  const kept = join(ws, 'run.json');
  if (given) writeFileSync(kept, JSON.stringify({ transcriptDir: resolve(given) }));
  if (!existsSync(kept)) throw new Error('which run? Give its transcript dir once');
  return JSON.parse(readFileSync(kept, 'utf8')).transcriptDir;
}

export function status(ws: string, given?: string): string {
  const dir = runDir(ws, given);
  const { settings, rulings } = load(ws);
  const steps = readSteps(dir, settings.slices.map((s: any) => s.id));
  const started = slicesOf(steps);
  const { rulings: ruled, answers } = compile(rulings);
  const last = steps.at(-1);
  const out = [settings.title ?? 'conveyor run', `Run: ${basename(dir)}, transcript dir ${dir}`, '', 'Slices:'];
  for (const s of settings.slices) {
    const run = started.find((x) => x.id === s.id);
    out.push(`- ${s.id}: ${!run ? 'not started' : run.done ? 'done' : 'in progress'}${run?.shas.length ? ', head ' + run.shas.at(-1) : ''}`);
  }
  if (last) out.push('', `Last step: ${last.label}, ${last.finished ? 'finished' : 'running'}`);
  const waiting = findingsOf(steps).filter((f) => !ruled[f.round]?.[f.id]);
  if (waiting.length) {
    out.push('', 'Findings that need a ruling. Put each line under its ruling, as Blocks or Waits:');
    for (const round of new Set(waiting.map((f) => f.round))) {
      const [, scope, n] = /^(.+):r(\d+)$/.exec(round)!;
      if (+n > 1) out.push(`${+n - 1} fix${+n > 2 ? 'es' : ''} did not settle ${scope}: is it the same trouble again?`);
    }
    for (const f of waiting) out.push(`- [${f.severity}] ${f.file}: ${f.summary.slice(0, 200)}`, `Waits: ${f.round} · ${f.id}`);
  }
  if (waiting.length) {
    out.push('', 'If something blocks, a ruling can also ask for one or both of these ("After a fix" in SKILL.md):');
    for (const round of new Set(waiting.map((f) => f.round))) out.push(`Architect: ${round}`, `Full review: ${round}`);
    const { repeated, once } = causes(ws);
    out.push('', 'A ruling that blocks names its Cause. Causes so far, to be named in the same words when it is the same one:', ...(repeated.length + once.length ? [...repeated, ...once.slice(-20)] : ['None.']));
  }
  const asking = steps.filter((s) => ['question', 'blocked'].includes(s.result?.status) && !answers[s.label]);
  if (asking.length) {
    out.push('', 'Calls that wait for an answer:');
    for (const s of asking) out.push(`- ${s.result.status}: ${[s.result.summary, ...(s.result.questions ?? [])].join(' ')}`, `Answers: ${s.label}`);
  }
  return out.join('\n') + '\n';
}

/** Minutes, output tokens and last context size of one agent, from its transcript. */
function cost(dir: string, agentId: string) {
  const entries = parseLines(read(join(dir, `agent-${agentId}.jsonl`)));
  const times = entries.map((e) => Date.parse(e.timestamp)).filter((t) => !Number.isNaN(t));
  // One message can span several lines, each with the usage so far: the last one counts.
  const output = new Map<string, number>();
  let context = 0;
  for (const { message: m } of entries) {
    if (!m?.id || !m.usage) continue;
    output.set(m.id, m.usage.output_tokens ?? 0);
    context = (m.usage.input_tokens ?? 0) + (m.usage.cache_read_input_tokens ?? 0) + (m.usage.cache_creation_input_tokens ?? 0) || context;
  }
  return {
    minutes: times.length ? Math.round((Math.max(...times) - Math.min(...times)) / 6000) / 10 : 0,
    output: [...output.values()].reduce((a, b) => a + b, 0),
    context,
  };
}

/** Writes a draft of the report's facts, which is too long to print into a session. The outcome, CI and what was not verified are the orchestrator's to write. */
export function report(ws: string, given?: string): string {
  const dir = runDir(ws, given);
  const { settings, rulings } = load(ws);
  const steps = readSteps(dir, settings.slices.map((s: any) => s.id));
  const started = slicesOf(steps);
  const { rulings: ruled } = compile(rulings);
  const findings = findingsOf(steps).map((f) => ({ ...f, ruled: ruled[f.round]?.[f.id] }));
  const proof = steps.flatMap((s) => s.result?.proof ?? []);
  const carried = (name: string) => [...new Set(steps.flatMap((s) => s.result?.[name] ?? []))].map((x) => `- ${x}`);
  const section = (title: string, lines: string[]) => ['', `## ${title}`, '', ...(lines.length ? lines : ['None.'])];
  const out = [`# ${settings.title ?? 'Conveyor run'}`];
  for (const s of settings.slices) {
    const run = started.find((x) => x.id === s.id);
    const rounds = new Set(findings.map((f) => f.round).concat(steps.map((x) => /^review:\w+:(.+:r\d+)/.exec(x.label)?.[1] ?? '')).filter((r) => r.startsWith(`slice ${s.id}:r`)));
    out.push(...section(`Slice ${s.id}${s.title ? ' · ' + s.title : ''}`, [
      `Commits: ${run?.shas.join(', ') || 'none'}. Review rounds: ${rounds.size}.`, '',
      ...(s.expectations ?? []).map((e: any) => {
        const p = proof.filter((x) => x.id === e.id && x.output?.trim());
        return `- ${e.id}: ${e.text} Proof: ${p.length ? p.map((x) => x.how).join('; ') : 'NONE'}`;
      }),
    ]));
  }
  const line = (r: Ruling) => `- ${r.id}, ${r.door}: ${r.question ? r.question + ' ' : ''}${r.ruling} Reason: ${r.reason}`;
  const current = inForce(rulings);
  out.push(...section("The user's rulings", current.filter((r) => !/orchestrator/i.test(r.by)).map(line)));
  out.push(...section("The orchestrator's rulings", current.filter((r) => /orchestrator/i.test(r.by)).map(line)));
  const found = (f: (typeof findings)[number]) => `- [${f.severity}] ${f.file}: ${f.summary} (${f.id}, ${f.round}, ${f.ruled?.ruling ?? 'NO RULING'})`;
  out.push(...section('Findings that blocked', findings.filter((f) => f.ruled?.blocks).map(found)));
  out.push(...section('Causes that need a check', causes(ws).repeated));
  out.push(...section('Clean-up list', findings.filter((f) => !f.ruled?.blocks).map(found)));
  out.push(...section('Decisions the agents made', carried('decisions')));
  out.push(...section('Facts for the next milestone', carried('facts')));
  out.push(...section('Time and tokens', ['| Step | Minutes | Output tokens | Context at the end |', '|---|---|---|---|',
    ...steps.map((s) => {
      const c = cost(dir, s.agentId);
      return `| ${s.label} | ${c.minutes} | ${c.output} | ${c.context} |`;
    })]));
  const draft = join(ws, 'report-draft.md');
  writeFileSync(draft, out.join('\n') + '\n');
  return `draft: ${draft}`;
}

if (import.meta.main) {
  const [command, ws, dir] = process.argv.slice(2);
  const commands: Record<string, () => string> = {
    prepare: () => prepare(resolve(ws)),
    status: () => status(resolve(ws), dir),
    report: () => report(resolve(ws), dir),
    causes: () => causesText(resolve(ws)),
  };
  if (!commands[command] || !ws) {
    console.error('usage: bun conveyor.ts prepare <workspace> | status <workspace> [<transcript dir>] | report <workspace> [<transcript dir>] | causes <workspace>');
    process.exit(2);
  }
  try {
    console.log(commands[command]().trimEnd());
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
