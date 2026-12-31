// ABOUTME: Tests paystack.py through its command line, with a stand-in for the review skill's prepare.sh.
// ABOUTME: Covers what start hands on, how earlier findings are put up for checking again, and how verdicts become a record.

import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

let dir: string, skill: string, scratch: string, record: string;

const finding = (title: string, over = {}) => ({ file: 'src/a.ts', startLine: 3, title, body: 'why', severity: 'high', ...over });
const write = (name: string, value: any) => writeFileSync(join(scratch, name), JSON.stringify(value));
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const findings = () => read(join(scratch, 'findings.json')).findings;
const verdicts = (...of: string[]) => write('verdicts.json', { verdicts: of.map((verdict, index) => ({ index, verdict, reason: `r${index}` })) });

function py(...words: string[]) {
  const ran = Bun.spawnSync(['python3', '-I', join(import.meta.dir, 'paystack.py'), ...words]);
  if (ran.exitCode) throw new Error(ran.stderr.toString());
  return JSON.parse(ran.stdout.toString());
}

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'conveyor-paystack-')));
  [skill, scratch, record] = [join(dir, 'skill'), join(dir, 'scratch'), join(dir, 'reviews', 'r1.json')];
  mkdirSync(join(skill, 'scripts'), { recursive: true });
  mkdirSync(scratch);
  writeFileSync(
    join(skill, 'scripts', 'prepare.sh'),
    `echo "$PWD $*" >> ${dir}/ran\n[ "$3" != bad ] || { echo "no such base" >&2; exit 1; }\nprintf 'checkout=/co\\nscratch=/scr\\nbase=B\\nhead=H\\nabout=/ab\\n'\n`,
  );
});

afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('start', () => {
  const repo = () => {
    const path = join(dir, 'repo');
    Bun.spawnSync(['git', 'init', '-q', path]);
    return path;
  };

  test('runs the given skill in the repository and hands on what it prepared', () => {
    const at = repo();
    expect(py('start', skill, at, 'base0', '/about.md')).toEqual({ ok: true, checkout: '/co', scratch: '/scr', base: 'B', head: 'H', about: '/ab' });
    expect(readFileSync(join(dir, 'ran'), 'utf8').trim()).toBe(`${at} start --base base0 --about /about.md`);
  });

  test('says why it could not prepare', () => {
    expect(py('start', skill, repo(), 'bad', '/about.md')).toEqual({ ok: false, error: 'no such base' });
  });

  test('refuses a worktree with changes that are not committed', () => {
    const at = repo();
    writeFileSync(join(at, 'left'), '');
    expect(py('start', skill, at, 'base0', '/about.md')).toMatchObject({ ok: false, error: expect.stringContaining('not committed') });
  });
});

describe('combine', () => {
  test('puts only the named earlier findings up for checking again, and twice changes nothing', () => {
    mkdirSync(join(dir, 'reviews'));
    writeFileSync(record, JSON.stringify([{ id: 'old', finding: finding('old') }, { id: 'waits', finding: finding('waits') }]));
    write('findings.json', { findings: [finding('new')], setAside: ['kept'] });
    for (const _ of [1, 2]) expect(py('combine', scratch, record, 'old')).toEqual({ ok: true, candidates: 2 });
    expect(findings().map((f: any) => [f.title, f.carriedId])).toEqual([['new', undefined], ['old', 'old']]);
    expect(read(join(scratch, 'findings.json')).setAside).toEqual(['kept']);
  });

  test('an earlier finding missing from the record is an error, not a silent drop', () => {
    mkdirSync(join(dir, 'reviews'));
    writeFileSync(record, '[]');
    write('findings.json', { findings: [] });
    expect(py('combine', scratch, record, 'old')).toMatchObject({ ok: false, error: expect.stringContaining('old') });
  });

  test('a missing file or field is reported', () => {
    expect(py('combine', scratch).ok).toBe(false);
    write('findings.json', { findings: [finding('x', { severity: 'huge' })] });
    expect(py('combine', scratch).ok).toBe(false);
  });
});

describe('collect', () => {
  test('keeps what held, whatever its severity, and an earlier finding keeps its id', () => {
    write('findings.json', { findings: [finding('Wrong!'), finding('no'), finding('small', { severity: 'low' }), finding('old', { carriedId: 'old-id' }), finding('wrong')] });
    verdicts('confirmed', 'refuted', 'older', 'older', 'confirmed');
    const out = py('collect', skill, scratch, record);
    expect(out).toMatchObject({ ok: true, total: 4, raised: 5 });
    expect(out.findings.map((f: any) => [f.id, f.severity])).toEqual([['src/a.ts-wrong', 'high'], ['src/a.ts-small', 'low'], ['old-id', 'high'], ['src/a.ts-wrong-2', 'high']]);
    expect(read(record)[0]).toMatchObject({ id: 'src/a.ts-wrong', verdict: 'confirmed', reason: 'r0', finding: { body: 'why' } });
    expect(readFileSync(join(dir, 'ran'), 'utf8')).toContain(`finish ${scratch}`);
  });

  test('a finding without a verdict is an error', () => {
    write('findings.json', { findings: [finding('a'), finding('b')] });
    verdicts('confirmed');
    expect(py('collect', skill, scratch, record).ok).toBe(false);
  });

  test('no findings need no verdicts', () => {
    write('findings.json', { findings: [] });
    expect(py('collect', skill, scratch, record)).toEqual({ ok: true, total: 0, raised: 0, findings: [] });
  });
});
