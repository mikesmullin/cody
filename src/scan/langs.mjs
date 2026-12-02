/**
 * Language registry: extension -> grammar.
 *
 * Adding a language is one entry here plus one extractor in ./extract/.
 * The grammar name is the tree-sitter-wasms filename stem, so any of the 36
 * prebuilt grammars in that package is one line away.
 */

export const LANGS = {
  javascript: {
    grammar: 'javascript',
    exts: ['.js', '.mjs', '.cjs', '.jsx'],
    label: 'JavaScript',
  },
  rust: {
    grammar: 'rust',
    exts: ['.rs'],
    label: 'Rust',
  },
  css: {
    grammar: 'css',
    exts: ['.css'],
    label: 'CSS',
  },
  html: {
    grammar: 'html',
    exts: ['.html', '.htm'],
    label: 'HTML',
    // Checked into vendor/ rather than taken from a package: see parser.mjs.
    vendored: true,
  },
};

const BY_EXT = new Map();
for (const [id, def] of Object.entries(LANGS)) {
  for (const ext of def.exts) BY_EXT.set(ext, id);
}

/** Language id for a path, or null when we have no grammar for it. */
export function langOf(path) {
  const dot = path.lastIndexOf('.');
  if (dot < 0) return null;
  return BY_EXT.get(path.slice(dot).toLowerCase()) ?? null;
}

export function supportedExts() {
  return [...BY_EXT.keys()].sort();
}
