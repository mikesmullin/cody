import { test, expect, describe } from 'bun:test';
import { withTree } from '../src/scan/parser.mjs';
import { extract as js } from '../src/scan/extract/javascript.mjs';
import { extract as rust } from '../src/scan/extract/rust.mjs';
import { extract as css } from '../src/scan/extract/css.mjs';
import { extract as html } from '../src/scan/extract/html.mjs';

const run = (lang, fn, source, rel = `t.${lang}`) =>
  withTree(lang, source, (root) => fn({ rel, source, root, lang }));

const member = (node, name) => node.members.find((m) => m.name === name);

describe('javascript', () => {
  test('module box holds top-level functions with signatures and line ranges', async () => {
    const { nodes } = await run('javascript', js, [
      'export async function chat(body, { signal } = {}) {',
      '  return 1;',
      '}',
      'function helper() {}',
    ].join('\n'), 'src/a.mjs');
    const mod = nodes[0];
    expect(mod.kind).toBe('module');
    expect(mod.id).toBe('src/a.mjs');
    const chat = member(mod, 'chat');
    expect(chat.id).toBe('src/a.mjs#chat');
    expect(chat.exported).toBe(true);
    expect(chat.async).toBe(true);
    expect(chat.sig).toBe('(body, { signal } = {})');
    expect(chat.line).toBe(1);
    expect(chat.endLine).toBe(3);
    expect(member(mod, 'helper').exported).toBeUndefined();
  });

  test('a class becomes its own box, nested under the module', async () => {
    const { nodes, edges } = await run('javascript', js,
      'export default class Agent extends Base { static make() {} get x() { return 1 } #p = 2 }');
    const cls = nodes.find((n) => n.kind === 'class');
    expect(cls.name).toBe('Agent');
    expect(cls.owner).toBe('t.javascript');
    expect(member(cls, 'make').static).toBe(true);
    expect(member(cls, 'x').kind).toBe('getter');
    expect(member(cls, '#p').vis).toBe('-');
    expect(edges.some((e) => e.kind === 'extends' && e.to === 'Base')).toBe(true);
  });

  test('a method of an exported class is not itself an export', async () => {
    // Regression: exportedFlag walks up the tree, so without a module-level
    // check every method of `export class X` claimed to be exported.
    const { nodes } = await run('javascript', js, 'export class X { go() {} }');
    const cls = nodes.find((n) => n.kind === 'class');
    expect(member(cls, 'go').exported).toBeUndefined();
  });

  test('underscore and private names get a private glyph', async () => {
    const { nodes } = await run('javascript', js, 'function _hidden() {}\nfunction open() {}');
    expect(member(nodes[0], '_hidden').vis).toBe('-');
    expect(member(nodes[0], 'open').vis).toBe('+');
  });

  test('arrow consts are functions; exported consts are constants', async () => {
    const { nodes } = await run('javascript', js,
      'export const go = () => {};\nexport const LIMIT = 5;\nconst internal = 1;');
    expect(member(nodes[0], 'go').kind).toBe('function');
    expect(member(nodes[0], 'LIMIT').kind).toBe('constant');
    expect(member(nodes[0], 'internal')).toBeUndefined();
  });

  test('imports, re-exports, require and dynamic import all yield edges', async () => {
    const { edges } = await run('javascript', js, [
      "import x from './a.mjs';",
      "export { y } from './b.mjs';",
      "const z = require('./c.js');",
      "await import('./d.mjs');",
    ].join('\n'));
    expect(edges.map((e) => e.to).sort())
      .toEqual(['./a.mjs', './b.mjs', './c.js', './d.mjs']);
  });

  test('function locals are not members', async () => {
    const { nodes } = await run('javascript', js,
      'function outer() { function inner() {}; const local = 1; }');
    expect(nodes[0].members.map((m) => m.name)).toEqual(['outer']);
  });
});

describe('rust', () => {
  const SRC = [
    'use std::fmt::Display;',
    'pub trait Shape { fn area(&self) -> f64; }',
    'impl Shape for Circle { fn area(&self) -> f64 { 0.0 } }',
    'pub struct Circle { pub r: f64, label: String }',
    'impl Circle { pub fn new() -> Self { todo!() } fn secret(&self) {} }',
    'pub enum Kind { Round, Square { side: f64 } }',
    'pub(crate) const LIMIT: usize = 10;',
  ].join('\n');

  test('impl above its struct resolves onto one box, not an orphan', async () => {
    // Regression: a single-pass walk invented an orphan for the impl and then
    // a second box for the struct declared below it.
    const { nodes } = await run('rust', rust, SRC, 'src/s.rs');
    const circles = nodes.filter((n) => n.name === 'Circle');
    expect(circles).toHaveLength(1);
    expect(circles[0].members.map((m) => m.name).sort())
      .toEqual(['area', 'label', 'new', 'r', 'secret']);
  });

  test('trait and trait-impl members are public; inherent ones keep theirs', async () => {
    const { nodes } = await run('rust', rust, SRC);
    const trait = nodes.find((n) => n.kind === 'trait');
    expect(trait.stereotype).toBe('trait');
    expect(member(trait, 'area').vis).toBe('+');
    const circle = nodes.find((n) => n.name === 'Circle');
    expect(member(circle, 'area').vis).toBe('+');   // from `impl Shape for`
    expect(member(circle, 'new').vis).toBe('+');    // `pub fn`
    expect(member(circle, 'secret').vis).toBe('-'); // bare `fn`
    expect(member(circle, 'label').vis).toBe('-');
  });

  test('implements edges are emitted per trait impl', async () => {
    const { edges } = await run('rust', rust, SRC, 'src/s.rs');
    expect(edges.some((e) => e.kind === 'implements' && e.to === 'Shape')).toBe(true);
  });

  test('enums carry their variants; pub(crate) is package visibility', async () => {
    const { nodes } = await run('rust', rust, SRC);
    const kind = nodes.find((n) => n.kind === 'enum');
    expect(kind.stereotype).toBe('enumeration');
    expect(kind.members.map((m) => m.name)).toEqual(['Round', 'Square']);
    expect(member(nodes[0], 'LIMIT').vis).toBe('~');
  });

  test('types nest under their module so they are never orphans', async () => {
    // Regression: without `owner`, every Rust type had no edge at all and the
    // whole project laid out as one unreadable row.
    const { nodes } = await run('rust', rust, SRC, 'src/s.rs');
    for (const n of nodes.filter((x) => x.kind !== 'module')) {
      expect(n.owner).toBe('src/s.rs');
    }
  });

  test('use paths keep their full path for later resolution', async () => {
    const { edges } = await run('rust', rust, 'use crate::config::Config;\nuse std::io;');
    expect(edges.map((e) => e.to)).toContain('crate::config::Config');
  });

  test('return types are captured', async () => {
    const { nodes } = await run('rust', rust, 'pub fn go(a: u8) -> Result<()> { todo!() }');
    expect(member(nodes[0], 'go').returns).toBe('Result<()>');
  });
});

describe('css', () => {
  test('selectors, tokens and at-rule blocks', async () => {
    const { nodes } = await run('css', css, [
      ':root { --bg: #000; }',
      '.btn { color: red; padding: 1px }',
      '@media (min-width: 700px) { .btn { color: blue } }',
    ].join('\n'), 'a.css');
    const sheet = nodes[0];
    expect(sheet.kind).toBe('stylesheet');
    expect(member(sheet, '--bg').kind).toBe('custom-property');
    expect(member(sheet, '--bg').returns).toBe('#000');
    expect(member(sheet, '.btn').returns).toBe('2 decl');
    const media = nodes.find((n) => n.stereotype === 'media');
    expect(media.name).toBe('@media (min-width: 700px)');
    expect(media.owner).toBe('a.css');
  });

  test('@import yields an edge in both spellings', async () => {
    // Regression: tree-sitter-css models @import as import_statement, not
    // at_rule, so the original at_rule-only branch never saw it.
    const a = await run('css', css, '@import url("base.css");');
    const b = await run('css', css, '@import "other.css";');
    expect(a.edges[0].to).toBe('base.css');
    expect(b.edges[0].to).toBe('other.css');
  });
});

describe('html', () => {
  test('named and semantic elements become members; plain divs do not', async () => {
    const { nodes } = await run('html', html,
      '<body><main id="app"><section class="hero"><div>plain</div></section></main></body>', 'i.html');
    const names = nodes[0].members.map((m) => m.name);
    expect(names).toContain('main#app');
    expect(names).toContain('section.hero');
    expect(names).not.toContain('div');
  });

  test('tags outside the known HTML set parse: inline SVG, web components', async () => {
    // Regression, and the reason vendor/tree-sitter-html.wasm exists. The
    // legacy grammar in tree-sitter-wasms traps on any unknown tag — <rect>,
    // <path>, <g>, <my-widget> — so inline SVG took the whole file out.
    const { nodes } = await run('html', html, [
      '<html><body>',
      '<svg viewBox="0 0 20 20"><rect x="1"></rect><path d="M0"></path><g></g></svg>',
      '<my-widget id="w"></my-widget>',
      '<main id="app"></main>',
      '</body></html>',
    ].join(''), 'i.html');
    const names = nodes[0].members.map((m) => m.name);
    expect(names).toContain('main#app');
    expect(names).toContain('my-widget#w');
  });

  test('link, script and img become typed edges', async () => {
    const { edges } = await run('html', html, [
      '<link rel="stylesheet" href="./a.css">',
      '<script src="/b.mjs"></script>',
      '<img src="c.png">',
    ].join(''));
    expect(edges.find((e) => e.kind === 'styles').to).toBe('./a.css');
    expect(edges.find((e) => e.kind === 'scripts').to).toBe('/b.mjs');
    expect(edges.find((e) => e.kind === 'uses').to).toBe('c.png');
  });
});
