// ABOUTME: Runs the plugin's real hook and the open-items script for several sessions in several worktrees of one repository.
// ABOUTME: Covers whose open items a session gets, which runs are its own, and that nothing is printed where there is nothing.

import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const PLUGIN = join(import.meta.dir, '../../..');
const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
let dir: string, main: string, tree: string;

const sh = (command: string[], cwd: string, env: Record<string, string> = {}) => {
  const r = Bun.spawnSync(command, { cwd, env: { ...process.env, ...env }, stdin: 'ignore' });
  if (r.exitCode) throw new Error(r.stderr.toString() || `exit ${r.exitCode}`);
  return r.stdout.toString() + r.stderr.toString();
};
const show = (session: string, cwd: string) => sh(['bun', join(PLUGIN, 'skills/conveyor/scripts/open-items.ts')], cwd, { CLAUDE_CODE_SESSION_ID: session });
const [entry] = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks.SessionStart;
const hook = (session: string, project: string, cwd = project) =>
  sh(['sh', '-c', entry.hooks[0].command], cwd, { CLAUDE_CODE_SESSION_ID: session, CLAUDE_PROJECT_DIR: project, CLAUDE_PLUGIN_ROOT: PLUGIN });

const write = (session: string, text: string) => {
  mkdirSync(join(main, '.conveyor/open-items'), { recursive: true });
  writeFileSync(join(main, '.conveyor/open-items', `${session}.md`), text);
};
const run = (name: string, session: string, minutesAgo = 0) => {
  const ws = join(main, '.conveyor', name);
  const transcriptDir = join(dir, 'projects/x', session, 'subagents/workflows/wf_1');
  mkdirSync(ws, { recursive: true });
  mkdirSync(transcriptDir, { recursive: true });
  writeFileSync(join(ws, 'settings.json'), JSON.stringify({ title: `${name} title`, slices: [{ id: 's1' }, { id: 's2' }] }));
  writeFileSync(join(ws, 'run.json'), JSON.stringify({ transcriptDir }));
  const journal = join(transcriptDir, 'journal.jsonl');
  writeFileSync(journal, JSON.stringify({ type: 'started', key: 'k', agentId: 'a', label: 'implement:s1' }) + '\n');
  const at = new Date(Date.now() - minutesAgo * 60_000);
  utimesSync(journal, at, at);
};

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'open items test-')));
  main = join(dir, 'main');
  tree = join(dir, 'tree');
  sh(['git', 'init', '-q', main], dir);
  sh(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'x'], main);
  sh(['git', 'worktree', 'add', '-q', tree], main);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test('after a compaction the hook points a session to what is its own, in one line, and says nothing where that is nothing', () => {
  expect(entry.matcher).toBe('compact');
  expect(hook(A, main)).toBe('');
  expect(hook(A, dir)).toBe(''); // not a repository
  write(B, '- F1 · of the other\n');
  run('m2', B);
  expect(hook(A, main)).toBe('');
  write(A, '- F1 · of A\n- F2 · of A\n');
  run('m1', A);
  const said = hook(A, tree);
  expect(said).toContain(`2 open items and 1 conveyor runs in ${main}.`);
  expect(said.trimEnd()).not.toContain('\n');
  expect(said).not.toContain('F1');
  const command = /bun "([^"]+)"/.exec(said)![1];
  expect(sh(['bun', command], main, { CLAUDE_CODE_SESSION_ID: A })).toContain('- F1 · of A');
});

test('two sessions, in the main checkout and in a worktree, each get their own open items', () => {
  write(A, '- F1 · of A\n');
  write(B, '- F1 · of B\n');
  const a = show(A, main), b = show(B, tree);
  expect(a).toContain('- F1 · of A');
  expect(a).not.toContain('- F1 · of B');
  expect(b).toContain('- F1 · of B');
  expect(b).not.toContain('- F1 · of A');
  expect(b).toContain(join(main, '.conveyor/open-items', `${B}.md`));
});

test('a session that moved into a repository after it started still gets its open items', () => {
  write(A, '- F1 · of A\n');
  expect(hook(A, dir, tree)).toContain('1 open items');
});

test('its runs come from their own files, with when they last did something', () => {
  run('m1', A, 90);
  const out = show(A, tree);
  expect(out).toContain(`- m1 title: 0 of 2 slices done, implement:s1 started and not finished, last activity 90 min ago · ${join(main, '.conveyor/m1')}`);
});

test('asked directly, it names the file to write and what other sessions have open', () => {
  write(B, '- F1 · of B\n');
  run('m2', B);
  const out = show(A, tree);
  expect(out).toContain(`Your open items are in ${join(main, '.conveyor/open-items', `${A}.md`)}. It doesn't exist yet.`);
  expect(out).toContain(join(main, '.conveyor/open-items', `${B}.md`));
  expect(out).toContain('m2 title');
  expect(out).toContain(`session ${B}`);
  expect(out).not.toContain('- F1 · of B');
});

test('a run whose files are broken does not hide the rest', () => {
  write(A, '- F1 · of A\n');
  run('m1', A);
  writeFileSync(join(main, '.conveyor/m1/settings.json'), '{');
  expect(show(A, main)).toContain('- F1 · of A');
  expect(show(A, main)).toContain(`can't be read · ${join(main, '.conveyor/m1')}`);
});

test('however long the list is, a session gets a bounded part of it and is told to clean up', () => {
  write(A, Array.from({ length: 500 }, (_, i) => `- F${i + 1} · ${'long '.repeat(200)}\n  and more`).join('\n'));
  const out = show(A, main);
  expect(out.length).toBeLessThan(10_000);
  expect(out).toContain('- F500 · ');
  expect(out).not.toContain('- F1 · ');
  expect(out).toContain('500 open items');
  expect(out).toContain('Clean it up');
  write(A, '- F1 · short,\n  on two lines\n');
  expect(show(A, main)).toContain('- F1 · short, on two lines');
  expect(show(A, main)).not.toContain('Clean it up');
});

test('a file with nothing open is as good as none', () => {
  write(A, '# Open items\n');
  write(B, '');
  expect(hook(A, main)).toBe('');
  expect(show(A, main)).not.toContain(B);
  write(A, '- F1 · of A\n');
  expect(show(A, main)).not.toContain('Of other sessions');
});
