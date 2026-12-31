// ABOUTME: Checks what the plugin's agents rely on at start: every skill they preload exists and can be preloaded.
// ABOUTME: Also runs the hook that gives a session its ledger back. A skill or hook that is not found fails silently in Claude Code.

import { expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

const PLUGIN = join(import.meta.dir, '../../..');
const front = (path: string) => /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, 'utf8'))![1];
const agents = readdirSync(join(PLUGIN, 'agents')).filter((f) => f.endsWith('.md'));
const skillsOf = (agent: string) => [...front(join(PLUGIN, 'agents', agent)).matchAll(/^  - (\S+)$/gm)].map((m) => m[1]);

test('every agent preloads the principles and the shared rules', () => {
  for (const agent of agents) expect([agent, skillsOf(agent)]).toEqual([agent, ['essentials:principles', 'essentials:subagent-rules']]);
});

test('every preloaded skill exists, under its own name, and may be loaded by an agent', () => {
  for (const name of new Set(agents.flatMap(skillsOf))) {
    const path = join(PLUGIN, 'skills', name.replace('essentials:', ''), 'SKILL.md');
    expect([name, existsSync(path)]).toEqual([name, true]);
    expect(front(path)).toContain(`name: ${name.replace('essentials:', '')}\n`);
    expect(front(path)).not.toContain('disable-model-invocation: true');
  }
});

test('after a compaction or a resume a session gets the ledger, and nothing where there is none', () => {
  const [hook] = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks.SessionStart;
  expect(hook.matcher.split('|').sort()).toEqual(['compact', 'resume']);
  const project = mkdtempSync(join(tmpdir(), 'ledger hook-'));
  const run = () => {
    const r = Bun.spawnSync(['sh', '-c', hook.hooks[0].command], { env: { ...process.env, CLAUDE_PROJECT_DIR: project } });
    return [r.exitCode, r.stdout.toString(), r.stderr.toString()];
  };
  try {
    expect(run()).toEqual([0, '', '']);
    mkdirSync(join(project, '.conveyor'));
    writeFileSync(join(project, '.conveyor/ledger.md'), '## Follow-ups\n- F1 · user · ask about X\n');
    const [code, out] = run();
    expect(code).toBe(0);
    expect(out).toContain('- F1 · user · ask about X');
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
});
