// ABOUTME: Reads a Workflow run's journal.jsonl as the steps that count now: label, agent, result.
// ABOUTME: Knows which slice a step belongs to, which slices are done, and what their commits are.

import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

export interface Step {
  key: string;
  agentId: string;
  label: string;
  finished: boolean;
  result?: any;
}

/** Parses JSONL text into objects, skipping blank, malformed, or partial lines. */
export function parseLines(text: string): any[] {
  const out: any[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object') out.push(v);
    } catch {
      // partial trailing line or garbage: skip, the next read sees the completed line
    }
  }
  return out;
}

/**
 * The steps that count now, for a run whose slices come in this order. A resume
 * appends to the same journal: the first changed call and every call after it run
 * again. So a step that starts puts out of date its own earlier record, what came
 * after that in its slice, and every later slice. The milestone end comes last.
 */
export function stepsOf(entries: any[], sliceIds: string[]): Step[] {
  let steps: Step[] = [];
  const place = (label: string) => {
    const id = sliceOf(label);
    return id === null ? sliceIds.length : sliceIds.indexOf(id);
  };
  for (const e of entries) {
    if (e.type === 'started' && typeof e.key === 'string') {
      const label = e.label ?? e.agentId ?? e.key;
      const at = place(label);
      if (at < 0) continue; // its slice was taken out of the settings
      const same = steps.findIndex((s) => s.label === label);
      steps = steps.filter((s, i) => place(s.label) < at || (place(s.label) === at && (same < 0 || i < same)));
      steps.push({ key: e.key, agentId: e.agentId ?? '', label, finished: false });
    } else if (e.type === 'result') {
      const step = steps.find((s) => s.key === e.key && s.agentId === (e.agentId ?? s.agentId));
      if (step) Object.assign(step, { finished: true, result: e.result });
    }
  }
  return steps;
}

export function readSteps(dir: string, sliceIds: string[]): Step[] {
  const journal = join(dir, 'journal.jsonl'); // not there until the first step starts
  return stepsOf(existsSync(journal) ? parseLines(readFileSync(journal, 'utf8')) : [], sliceIds);
}

const SLICE_LABELS = [
  /^(?:draft|design):([\w.-]+):d\d+$/,
  /^(?:implement|prove):([\w.-]+)$/,
  /^simplify:slice ([\w.-]+)$/,
  /^(?:consult|fix):slice ([\w.-]+):r\d+$/,
  /^review:\w+:slice ([\w.-]+):r\d+$/,
];

/** The slice a step belongs to, or null for a step of the milestone end. */
export function sliceOf(label: string): string | null {
  for (const re of SLICE_LABELS) {
    const m = re.exec(label);
    if (m) return m[1];
  }
  return null;
}

/** Each slice that has started, with its commits; done once a step after it has started. */
export function slicesOf(steps: Step[]): { id: string; shas: string[]; done: boolean }[] {
  const slices: { id: string; shas: string[]; done: boolean }[] = [];
  for (const step of steps) {
    const id = sliceOf(step.label);
    let slice = slices.find((s) => s.id === id);
    if (!slice) {
      for (const s of slices) s.done = true;
      if (id === null) continue;
      slice = { id, shas: [], done: false };
      slices.push(slice);
    }
    slice.shas.push(...(step.result?.shas ?? []));
  }
  return slices;
}
