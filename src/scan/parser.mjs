/**
 * tree-sitter runtime: one Parser, lazily-loaded grammars, cached per language.
 *
 * Grammars come from two places, because no single source ships all four with
 * a current ABI:
 *   - javascript / rust / css   @vscode/tree-sitter-wasm (maintained, modern)
 *   - html                      vendored from the tree-sitter-html release
 *
 * The vendored copy is deliberate. The HTML grammar in `tree-sitter-wasms`
 * (the obvious one-stop package) is built against the legacy `dylink` ABI and
 * traps on *any tag outside the known HTML set* — `<rect>`, `<path>`, `<g>`,
 * `<my-widget>` — which means inline SVG and web components, i.e. most real
 * pages. An 82-byte document reproduces it. The release wasm has no such
 * problem, so it is checked in rather than depended on.
 */

import { Parser, Language } from 'web-tree-sitter';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS } from './langs.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const VENDOR = path.resolve(HERE, '../../vendor');

let ready = null;
const grammars = new Map();
let parser = null;

/** Where a grammar's wasm lives. */
function grammarPath(def) {
  if (def.vendored) return path.join(VENDOR, `tree-sitter-${def.grammar}.wasm`);
  // Resolve through node_modules so cody works from anywhere in $PATH.
  const pkg = require.resolve('@vscode/tree-sitter-wasm/package.json');
  return path.join(path.dirname(pkg), 'wasm', `tree-sitter-${def.grammar}.wasm`);
}

async function init() {
  if (!ready) {
    ready = Parser.init().then(() => {
      parser = new Parser();
    });
  }
  return ready;
}

/** A parser already switched to `lang`. Not reentrant — parse before you await. */
export async function parserFor(lang) {
  await init();
  const def = LANGS[lang];
  if (!def) throw new Error(`no grammar registered for language "${lang}"`);
  let grammar = grammars.get(lang);
  if (!grammar) {
    grammar = await Language.load(grammarPath(def));
    grammars.set(lang, grammar);
  }
  parser.setLanguage(grammar);
  return { parser, grammar };
}

/**
 * Parse source text and hand the tree to `fn`, then free it.
 *
 * A grammar that traps takes down this one parse and nothing else — the
 * instance stays usable afterwards, which is why the scan can carry on with
 * the remaining files rather than restarting.
 */
export async function withTree(lang, source, fn) {
  const { parser, grammar } = await parserFor(lang);
  const tree = parser.parse(source);
  if (!tree) throw new Error(`parser returned no tree for ${lang}`);
  try {
    return fn(tree.rootNode, grammar);
  } finally {
    tree.delete();
  }
}
