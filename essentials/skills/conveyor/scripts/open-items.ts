// ABOUTME: Shows a session its open items and its conveyor runs, from whichever worktree of the repository it is in.
// ABOUTME: One file per session, so nobody else writes to it. Which run is whose, and how far, is read from the run's own files.
// usage: bun open-items.ts          where your open items are, what they are, and what other sessions have here
//        bun open-items.ts hook     one line that says how much is yours; prints nothing if that is nothing

import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

import { readSteps, slicesOf } from './journal';

const MOST = 35; // items shown, so that a list nobody cleans up can't fill the context
const LONGEST = 220;

/** The main checkout, which is the same from every worktree; the folder itself outside a repository. */
function mainCheckout(cwd: string): string {
  const r = Bun.spawnSync(['git', 'worktree', 'list', '--porcelain'], { cwd, stdin: 'ignore', stderr: 'ignore' });
  return /^worktree (.+)$/m.exec(r.stdout.toString())?.[1] ?? cwd;
}

/** The open items: lines that start with "- ", with the lines that continue them. */
function itemsOf(file: string): string[] {
  const items: string[] = [];
  let open = false;
  for (const line of existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []) {
    if (line.startsWith('- ')) items.push(line.trimEnd());
    else if (open && /^\s+\S/.test(line)) items[items.length - 1] += ' ' + line.trim();
    open = line.startsWith('- ') || (open && /^\s+\S/.test(line));
  }
  return items;
}

const filesIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : []);

/** Every run whose workspace is here. The session that launched it is in the path of its transcripts. */
function runsIn(root: string): { session: string; line: string }[] {
  return filesIn(join(root, '.conveyor')).flatMap((name) => {
    const ws = join(root, '.conveyor', name);
    if (!existsSync(join(ws, 'run.json'))) return [];
    let session = '';
    try {
      const dir: string = JSON.parse(readFileSync(join(ws, 'run.json'), 'utf8')).transcriptDir;
      session = /([^/]+)\/subagents\/workflows\//.exec(dir)?.[1] ?? '';
      const settings = JSON.parse(readFileSync(join(ws, 'settings.json'), 'utf8'));
      const ids: string[] = settings.slices.map((s: any) => s.id);
      const steps = readSteps(dir, ids);
      const last = steps.at(-1);
      const active = Math.max(0, ...filesIn(dir).map((f) => statSync(join(dir, f)).mtimeMs));
      const facts = [
        `${slicesOf(steps).filter((s) => s.done).length} of ${ids.length} slices done`,
        last ? `${last.label} ${last.finished ? 'finished' : 'started and not finished'}` : 'no step yet',
        active ? `last activity ${Math.round((Date.now() - active) / 60_000)} min ago` : 'its transcripts are gone',
      ];
      return [{ session, line: `- ${settings.title ?? name}: ${facts.join(', ')} · ${ws}` }];
    } catch {
      return [{ session, line: `- ${name}: can't be read · ${ws}` }];
    }
  });
}

function show(root: string, session: string, onlyMine: boolean): string {
  const dir = join(root, '.conveyor/open-items');
  const mine = join(dir, `${session}.md`);
  const items = itemsOf(mine);
  const runs = runsIn(root);
  const myRuns = runs.filter((r) => r.session === session);
  if (onlyMine) {
    if (!items.length && !myRuns.length) return '';
    return `You have ${items.length} open items and ${myRuns.length} conveyor runs in ${root}. The summary may have lost some. Before you go on, run this there and trust it over the summary: bun "${import.meta.path}"\n`;
  }
  const out = [`Your open items are in ${mine}. ${existsSync(mine) ? 'That file is newer than any summary of the conversation.' : "It doesn't exist yet."}`];
  if (items.length) {
    const all = items.length <= MOST && items.every((x) => x.length <= LONGEST);
    out.push('', `${items.length} open items${all ? '' : `, too many or too long to show whole; here are the newest ${Math.min(MOST, items.length)}. Clean it up first: read the file, delete what is done, shorten the rest to a line each`}:`);
    out.push(...items.slice(-MOST).map((x) => (x.length > LONGEST ? x.slice(0, LONGEST) + '…' : x)));
  }
  if (myRuns.length) out.push('', 'Your conveyor runs. For more: bun conveyor.ts status <workspace>', ...myRuns.slice(-5).map((r) => r.line));
  const others = filesIn(dir).filter((f) => f.endsWith('.md') && join(dir, f) !== mine)
    .map((f) => ({ f, n: itemsOf(join(dir, f)).length })).filter((x) => x.n)
    .map(({ f, n }) => `- ${n} open items · ${join(dir, f)}`);
  others.push(...runs.filter((r) => r.session !== session).map((r) => `${r.line} · session ${r.session}`));
  if (others.length) out.push('', 'Of other sessions, which may still be at work. Read, but never write:', ...others);
  return out.join('\n') + '\n';
}

if (import.meta.main) {
  const session = process.env.CLAUDE_CODE_SESSION_ID;
  const onlyMine = process.argv[2] === 'hook';
  if (!session) {
    if (!onlyMine) console.error('CLAUDE_CODE_SESSION_ID is not set: run this from a Claude Code session');
    process.exit(onlyMine ? 0 : 1);
  }
  // The session may have moved to another folder, or repository, since it started.
  const roots = onlyMine ? [process.env.CLAUDE_PROJECT_DIR || process.cwd(), process.cwd()] : [process.cwd()];
  for (const root of new Set(roots.map(mainCheckout))) process.stdout.write(show(root, session, onlyMine));
}
