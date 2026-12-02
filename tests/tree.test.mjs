import { test, expect, describe } from 'bun:test';
import { collapsibleKeys } from '../web/components/tree.mjs';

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
