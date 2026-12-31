// ABOUTME: Checks what the plugin's agents rely on at start: every skill they preload exists and can be preloaded.
// ABOUTME: Claude Code starts an agent without a skill it can't find, so a renamed skill would go unnoticed.

import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const PLUGIN = join(import.meta.dir, '../../..');
const front = (path: string) => /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, 'utf8'))![1];
const agents = readdirSync(join(PLUGIN, 'agents')).filter((f) => f.endsWith('.md'));
const skillsOf = (agent: string) => [...front(join(PLUGIN, 'agents', agent)).matchAll(/^  - (\S+)$/gm)].map((m) => m[1]);

test('every agent of the conveyor preloads the principles and the shared rules', () => {
  for (const agent of agents) expect([agent, skillsOf(agent)]).toEqual([agent, ['essentials:principles', 'essentials:conveyor-rules']]);
});

test('every preloaded skill exists, under its own name, and may be loaded by an agent', () => {
  for (const name of new Set(agents.flatMap(skillsOf))) {
    const path = join(PLUGIN, 'skills', name.replace('essentials:', ''), 'SKILL.md');
    expect([name, existsSync(path)]).toEqual([name, true]);
    expect(front(path)).toContain(`name: ${name.replace('essentials:', '')}\n`);
    expect(front(path)).not.toContain('disable-model-invocation: true');
  }
});
