import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseStatus, parseDiff, mergeRanges, changedWithin, overlaps, formatRanges, gitState,
} from '../src/scan/git.mjs';
import { annotateDiff } from '../src/scan/graph.mjs';

describe('parseStatus', () => {
  test('reads the NUL-separated porcelain format', () => {
    const z = ' M src/a.rs\0?? src/new.rs\0 D src/gone.rs\0';
    expect(parseStatus(z).map((e) => [e.path, e.status])).toEqual([
      ['src/a.rs', 'modified'],
      ['src/new.rs', 'untracked'],
      ['src/gone.rs', 'deleted'],
    ]);
  });

  test('a rename carries its source in the following field', () => {
    // -z emits `R  new\0old\0`. Reading it as two separate entries would
    // invent a change to a file that does not exist.
    const z = 'R  src/new.rs\0src/old.rs\0 M src/b.rs\0';
    const out = parseStatus(z);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ path: 'src/new.rs', from: 'src/old.rs', status: 'added' });
    expect(out[1].path).toBe('src/b.rs');
  });

  test('a path with a space survives, because -z never quotes', () => {
    expect(parseStatus(' M a file.rs\0')[0].path).toBe('a file.rs');
  });

  test('staged and unstaged both count as changed', () => {
    const out = parseStatus('M  staged.rs\0 M unstaged.rs\0MM both.rs\0');
    expect(out.map((e) => e.status)).toEqual(['modified', 'modified', 'modified']);
    expect(out.map((e) => e.x !== ' ')).toEqual([true, false, true]);
  });

  test('empty input is empty, not a crash', () => {
    expect(parseStatus('')).toEqual([]);
    expect(parseStatus(null)).toEqual([]);
  });
});

describe('parseDiff', () => {
  test('hunk headers become added ranges in new-file coordinates', () => {
    const d = [
      'diff --git a/src/a.rs b/src/a.rs',
      '--- a/src/a.rs',
      '+++ b/src/a.rs',
      '@@ -10,0 +11,3 @@',
      '+one', '+two', '+three',
      '@@ -40,2 +44,2 @@',
      '-old', '+new',
    ].join('\n');
    const m = parseDiff(d);
    expect(m.get('src/a.rs').added).toEqual([[11, 13], [44, 45]]);
  });

  test('a header without a count means exactly one line', () => {
    const m = parseDiff('+++ b/x.rs\n@@ -5 +5 @@\n-a\n+b\n');
    expect(m.get('x.rs').added).toEqual([[5, 5]]);
  });

  test('a pure deletion becomes a removal marker, not a range', () => {
    // `+4,0` adds nothing, so there is no line to highlight — but the deletion
    // still has to be visible or diff mode hides the only evidence of it.
    const m = parseDiff('+++ b/x.rs\n@@ -5,3 +4,0 @@\n-a\n-b\n-c\n');
    const e = m.get('x.rs');
    expect(e.added).toEqual([]);
    expect(e.removals).toEqual([{ after: 4, count: 3 }]);
  });

  test('plus and minus totals come from the headers', () => {
    const m = parseDiff('+++ b/x.rs\n@@ -1,2 +1,5 @@\n');
    expect(m.get('x.rs')).toMatchObject({ plus: 5, minus: 2 });
  });

  test('a deleted file (+++ /dev/null) contributes nothing', () => {
    const m = parseDiff('--- a/x.rs\n+++ /dev/null\n@@ -1,9 +0,0 @@\n');
    expect(m.size).toBe(0);
  });

  test('several files in one diff stay separate', () => {
    const m = parseDiff('+++ b/a.rs\n@@ -1 +1 @@\n+++ b/b.rs\n@@ -9 +9,2 @@\n');
    expect([...m.keys()]).toEqual(['a.rs', 'b.rs']);
    expect(m.get('b.rs').added).toEqual([[9, 10]]);
  });

  test('nothing in, empty map out', () => {
    expect(parseDiff(null).size).toBe(0);
  });
});

describe('mergeRanges', () => {
  test('overlapping and adjacent ranges fuse', () => {
    expect(mergeRanges([[1, 3], [4, 6], [10, 12]])).toEqual([[1, 6], [10, 12]]);
  });

  test('order does not matter', () => {
    expect(mergeRanges([[10, 12], [1, 3]])).toEqual([[1, 3], [10, 12]]);
  });

  test('a contained range disappears into its container', () => {
    expect(mergeRanges([[1, 20], [5, 6]])).toEqual([[1, 20]]);
  });
});

describe('changedWithin', () => {
  const entry = { whole: false, added: [[10, 14], [40, 40], [100, 120]] };

  test('clips the diff to the symbol, which is what makes a citation specific', () => {
    expect(changedWithin(entry, 8, 12)).toEqual([[10, 12]]);
    expect(changedWithin(entry, 95, 105)).toEqual([[100, 105]]);
  });

  test('a symbol covering several hunks keeps them all', () => {
    expect(changedWithin(entry, 1, 50)).toEqual([[10, 14], [40, 40]]);
  });

  test('an untouched symbol yields nothing, so it filters out', () => {
    expect(changedWithin(entry, 20, 30)).toEqual([]);
  });

  test('a whole-file change claims the symbol entirely', () => {
    // Untracked files, a repo with no HEAD, binary diffs: we cannot narrow it
    // down, and saying "nothing changed" would be the wrong answer.
    expect(changedWithin({ whole: true, added: [] }, 7, 9)).toEqual([[7, 9]]);
  });

  test('no entry at all means no change', () => {
    expect(changedWithin(null, 1, 5)).toEqual([]);
  });

  test('boundaries are inclusive on both ends', () => {
    expect(overlaps(14, 20, [10, 14])).toBe(true);
    expect(overlaps(15, 20, [10, 14])).toBe(false);
  });
});

test('formatRanges reads the way a reviewer would say it', () => {
  expect(formatRanges([[4, 4], [10, 14]])).toBe('4, 10-14');
  expect(formatRanges([])).toBe('');
});

describe('annotateDiff', () => {
  const git = {
    files: {
      'a.mjs': { status: 'modified', whole: false, added: [[5, 7]], removals: [], plus: 3, minus: 1 },
      'new.mjs': { status: 'untracked', whole: true, added: [], removals: [], plus: 0, minus: 0 },
    },
  };
  const mkNodes = () => [
    {
      id: 'a.mjs', file: 'a.mjs', line: 1, endLine: 40, members: [
        { id: 'a.mjs#touched', line: 4, endLine: 9 },
        { id: 'a.mjs#untouched', line: 20, endLine: 30 },
      ],
    },
    { id: 'b.mjs', file: 'b.mjs', line: 1, endLine: 10, members: [] },
    { id: 'new.mjs', file: 'new.mjs', line: 1, endLine: 5, members: [{ id: 'new.mjs#f', line: 2, endLine: 3 }] },
  ];

  test('marks the files, boxes and members the diff reached', () => {
    const nodes = mkNodes();
    const files = [{ rel: 'a.mjs' }, { rel: 'b.mjs' }, { rel: 'new.mjs' }];
    annotateDiff(nodes, files, git);

    expect(files.map((f) => Boolean(f.changed))).toEqual([true, false, true]);
    expect(nodes[0].changed).toBe(true);
    expect(nodes[1].changed).toBeUndefined();
    expect(nodes[2].changed).toBe(true);
  });

  test('a member keeps the diff clipped to itself', () => {
    const nodes = mkNodes();
    annotateDiff(nodes, [{ rel: 'a.mjs' }], git);
    const [touched, untouched] = nodes[0].members;
    expect(touched.changed).toBe(true);
    expect(touched.changedLines).toEqual([[5, 7]]);
    // The one that matters for filtering: an unchanged member of a changed
    // file must not be marked, or diff mode shows the whole file again.
    expect(untouched.changed).toBeUndefined();
  });

  test('the file row carries the counts the badge renders', () => {
    const files = [{ rel: 'a.mjs' }];
    annotateDiff(mkNodes(), files, git);
    expect(files[0]).toMatchObject({ status: 'modified', plus: 3, minus: 1, whole: false });
  });

  test('no git state leaves everything untouched', () => {
    const nodes = mkNodes();
    const files = [{ rel: 'a.mjs' }];
    annotateDiff(nodes, files, null);
    expect(files[0].changed).toBeUndefined();
    expect(nodes[0].changed).toBeUndefined();
  });
});

// ── against a real repo ────────────────────────────────────────────────────
// The parsers above are fed strings; this is the only check that the strings
// are the ones git actually emits.

describe('gitState on a real worktree', () => {
  let dir;
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' });

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-git-'));
    git('init', '-q', '-b', 'trunk');
    git('config', 'user.email', 't@example.com');
    git('config', 'user.name', 'T');
    fs.writeFileSync(path.join(dir, 'keep.mjs'), Array.from({ length: 20 }, (_, i) => `// line ${i + 1}`).join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'gone.mjs'), 'export const x = 1;\n');
    git('add', '-A');
    git('commit', '-qm', 'first');

    // One edit in the middle, one new file, one deletion.
    const lines = fs.readFileSync(path.join(dir, 'keep.mjs'), 'utf8').split('\n');
    lines[9] = '// CHANGED';
    fs.writeFileSync(path.join(dir, 'keep.mjs'), lines.join('\n'));
    fs.writeFileSync(path.join(dir, 'fresh.mjs'), 'export const y = 2;\n');
    fs.rmSync(path.join(dir, 'gone.mjs'));
  });

  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('reports the branch, the head and that it is dirty', async () => {
    const st = await gitState(dir);
    expect(st.branch).toBe('trunk');
    expect(st.head).toMatch(/^[0-9a-f]{7,}$/);
    expect(st.dirty).toBe(true);
  });

  test('finds the edited line, the new file and the deletion', async () => {
    const st = await gitState(dir);
    expect(st.files['keep.mjs'].added).toEqual([[10, 10]]);
    expect(st.files['fresh.mjs']).toMatchObject({ status: 'untracked', whole: true });
    expect(st.deleted).toEqual(['gone.mjs']);
    // A deleted file has no content, so it must not appear as a changed file
    // with line ranges — it is only ever a name.
    expect(st.files['gone.mjs']).toBeUndefined();
  });

  test('a subdirectory scan reports paths relative to itself', async () => {
    const sub = path.join(dir, 'sub');
    fs.mkdirSync(sub);
    fs.writeFileSync(path.join(sub, 'deep.mjs'), 'export const z = 3;\n');
    const st = await gitState(sub);
    // Relative to the scanned directory, not to the repo root — otherwise no
    // key would ever match a scanned file's `rel`.
    expect(st.files['deep.mjs']).toBeTruthy();
    expect(st.files['sub/deep.mjs']).toBeUndefined();
    expect(st.files['keep.mjs']).toBeUndefined(); // outside this view
    expect(st.repo).toBe(fs.realpathSync(dir));
  });

  test('a clean checkout is not dirty', async () => {
    const clean = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-clean-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: clean });
      execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: clean });
      execFileSync('git', ['config', 'user.name', 'T'], { cwd: clean });
      fs.writeFileSync(path.join(clean, 'a.mjs'), 'export const a = 1;\n');
      execFileSync('git', ['add', '-A'], { cwd: clean });
      execFileSync('git', ['commit', '-qm', 'only'], { cwd: clean });
      const st = await gitState(clean);
      expect(st.dirty).toBe(false);
      expect(st.counts.changed).toBe(0);
    } finally {
      fs.rmSync(clean, { recursive: true, force: true });
    }
  });

  test('a repo with no commits treats every file as whole-file new', async () => {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-nohead-'));
    try {
      execFileSync('git', ['init', '-q'], { cwd: fresh });
      fs.writeFileSync(path.join(fresh, 'a.mjs'), 'export const a = 1;\n');
      const st = await gitState(fresh);
      expect(st.head).toBeNull();
      expect(st.files['a.mjs'].whole).toBe(true);
    } finally {
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  });

  test('a directory outside any repo yields null, not an error', async () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cody-nogit-'));
    try {
      // Hide it from any repo that might contain the temp dir.
      fs.mkdirSync(path.join(plain, '.git'));
      fs.writeFileSync(path.join(plain, '.git', 'HEAD'), 'garbage');
      expect(await gitState(path.join(plain, 'nope'))).toBeNull();
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
    }
  });
});
