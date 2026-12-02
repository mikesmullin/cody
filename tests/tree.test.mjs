import { test, expect, describe } from 'bun:test';
import { collapsibleKeys } from '../web/components/tree.mjs';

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
