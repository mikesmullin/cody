import { test, expect, describe, beforeEach } from 'bun:test';
import { Citations, itemForNode, itemForMember, itemForLines } from '../web/lib/cite.mjs';

const node = {
  id: 'src/a.mjs', name: 'a.mjs', kind: 'module', file: 'src/a.mjs',
  line: 1, endLine: 80, stereotype: 'module', members: [{}, {}],
};
const fn = {
  id: 'src/a.mjs#chat', name: 'chat', kind: 'function', line: 10, endLine: 20,
  sig: '(body)', vis: '+', exported: true, async: true,
};

describe('citation groups', () => {
  let c;
  beforeEach(() => { c = new Citations({ root: '/p' }); });

  test('toggle adds then removes', () => {
    expect(c.toggle(itemForNode(node))).toBe('added');
    expect(c.has('src/a.mjs')).toBe(true);
    expect(c.toggle(itemForNode(node))).toBe('removed');
    expect(c.has('src/a.mjs')).toBe(false);
  });

  test('citations accumulate in the current group', () => {
    c.toggle(itemForNode(node));
    c.toggle(itemForMember(node, fn));
    expect(c.counts()).toMatchObject({ groups: 1, total: 2, current: 2, groupNo: 1 });
  });

  test('next group retains earlier citations', () => {
    c.toggle(itemForNode(node));
    c.nextGroup();
    c.toggle(itemForMember(node, fn));
    expect(c.counts()).toMatchObject({ groups: 2, total: 2, current: 1, groupNo: 2 });
    expect(c.citedAnywhere('src/a.mjs')).toBe(true);
    expect(c.has('src/a.mjs')).toBe(false); // not in the *current* group
  });

  test('next group on an empty group does not leave a numbering hole', () => {
    expect(c.nextGroup()).toBe(1);
    expect(c.counts().groupNo).toBe(1);
  });

  test('clearCurrent drops only this group', () => {
    c.toggle(itemForNode(node));
    c.nextGroup();
    c.toggle(itemForMember(node, fn));
    c.clearCurrent();
    expect(c.counts()).toMatchObject({ groups: 1, total: 1, groupNo: 2 });
    expect(c.citedAnywhere('src/a.mjs')).toBe(true);
  });

  test('reset returns to an empty group 1', () => {
    c.toggle(itemForNode(node));
    c.nextGroup();
    c.reset();
    expect(c.counts()).toMatchObject({ groups: 0, total: 0, groupNo: 1 });
  });

  test('change listeners fire and can be removed', () => {
    let hits = 0;
    const off = c.onChange(() => hits++);
    c.toggle(itemForNode(node));
    expect(hits).toBe(1);
    off();
    c.toggle(itemForMember(node, fn));
    expect(hits).toBe(1);
  });
});

describe('the report', () => {
  test('names the symbol, its kind, its range and its signature', () => {
    const c = new Citations({ root: '/p' });
    c.toggle(itemForMember(node, fn));
    const out = c.report();
    expect(out).toContain('# cody reference');
    expect(out).toContain('## [1] Citation Group');
    expect(out).toContain('root:    /p');
    expect(out).toContain('sym:    src/a.mjs#chat');
    expect(out).toContain('kind:   function (exported, async)');
    expect(out).toContain('file:   src/a.mjs:10-20');
    expect(out).toContain('sig:    chat(body)');
  });

  test('group numbers survive a cleared group, so (2) always means (2)', () => {
    const c = new Citations({ root: '/p' });
    c.toggle(itemForNode(node));          // group 1
    c.nextGroup();
    c.toggle(itemForMember(node, fn));    // group 2
    c.nextGroup();
    c.toggle(itemForLines('src/a.mjs', 5, 7, ['a', 'b', 'c'])); // group 3
    c.groupNo = 2;
    c.clearCurrent();                     // drop group 2
    const out = c.report();
    expect(out).toContain('## [1] Citation Group');
    expect(out).not.toContain('## [2] Citation Group');
    expect(out).toContain('## [3] Citation Group');
  });

  test('a line range carries its code, indented under a block scalar', () => {
    const c = new Citations({ root: '/p' });
    c.toggle(itemForLines('src/a.mjs', 5, 6, ['const a = 1;', 'const b = 2;']));
    const out = c.report();
    expect(out).toContain('sym:    src/a.mjs:L5-L6');
    expect(out).toContain('kind:   line-range');
    expect(out).toContain('code:   |');
    expect(out).toContain('    const a = 1;');
  });

  test('a single-line citation is not written as a range', () => {
    const c = new Citations({ root: '/p' });
    c.toggle(itemForLines('src/a.mjs', 5, 5, ['x']));
    expect(c.report()).toContain('sym:    src/a.mjs:L5');
    expect(c.report()).toContain('file:   src/a.mjs:5');
  });

  test('the clipboard block is fenced', () => {
    const c = new Citations({ root: '/p' });
    c.toggle(itemForNode(node));
    const block = c.block();
    expect(block.startsWith('```\n')).toBe(true);
    expect(block.endsWith('\n```')).toBe(true);
  });

  test('an empty report says so rather than emitting an empty fence', () => {
    expect(new Citations().report()).toContain('(nothing cited)');
  });
});

describe('item builders', () => {
  test('a member keeps its own file and range, not its box\'s', () => {
    const item = itemForMember(node, fn);
    expect(item).toMatchObject({
      id: 'src/a.mjs#chat', file: 'src/a.mjs', from: 10, to: 20, async: true,
    });
  });

  test('a line range id is stable and human-readable', () => {
    expect(itemForLines('a.mjs', 3, 9).id).toBe('a.mjs:L3-L9');
    expect(itemForLines('a.mjs', 3, 3).id).toBe('a.mjs:L3');
  });
});
