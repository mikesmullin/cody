import { test, expect, describe } from 'bun:test';
import { scan } from '../src/scan/graph.mjs';
import { walk } from '../src/scan/walk.mjs';
import { langOf } from '../src/scan/langs.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

async function fixture(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cody-test-'));
  for (const [rel, body] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    await fs.mkdir(path.dirname(abs), { recursive: true });
    await fs.writeFile(abs, body);
  }
  return dir;
}

describe('langs', () => {
  test('maps known extensions and rejects the rest', () => {
    expect(langOf('a.mjs')).toBe('javascript');
    expect(langOf('a.RS')).toBe('rust');
    expect(langOf('a.css')).toBe('css');
    expect(langOf('a.htm')).toBe('html');
    expect(langOf('a.py')).toBeNull();
    expect(langOf('Makefile')).toBeNull();
  });
});

describe('walk', () => {
  test('skips vendored trees and honours simple .gitignore lines', async () => {
    const dir = await fixture({
      'src/a.mjs': 'export const a = 1;',
      'node_modules/dep/index.mjs': 'export const d = 1;',
      'target/out.rs': 'fn main() {}',
      'secret/b.mjs': 'export const b = 1;',
      '.gitignore': 'secret/\n',
    });
    const found = (await walk(dir)).map((f) => f.rel);
    expect(found).toEqual(['src/a.mjs']);
  });
});

describe('edge resolution', () => {
  test('relative specifiers resolve to real node ids', async () => {
    const dir = await fixture({
      'src/a.mjs': "import { b } from './b.mjs';\nimport x from 'left-pad';",
      'src/b.mjs': 'export const b = 1;',
    });
    const g = await scan(dir);
    const internal = g.edges.filter((e) => !e.external && e.kind === 'import');
    expect(internal).toHaveLength(1);
    expect(internal[0].from).toBe('src/a.mjs');
    expect(internal[0].to).toBe('src/b.mjs');
    expect(g.edges.some((e) => e.external && e.to === 'left-pad')).toBe(true);
  });

  test('an extensionless specifier still finds its file', async () => {
    const dir = await fixture({
      'a.mjs': "import './lib/thing';",
      'lib/thing.mjs': 'export const t = 1;',
    });
    const g = await scan(dir);
    expect(g.edges.some((e) => e.to === 'lib/thing.mjs' && !e.external)).toBe(true);
  });

  test('repeated imports collapse to one edge and keep the earliest line', async () => {
    const dir = await fixture({
      'a.mjs': "import 'fs';\nimport 'fs';\nimport 'fs';",
    });
    const g = await scan(dir);
    const fsEdge = g.edges.find((e) => e.to === 'fs');
    expect(fsEdge.count).toBe(3);
    expect(fsEdge.line).toBe(1);
  });

  test('rust `mod x;` resolves to the sibling file', async () => {
    const dir = await fixture({
      'src/lib.rs': 'mod app;\npub mod config;',
      'src/app.rs': 'pub struct A;',
      'src/config.rs': 'pub struct C;',
    });
    const g = await scan(dir);
    const to = g.edges.filter((e) => e.from === 'src/lib.rs' && !e.external).map((e) => e.to);
    expect(to).toContain('src/app.rs');
    expect(to).toContain('src/config.rs');
  });

  test('unresolved rust paths fold onto the crate root', async () => {
    const dir = await fixture({ 'a.rs': 'use std::fmt::Display;\nuse std::io::Read;' });
    const g = await scan(dir);
    expect(g.edges.filter((e) => e.external).map((e) => e.to)).toEqual(['std']);
  });

  test('data: URIs never become edges', async () => {
    // Regression: a base64 favicon used to appear as an external module whose
    // name was the entire blob.
    const dir = await fixture({
      'i.html': '<link rel="icon" href="data:image/svg+xml,<svg/>">',
    });
    const g = await scan(dir);
    expect(g.edges).toHaveLength(0);
  });

  test('declared types nest under their file', async () => {
    const dir = await fixture({ 'a.rs': 'pub struct S { a: u8 }' });
    const g = await scan(dir);
    const nests = g.edges.find((e) => e.kind === 'nests');
    expect(nests.from).toBe('a.rs');
    expect(nests.to).toBe('a.rs#S');
    // nothing may be left unconnected, or layout dumps it in layer 0
    for (const n of g.nodes) {
      expect(g.edges.some((e) => e.from === n.id || e.to === n.id)).toBe(true);
    }
  });

  test('a self-import is not drawn', async () => {
    const dir = await fixture({ 'a.mjs': "import './a.mjs';" });
    const g = await scan(dir);
    expect(g.edges).toHaveLength(0);
  });
});

describe('scan', () => {
  test('one unparseable file does not lose the others', async () => {
    const dir = await fixture({
      'good.mjs': 'export function ok() {}',
      'odd.mjs': 'function (((( {',
    });
    const g = await scan(dir);
    // tree-sitter recovers rather than throwing, so the contract is simply
    // that the healthy file is still fully present.
    expect(g.nodes.some((n) => n.id === 'good.mjs')).toBe(true);
    expect(g.counts.files).toBe(2);
  });

  test('counts and language tallies describe the scan', async () => {
    const dir = await fixture({
      'a.mjs': 'export function x() {}',
      'b.css': '.y { color: red }',
    });
    const g = await scan(dir);
    expect(g.counts.nodes).toBe(2);
    expect(g.langs.javascript.files).toBe(1);
    expect(g.langs.css.files).toBe(1);
    expect(g.root).toBe(dir);
  });
});
