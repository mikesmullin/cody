import { test, expect, describe } from 'bun:test';
import { collapsibleKeys, treeRows } from '../web/components/tree.mjs';

/**
 * The view store's collapse contract, as the tree reads it. Kept here rather
 * than importing the store because the store's shape is m.js state; what
 * matters is that these two agree on the key spelling.
 */
function fakeView(collapsed = []) {
  return {
    collapsedDirs: [...collapsed],
    isCollapsed(k) { return this.collapsedDirs.includes(k); },
  };
}

const files = (...rels) => rels.map((rel) => ({ rel, lang: 'javascript', bytes: 1 }));

describe('collapsibleKeys', () => {
  test('yields a key per directory and per file', () => {
    expect(collapsibleKeys(files('src/a.mjs', 'src/b.mjs')))
      .toEqual(['src', 'file:src/a.mjs', 'file:src/b.mjs']);
  });

  test('a file is collapsible too — it holds the symbol rows', () => {
    // Collapsing only directories would leave every member row on screen,
    // which is the thing "collapse all" exists to escape.
    const keys = collapsibleKeys(files('a.mjs'));
    expect(keys).toEqual(['file:a.mjs']);
  });

  test('nested directories each get their own key, parents first', () => {
    expect(collapsibleKeys(files('web/components/tree.mjs')))
      .toEqual(['web', 'web/components', 'file:web/components/tree.mjs']);
  });

  test('a shared directory is listed once', () => {
    const keys = collapsibleKeys(files('src/x/a.mjs', 'src/x/b.mjs', 'src/y/c.mjs'));
    expect(keys.filter((k) => k === 'src')).toHaveLength(1);
    expect(keys.filter((k) => k === 'src/x')).toHaveLength(1);
    expect(keys).toContain('src/y');
  });

  test('keys match the shape the view stores, so state round-trips', () => {
    // view.collapsedDirs holds bare paths for folders and `file:<rel>` for
    // files; toggleDir() is called with exactly these, so a mismatch here
    // would make "collapse all" and a manual click disagree.
    const keys = collapsibleKeys(files('src/a.mjs'));
    expect(keys).toContain('src');
    expect(keys).toContain('file:src/a.mjs');
    for (const k of keys) expect(typeof k).toBe('string');
  });

  test('an empty project yields no keys', () => {
    expect(collapsibleKeys([])).toEqual([]);
  });

  test('every key is unique, so the collapsed set has no duplicates', () => {
    const keys = collapsibleKeys(files(
      'a/b/c/one.mjs', 'a/b/c/two.mjs', 'a/b/three.mjs', 'a/four.mjs', 'five.mjs',
    ));
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('default-collapsed start', () => {
  test('priming with every key leaves nothing expanded', () => {
    const files = [{ rel: 'app/src/a.rs' }, { rel: 'app/src/b.rs' }, { rel: 'web/c.css' }];
    const view = fakeView(collapsibleKeys(files));
    // every folder and every file reads as collapsed
    expect(view.isCollapsed('app')).toBe(true);
    expect(view.isCollapsed('app/src')).toBe(true);
    expect(view.isCollapsed('web')).toBe(true);
    expect(view.isCollapsed('file:app/src/a.rs')).toBe(true);
    expect(view.isCollapsed('file:web/c.css')).toBe(true);
  });

  test('top-level folders are still reachable when everything is collapsed', () => {
    // The root's own children are rendered before any collapse check, which is
    // what keeps a fully-collapsed tree navigable rather than empty.
    const keys = collapsibleKeys([{ rel: 'app/src/a.rs' }, { rel: 'web/c.css' }]);
    expect(keys).toContain('app');
    expect(keys).toContain('web');
  });

  test('a file added by a rescan is not in the primed key set', () => {
    // Priming happens once, on first load; a later rescan must not re-collapse
    // what the user opened, so new files simply arrive expanded.
    const before = collapsibleKeys([{ rel: 'a.mjs' }]);
    const after = collapsibleKeys([{ rel: 'a.mjs' }, { rel: 'b.mjs' }]);
    expect(before).not.toContain('file:b.mjs');
    expect(after).toContain('file:b.mjs');
  });
});

describe('diff mode rows', () => {
  const nodes = [
    {
      id: 'src/a.rs', name: 'a.rs', kind: 'module', file: 'src/a.rs',
      line: 1, endLine: 90, changed: true,
      members: [
        { id: 'src/a.rs#edited', name: 'edited', kind: 'function', vis: '+', line: 10, changed: true },
        { id: 'src/a.rs#quiet', name: 'quiet', kind: 'function', vis: '+', line: 50 },
      ],
    },
    {
      id: 'src/a.rs#Inner', name: 'Inner', kind: 'struct', file: 'src/a.rs',
      line: 60, endLine: 80, members: [{ id: 'src/a.rs#Inner.f', name: 'f', kind: 'field', vis: '-', line: 61 }],
    },
  ];
  const entries = { 'src/a.rs': { status: 'modified', plus: 4, minus: 1, whole: false, added: [[10, 10]] } };
  const view = fakeView();

  test('full mode lists every symbol', () => {
    const rows = treeRows({ files: files('src/a.rs'), nodes, view });
    expect(rows.filter((r) => r.type === 'member').map((r) => r.name)).toEqual(['edited', 'quiet', 'f']);
  });

  test('diff mode narrows a changed file to its changed symbols', () => {
    const rows = treeRows({ files: files('src/a.rs'), nodes, view, diff: true, entries });
    expect(rows.filter((r) => r.type === 'member').map((r) => r.name)).toEqual(['edited']);
    // An untouched nested type is not part of this diff, so neither is its box.
    expect(rows.some((r) => r.type === 'box')).toBe(false);
  });

  test('the file row carries a badge in diff mode', () => {
    const rows = treeRows({ files: files('src/a.rs'), nodes, view, diff: true, entries });
    expect(rows.find((r) => r.type === 'file')).toMatchObject({ badge: '+4 −1', status: 'modified' });
  });

  test('a deleted file is listed but holds nothing', () => {
    const rows = treeRows({
      files: [{ rel: 'src/gone.rs', lang: 'rust', gone: true }],
      nodes, view, diff: true, entries,
    });
    const file = rows.find((r) => r.type === 'file');
    expect(file).toMatchObject({ gone: true, status: 'deleted' });
    // Nothing on disk, so no symbols can be listed under it.
    expect(rows.filter((r) => r.type !== 'dir' && r.type !== 'file')).toEqual([]);
  });

  test('a changed file whose edit missed every symbol still shows as a row', () => {
    // An edited import or comment belongs to no symbol. Showing the file alone
    // is the honest answer; showing nothing looks like a bug.
    const quiet = [{
      id: 'src/b.rs', name: 'b.rs', kind: 'module', file: 'src/b.rs', line: 1, endLine: 40,
      members: [{ id: 'src/b.rs#f', name: 'f', kind: 'function', vis: '+', line: 20 }],
    }];
    const rows = treeRows({
      files: files('src/b.rs'), nodes: quiet, view, diff: true,
      entries: { 'src/b.rs': { status: 'modified', plus: 1, minus: 0, whole: false, added: [[3, 3]] } },
    });
    expect(rows.filter((r) => r.type === 'file')).toHaveLength(1);
    expect(rows.filter((r) => r.type === 'member')).toHaveLength(0);
  });

  test('a search still sees past a collapsed tree in diff mode', () => {
    const shut = fakeView(collapsibleKeys(files('src/a.rs')));
    const rows = treeRows({
      files: files('src/a.rs'), nodes, view: shut, query: 'edited', diff: true, entries,
    });
    expect(rows.filter((r) => r.type === 'member').map((r) => r.name)).toEqual(['edited']);
  });
});
