/**
 * Git worktree state: which files are dirty, and which lines in them changed.
 *
 * This is what diff mode is built on. The comparison is against HEAD, not
 * against the index, because "uncommitted" means staged *and* unstaged
 * together — that is the work you have not committed yet, which is the thing
 * you want to show an agent.
 *
 * Line ranges are in new-file coordinates, since those are the only ones the
 * rest of cody can address: the diagram knows a member spans lines 40-58 of
 * the file as it exists now, so a changed range has to be comparable to that.
 *
 * Everything here degrades to `null` rather than throwing. A missing git, a
 * repo with no commits, a detached worktree — none of those should cost you
 * the scan, they should only cost you diff mode.
 */

import { execFile } from 'node:child_process';
import path from 'node:path';

/** A big diff is still only a few hundred KB; a generated lockfile can be more. */
const MAX_BUFFER = 64 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

function run(args, cwd) {
  return new Promise((resolve) => {
    execFile(
      'git',
      // --no-optional-locks so cody never takes the index lock. The user's
      // agent is probably running git in this same checkout, and a read-only
      // viewer has no business blocking a commit.
      ['--no-optional-locks', '-c', 'core.quotePath=false', ...args],
      { cwd, maxBuffer: MAX_BUFFER, timeout: TIMEOUT_MS, encoding: 'utf8' },
      (err, stdout) => resolve(err ? null : stdout),
    );
  });
}

/**
 * Parse `git status --porcelain=v1 -z` into per-path entries.
 *
 * -z rather than the human format on purpose: without it git quotes any path
 * with a space or a non-ASCII byte, and un-quoting that correctly is a parser
 * nobody should have to maintain.
 */
export function parseStatus(z) {
  const out = [];
  if (!z) return out;
  const parts = z.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (!rec || rec.length < 4) continue;
    const x = rec[0];
    const y = rec[1];
    const p = rec.slice(3);
    // A rename/copy is followed by its source path in the next NUL field. The
    // new path is the one that exists on disk, so that is the one we keep.
    if (x === 'R' || x === 'C') {
      const from = parts[++i] ?? null;
      out.push({ path: p, x, y, from, status: statusOf(x, y) });
      continue;
    }
    out.push({ path: p, x, y, from: null, status: statusOf(x, y) });
  }
  return out;
}

function statusOf(x, y) {
  if (x === '?' && y === '?') return 'untracked';
  if (x === 'D' || y === 'D') return 'deleted';
  if (x === 'A' || x === 'R' || x === 'C') return 'added';
  if (x === 'M' || y === 'M' || y === 'A') return 'modified';
  if (x === 'U' || y === 'U') return 'conflicted';
  return 'modified';
}

/**
 * Parse a `-U0` unified diff into added line ranges per file.
 *
 * Only hunk headers matter: `@@ -12,3 +12,4 @@` says four lines starting at
 * new line 12 are present where three used to be. A hunk with `+a,0` deleted
 * lines without adding any, so there is no new line to highlight — it becomes
 * a marker that sits after line `a` instead.
 */
export function parseDiff(text) {
  /** path -> { added: [[from,to]], removals: [{after,count}], plus, minus } */
  const byPath = new Map();
  if (!text) return byPath;

  let cur = null;
  for (const line of text.split('\n')) {
    if (line.startsWith('+++ ')) {
      const p = line.slice(4).trim();
      if (p === '/dev/null') { cur = null; continue; }
      const rel = p.startsWith('b/') ? p.slice(2) : p;
      cur = { added: [], removals: [], plus: 0, minus: 0 };
      byPath.set(rel, cur);
      continue;
    }
    if (!cur || !line.startsWith('@@')) continue;
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newStart = Number(m[3]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);
    cur.plus += newCount;
    cur.minus += oldCount;
    if (newCount > 0) {
      cur.added.push([newStart, newStart + newCount - 1]);
    } else if (oldCount > 0) {
      // Pure deletion: nothing to highlight, so remember where it was.
      cur.removals.push({ after: newStart, count: oldCount });
    }
  }
  return byPath;
}

/** Merge touching/overlapping ranges so the UI never folds a one-line gap. */
export function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const [from, to] of sorted) {
    const last = out[out.length - 1];
    if (last && from <= last[1] + 1) {
      if (to > last[1]) last[1] = to;
    } else {
      out.push([from, to]);
    }
  }
  return out;
}

/**
 * Inspect the worktree at `root`.
 *
 * @returns {Promise<null | {
 *   repo: string, root: string, branch: string|null, head: string|null,
 *   dirty: boolean, counts: {changed:number, added:number, deleted:number, untracked:number},
 *   deleted: string[],
 *   files: Record<string, {status:string, staged:boolean, whole:boolean,
 *     added:[number,number][], removals:{after:number,count:number}[],
 *     plus:number, minus:number}>
 * }>}  null when `root` is not in a git worktree.
 */
export async function gitState(root) {
  const top = (await run(['rev-parse', '--show-toplevel'], root))?.trim();
  if (!top) return null;

  // cody can be run from a subdirectory of a repo. git reports paths from the
  // toplevel, so anything outside the scanned prefix has to be dropped — it is
  // real, but it is not in this view and has no node to attach to.
  const prefix = path.relative(top, path.resolve(root)).split(path.sep).join('/');
  const inScope = (p) => (prefix ? p.startsWith(prefix + '/') : true);
  const strip = (p) => (prefix ? p.slice(prefix.length + 1) : p);

  const [branch, head, statusZ] = await Promise.all([
    run(['rev-parse', '--abbrev-ref', 'HEAD'], root),
    run(['rev-parse', '--short', 'HEAD'], root),
    // --untracked-files=all, not the default `normal`: `normal` collapses a
    // wholly-new directory into one `newdir/` entry, which matches no scanned
    // file, so every file in a new folder would be invisible in diff mode.
    run(['status', '--porcelain=v1', '-z', '--untracked-files=all'], root),
  ]);

  const entries = parseStatus(statusZ).filter((e) => inScope(e.path));

  // No commits yet: there is no HEAD to diff against, so every tracked file is
  // new in its entirety. Reporting that honestly beats reporting nothing.
  const hasHead = Boolean(head);
  const diffText = hasHead
    ? await run(['diff', 'HEAD', '--unified=0', '--no-color', '--no-ext-diff'], root)
    : null;
  const hunks = parseDiff(diffText);

  const files = {};
  const deleted = [];
  const counts = { changed: 0, added: 0, deleted: 0, untracked: 0 };

  for (const e of entries) {
    const rel = strip(e.path);
    if (e.status === 'deleted') {
      deleted.push(rel);
      counts.deleted++;
      continue;
    }
    const h = hunks.get(e.path);
    const added = h ? mergeRanges(h.added) : [];
    files[rel] = {
      status: e.status,
      staged: e.x !== ' ' && e.x !== '?',
      from: e.from ? strip(e.from) : undefined,
      // `whole` means "treat every line as changed". That covers an untracked
      // file, a repo with no HEAD, and a change git would not give hunks for
      // (binary, or a mode-only change) — in all three the honest answer is
      // that we cannot narrow it down, not that nothing changed.
      whole: e.status === 'untracked' || !hasHead || !h,
      added,
      removals: h?.removals ?? [],
      plus: h?.plus ?? 0,
      minus: h?.minus ?? 0,
    };
    counts.changed++;
    if (e.status === 'untracked') counts.untracked++;
    if (e.status === 'added') counts.added++;
  }

  return {
    repo: top,
    root: path.resolve(root),
    branch: branch?.trim() || null,
    head: head?.trim() || null,
    dirty: counts.changed > 0 || counts.deleted > 0,
    counts,
    deleted,
    files,
  };
}

/** Do two inclusive line ranges touch? */
export function overlaps(from, to, [lo, hi]) {
  return from <= hi && to >= lo;
}

/**
 * The changed ranges of a file, clipped to one symbol's span.
 *
 * This is what makes a citation specific: the agent gets "this function, and
 * within it lines 44-47 are new" rather than "this function is somehow dirty".
 */
export function changedWithin(entry, from, to) {
  if (!entry) return [];
  if (entry.whole) return [[from, to]];
  const out = [];
  for (const [lo, hi] of entry.added) {
    if (!overlaps(from, to, [lo, hi])) continue;
    out.push([Math.max(from, lo), Math.min(to, hi)]);
  }
  return out;
}

/** Render ranges the way the citation report and the UI both want them. */
export function formatRanges(ranges) {
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}
