import { test, expect, describe } from 'bun:test';
import {
  foldSegments, applyExpanded, changedLineSet, removedBeforeMap, diffBadge,
} from '../web/lib/diff.mjs';

/** Rebuild the visible line numbers, which is what the pane actually renders. */
function visible(segs) {
  const out = [];
  for (const s of segs) {
    if (s.type !== 'lines') continue;
    for (let n = s.from; n <= s.to; n++) out.push(n);
  }
  return out;
}

describe('foldSegments', () => {
  test('shows a change with context and folds the rest', () => {
    const segs = foldSegments(100, [[50, 52]], { context: 2 });
    expect(segs).toEqual([
      { type: 'gap', from: 1, to: 47, count: 47, key: 'g1-47' },
      { type: 'lines', from: 48, to: 54, count: 7, key: 'l48-54' },
      { type: 'gap', from: 55, to: 100, count: 46, key: 'g55-100' },
    ]);
  });

  test('every segment is accounted for, with no gaps or overlaps', () => {
    // The property that matters: fold a file and you still have the file.
    const segs = foldSegments(200, [[10, 12], [90, 90], [195, 200]], { context: 3 });
    let next = 1;
    for (const s of segs) {
      expect(s.from).toBe(next);
      next = s.to + 1;
    }
    expect(next).toBe(201);
  });

  test('a change on line 1 does not fold above itself', () => {
    const segs = foldSegments(50, [[1, 2]], { context: 3 });
    expect(segs[0]).toMatchObject({ type: 'lines', from: 1, to: 5 });
  });

  test('a change on the last line leaves no trailing gap', () => {
    const segs = foldSegments(50, [[50, 50]], { context: 3 });
    expect(segs[segs.length - 1]).toMatchObject({ type: 'lines', to: 50 });
  });

  test('context is clipped to the file, never past it', () => {
    const segs = foldSegments(4, [[3, 4]], { context: 10 });
    expect(segs).toEqual([{ type: 'lines', from: 1, to: 4, count: 4, key: 'l1-4' }]);
  });

  test('a gap too short to be worth a banner is left as lines', () => {
    // Collapsing two lines into a "2 unchanged lines" row costs a row to save
    // a row, and breaks the reader's eye for nothing.
    const segs = foldSegments(100, [[10, 10], [16, 16]], { context: 2, minGap: 4 });
    expect(segs.filter((s) => s.type === 'gap').map((s) => [s.from, s.to]))
      .toEqual([[1, 7], [19, 100]]);
    expect(visible(segs)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18]);
  });

  test('a gap long enough to matter is folded', () => {
    const segs = foldSegments(100, [[10, 10], [40, 40]], { context: 2 });
    expect(segs.filter((s) => s.type === 'gap')).toHaveLength(3);
  });

  test('overlapping changes merge into one run', () => {
    const segs = foldSegments(100, [[20, 25], [24, 30]], { context: 1 });
    expect(segs.filter((s) => s.type === 'lines')).toEqual([
      { type: 'lines', from: 19, to: 31, count: 13, key: 'l19-31' },
    ]);
  });

  test('a whole-file change folds nothing', () => {
    const segs = foldSegments(30, [[1, 30]], { context: 3 });
    expect(segs).toHaveLength(1);
    expect(segs[0].type).toBe('lines');
  });

  test('no changes at all folds the entire file into one banner', () => {
    expect(foldSegments(80, [])).toEqual([
      { type: 'gap', from: 1, to: 80, count: 80, key: 'g1-80' },
    ]);
  });

  test('an anchor keeps a pure deletion visible', () => {
    // A deletion adds no lines, so without an anchor the only evidence of it
    // is inside a fold — i.e. invisible.
    const segs = foldSegments(100, [], { context: 2, anchors: [60] });
    expect(visible(segs)).toEqual([58, 59, 60, 61, 62]);
  });

  test('an anchor off the end of the file is ignored', () => {
    const segs = foldSegments(10, [], { context: 1, anchors: [500] });
    expect(segs).toEqual([{ type: 'gap', from: 1, to: 10, count: 10, key: 'g1-10' }]);
  });

  test('an empty file yields nothing to render', () => {
    expect(foldSegments(0, [[1, 1]])).toEqual([]);
  });

  test('keys are unique, so m.js can diff the rows', () => {
    const segs = foldSegments(300, [[20, 21], [100, 101], [250, 250]], { context: 3 });
    expect(new Set(segs.map((s) => s.key)).size).toBe(segs.length);
  });
});

describe('applyExpanded', () => {
  test('an opened gap becomes lines, and nothing else moves', () => {
    const segs = foldSegments(100, [[50, 50]], { context: 2 });
    const open = applyExpanded(segs, new Set(['g1-47']));
    expect(open[0]).toMatchObject({ type: 'lines', from: 1, to: 47 });
    expect(open[2]).toMatchObject({ type: 'gap', from: 53 });
  });

  test('expansion is keyed by bounds, not by index', () => {
    // An index would shift the moment any other gap opened, which would make
    // the second click reveal the wrong run.
    const segs = foldSegments(100, [[50, 50]], { context: 2 });
    const open = applyExpanded(segs, new Set(['g53-100']));
    expect(open[0].type).toBe('gap');
    expect(open[2].type).toBe('lines');
  });

  test('an unknown key changes nothing', () => {
    const segs = foldSegments(100, [[50, 50]], { context: 2 });
    expect(applyExpanded(segs, new Set(['g999-1000']))).toEqual(segs);
  });
});

test('changedLineSet lists every changed line', () => {
  expect([...changedLineSet([[3, 5], [9, 9]])]).toEqual([3, 4, 5, 9]);
  expect(changedLineSet(undefined).size).toBe(0);
});

describe('removedBeforeMap', () => {
  test('a deletion after line N is drawn above line N+1', () => {
    expect([...removedBeforeMap([{ after: 4, count: 3 }])]).toEqual([[5, 3]]);
  });

  test('a deletion at the top of the file lands above line 1', () => {
    expect([...removedBeforeMap([{ after: 0, count: 2 }])]).toEqual([[1, 2]]);
  });

  test('two deletions at the same point add up', () => {
    const m = removedBeforeMap([{ after: 9, count: 1 }, { after: 9, count: 4 }]);
    expect(m.get(10)).toBe(5);
  });
});

describe('diffBadge', () => {
  test('counts for a modified file', () => {
    expect(diffBadge({ status: 'modified', plus: 12, minus: 3 })).toBe('+12 −3');
  });

  test('additions only', () => {
    expect(diffBadge({ status: 'modified', plus: 4, minus: 0 })).toBe('+4');
  });

  test('an untracked file is simply new', () => {
    expect(diffBadge({ status: 'untracked', whole: true })).toBe('new');
  });

  test('a change with no line detail falls back to its status', () => {
    // Binary files and mode-only changes: there are no hunks to count, and
    // "+0 −0" would read as "nothing happened".
    expect(diffBadge({ status: 'modified', whole: true, plus: 0, minus: 0 })).toBe('modified');
  });

  test('no entry, no badge', () => {
    expect(diffBadge(null)).toBeNull();
  });
});
