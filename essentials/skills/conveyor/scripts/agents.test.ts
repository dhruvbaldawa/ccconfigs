// ABOUTME: Checks what the plugin's agents rely on: the skills they preload, the rules the hook sends them to and the references they read.
// ABOUTME: Claude Code starts an agent without a skill it can't find, so a renamed skill would go unnoticed.

import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { join } from 'path';

const PLUGIN = join(import.meta.dir, '../../..');
const front = (path: string) => /^---\n([\s\S]*?)\n---/.exec(readFileSync(path, 'utf8'))![1];
const agents = readdirSync(join(PLUGIN, 'agents')).filter((f) => f.endsWith('.md'));
const skillsOf = (agent: string) => [...front(join(PLUGIN, 'agents', agent)).matchAll(/^  - (\S+)$/gm)].map((m) => m[1]);

const RULES = join(PLUGIN, 'skills/subagent-rules');

// Which reference of the rules for subagents an agent is sent to; null for one that neither commits nor reviews commits.
const READS: Record<string, string | null> = {
  'architect.md': null,
  'implementer.md': 'committing',
  'fixer.md': 'committing',
  'simplifier.md': 'committing',
  'senior-engineer-reviewer.md': 'reviewing',
  'test-reviewer.md': 'reviewing',
  'security-reviewer.md': 'reviewing',
};

test('each agent is sent to the reference for its kind of work and to no other', () => {
  expect([...agents].sort()).toEqual(Object.keys(READS).sort());
  for (const agent of agents) {
    const named = [...readFileSync(join(PLUGIN, 'agents', agent), 'utf8').matchAll(/`references\/([\w-]+)\.md`/g)].map((m) => m[1]);
    expect([agent, [...new Set(named)]]).toEqual([agent, READS[agent] ? [READS[agent]] : []]);
  }
});

test('the rules name every reference they have, and no other', () => {
  const named = [...readFileSync(join(RULES, 'SKILL.md'), 'utf8').matchAll(/`references\/([\w-]+\.md)`/g)].map((m) => m[1]);
  expect(named.sort()).toEqual(readdirSync(join(RULES, 'references')).sort());
});

test('every agent preloads the principles and the rules for subagents', () => {
  for (const agent of agents) expect([agent, skillsOf(agent)]).toEqual([agent, ['essentials:principles', 'essentials:subagent-rules']]);
});

test('every other subagent, of any type, is told to invoke the rules', () => {
  const [entry] = JSON.parse(readFileSync(join(PLUGIN, 'hooks/hooks.json'), 'utf8')).hooks.SubagentStart;
  expect(entry.matcher).toBeUndefined();
  const r = Bun.spawnSync(['sh', '-c', entry.hooks[0].command], { stdin: 'ignore' });
  // Plain output would be ignored: this event only takes context from this field.
  const { hookEventName, additionalContext } = JSON.parse(r.stdout.toString()).hookSpecificOutput;
  expect(hookEventName).toBe('SubagentStart');
  expect(additionalContext).toContain('invoke the `essentials:subagent-rules` skill');
  for (const file of readdirSync(join(RULES, 'references'))) expect(additionalContext).toContain('`' + file.replace('.md', '') + '`');
});

test('after a compaction the whole conveyor skill is still there', () => {
  // Claude Code brings back only the first 5,000 tokens of a skill; this text has about 3.5 characters to a token.
  expect(readFileSync(join(PLUGIN, 'skills/conveyor/SKILL.md'), 'utf8').length).toBeLessThan(17_500);
});

test('every reference file that the conveyor skill names exists', () => {
  const dir = join(PLUGIN, 'skills/conveyor');
  const named = [...readFileSync(join(dir, 'SKILL.md'), 'utf8').matchAll(/`(reference\/[\w-]+\.md)`/g)].map((m) => m[1]);
  expect([...new Set(named)].sort()).toEqual(readdirSync(join(dir, 'reference')).map((f) => `reference/${f}`).sort());
});

test('every preloaded skill exists, under its own name, and may be loaded by an agent', () => {
  for (const name of new Set(agents.flatMap(skillsOf))) {
    const path = join(PLUGIN, 'skills', name.replace('essentials:', ''), 'SKILL.md');
    expect([name, existsSync(path)]).toEqual([name, true]);
    expect(front(path)).toContain(`name: ${name.replace('essentials:', '')}\n`);
    expect(front(path)).not.toContain('disable-model-invocation: true');
  }
});

test('every essentials: name in the plugin is a skill or an agent, and a skill that Claude may start', () => {
  const names = new Map<string, string>();
  for (const file of new Bun.Glob('**/*.{md,js}').scanSync(PLUGIN))
    for (const [, name] of readFileSync(join(PLUGIN, file), 'utf8').matchAll(/essentials:([a-z][a-z-]*)/g)) names.set(name, file);
  expect(names.size).toBeGreaterThan(5);
  for (const [name, file] of names) {
    if (agents.includes(`${name}.md`)) continue;
    const skill = join(PLUGIN, 'skills', name, 'SKILL.md');
    expect([file, name, existsSync(skill)]).toEqual([file, name, true]);
    expect([file, name, front(skill).includes('disable-model-invocation: true')]).toEqual([file, name, false]);
  }
});
