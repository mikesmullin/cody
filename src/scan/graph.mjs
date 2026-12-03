/**
 * Scan a directory into one graph the UI can render and cite from.
 *
 * The important job here is edge resolution. Extractors emit raw specifiers
 * (`./lib/config.mjs`, `crate`, `std`, `../cody.css`) because only the project
 * as a whole knows what they point at. Resolving them here means the diagram
 * can draw an arrow between two boxes instead of to a string, and anything that
 * stays unresolved is classified as external so it can be folded away.
 *
 * The scan also carries the git worktree's diff, and marks every box and every
 * member that a changed line falls inside. It has to happen here rather than in
 * the browser: the line ranges git reports and the line ranges the parser
 * reports are only comparable if they came from the same read of the file.
 */

import path from 'node:path';
import fs from 'node:fs/promises';
import { walk } from './walk.mjs';
import { gitState, changedWithin } from './git.mjs';
import { withTree } from './parser.mjs';
import { LANGS, langOf } from './langs.mjs';

import { extract as extractJs } from './extract/javascript.mjs';
import { extract as extractRust } from './extract/rust.mjs';
import { extract as extractCss } from './extract/css.mjs';
import { extract as extractHtml } from './extract/html.mjs';

const EXTRACTORS = {
  javascript: extractJs,
  rust: extractRust,
  css: extractCss,
  html: extractHtml,
};

/** Extensions to try when a specifier omits one (`./lib/config` -> `.mjs`). */
const TRY_EXTS = ['', '.mjs', '.js', '.jsx', '.cjs', '.ts', '.rs', '.css', '.html'];
const TRY_INDEX = ['index.mjs', 'index.js', 'mod.rs', 'lib.rs', 'index.html'];

export async function scan(root, { maxFiles, onProgress, git: wantGit = true } = {}) {
  const started = Date.now();
  // Before the walk, so the diff describes a worktree no older than the one
  // being parsed. Either order can race an editor; this one errs toward
  // reporting a change we can still see rather than one we cannot.
  const git = wantGit ? await gitState(root) : null;
  const files = await walk(root, { maxFiles });

  const nodes = [];
  const rawEdges = [];
  const errors = [];
  const byFile = new Map();

  let done = 0;
  for (const file of files) {
    const extractor = EXTRACTORS[file.lang];
    if (!extractor) continue;
    let source;
    try {
      source = await fs.readFile(file.abs, 'utf8');
    } catch (err) {
      errors.push({ file: file.rel, error: `unreadable: ${err.message}` });
      continue;
    }
    try {
      const out = await withTree(file.lang, source, (treeRoot) =>
        extractor({ rel: file.rel, source, root: treeRoot, lang: file.lang }),
      );
      const fileNodes = out.nodes ?? [];
      for (const node of fileNodes) {
        node.loc = source.split('\n').length;
        nodes.push(node);
      }
      byFile.set(file.rel, fileNodes);
      for (const edge of out.edges ?? []) rawEdges.push(edge);
    } catch (err) {
      // One unparseable file must not lose the other 300.
      errors.push({ file: file.rel, error: err.message });
    }
    done++;
    onProgress?.(done, files.length, file.rel);
  }

  // A box with an `owner` was declared inside another box (a class in a
  // module, an @media block in a stylesheet). That is UML containment, and
  // without the edge the inner box lays out as an orphan.
  for (const node of nodes) {
    if (node.owner && node.owner !== node.id) {
      rawEdges.push({ from: node.owner, to: node.id, kind: 'nests', external: false });
    }
  }

  const index = buildIndex(nodes);
  const edges = resolveEdges(rawEdges, index, byFile);

  const fileList = files.map((f) => ({ rel: f.rel, lang: f.lang, bytes: f.bytes }));
  if (git) annotateDiff(nodes, fileList, git);

  return {
    root,
    generatedAt: new Date().toISOString(),
    elapsedMs: Date.now() - started,
    counts: {
      files: files.length,
      nodes: nodes.length,
      members: nodes.reduce((n, b) => n + b.members.length, 0),
      edges: edges.length,
      errors: errors.length,
    },
    langs: tally(files),
    git,
    nodes,
    edges,
    files: fileList,
    errors,
  };
}

/**
 * Mark what the diff touched, in place.
 *
 * `changed` is the flag the views filter on; `changedLines` is the diff
 * clipped to that symbol, which is what makes a citation specific — an agent
 * gets "this function, lines 44-47 are new" instead of "this function is
 * somehow dirty". Pure apart from the mutation, so it can be tested without a
 * repo on disk.
 */
export function annotateDiff(nodes, fileList, git) {
  const entries = git?.files ?? {};
  for (const f of fileList) {
    const e = entries[f.rel];
    if (!e) continue;
    f.changed = true;
    f.status = e.status;
    f.plus = e.plus;
    f.minus = e.minus;
    f.whole = e.whole;
  }
  for (const node of nodes) {
    const e = entries[node.file];
    if (!e) continue;
    const ranges = changedWithin(e, node.line, node.endLine);
    if (ranges.length) {
      node.changed = true;
      node.changedLines = ranges;
    }
    for (const m of node.members) {
      const mr = changedWithin(e, m.line, m.endLine);
      if (!mr.length) continue;
      m.changed = true;
      m.changedLines = mr;
    }
  }
  return { nodes, files: fileList };
}

function tally(files) {
  const out = {};
  for (const f of files) {
    out[f.lang] ??= { files: 0, bytes: 0, label: LANGS[f.lang]?.label ?? f.lang };
    out[f.lang].files++;
    out[f.lang].bytes += f.bytes;
  }
  return out;
}

function buildIndex(nodes) {
  const byId = new Map();
  const byName = new Map();
  for (const node of nodes) {
    byId.set(node.id, node);
    if (!byName.has(node.name)) byName.set(node.name, node);
    // Bare name of a module box, so `./switch.mjs` and `switch` both land.
    const stem = node.file.split('/').pop()?.replace(/\.[^.]+$/, '');
    if (stem && !byName.has(stem)) byName.set(stem, node);
  }
  return { byId, byName };
}

/**
 * Turn a specifier into a node id, or null when it leaves the project.
 * `fromFile` is the importer, so relative paths resolve the way the runtime
 * would resolve them.
 */
function resolveSpecifier(spec, fromFile, index) {
  if (!spec) return null;
  if (/^(https?:|data:|#)/.test(spec)) return null;

  // bare specifier: a package, or a crate/std module
  const relative = spec.startsWith('.') || spec.startsWith('/');
  if (!relative) {
    // Rust `crate::x` / `super::x` and `mod x;` can name a local file.
    const bare = spec
      .replace(/^(crate|super|self)::/, '')
      .replace(/^\{+/, '')
      .split(/::|,/)[0]
      .trim();
    const hit = index.byName.get(bare);
    if (hit && ['crate', 'super', 'self'].some((p) => spec.startsWith(p))) return hit.id;
    // `crate::app::App` names a type inside src/app.rs; try each segment so a
    // deep path still lands on the file that declares it.
    if (/^(crate|super)::/.test(spec)) {
      for (const seg of spec.split('::').slice(1)) {
        const clean = seg.replace(/[{},]/g, '').trim();
        if (clean && index.byName.has(clean)) return index.byName.get(clean).id;
      }
    }
    if (index.byName.has(spec) && !spec.includes('/')) {
      // `mod config;` next to config.rs
      return index.byName.get(spec).id;
    }
    return null;
  }

  const dir = path.posix.dirname(fromFile);
  const base = spec.startsWith('/')
    ? spec.replace(/^\/+/, '')
    : path.posix.normalize(path.posix.join(dir, spec));

  for (const ext of TRY_EXTS) {
    const candidate = ext && !base.endsWith(ext) ? base + ext : base;
    if (index.byId.has(candidate)) return candidate;
  }
  for (const idx of TRY_INDEX) {
    const candidate = path.posix.join(base, idx);
    if (index.byId.has(candidate)) return candidate;
  }
  // `./lib/config.mjs` imported as `./lib/config.js` and similar near-misses.
  const stem = base.replace(/\.[^./]+$/, '');
  for (const ext of TRY_EXTS.filter(Boolean)) {
    if (index.byId.has(stem + ext)) return stem + ext;
  }
  return null;
}

function resolveEdges(rawEdges, index, byFile) {
  const out = new Map();
  for (const edge of rawEdges) {
    // An inlined payload is not a dependency. Left in, a base64 favicon
    // becomes an "external module" with the whole blob as its name.
    if (/^(data:|blob:|about:|javascript:)/i.test(edge.to)) continue;
    let to = edge.to;
    let external = edge.external ?? false;

    if (edge.kind === 'nests') {
      // already a node id by construction
      external = false;
    } else if (edge.kind === 'extends' || edge.kind === 'implements') {
      // A type name, not a path. Resolve within the project by name.
      const hit = index.byId.get(to) ?? index.byName.get(to);
      if (hit) {
        to = hit.id;
        external = false;
      } else {
        external = true;
      }
    } else {
      const resolved = resolveSpecifier(to, edge.from, index);
      if (resolved) {
        to = resolved;
        external = false;
      } else {
        external = true;
        // An unresolved `std::fmt::Display` is a dependency on `std`. Folding
        // to the crate root keeps the external list one entry per crate
        // instead of one per imported item.
        if (edge.rustPath && to.includes('::')) to = to.split('::')[0];
      }
    }

    if (to === edge.from) continue; // self-import, nothing to draw

    // Collapse the three `use std::...` lines into one arrow, but keep the
    // first line number so a citation can still point somewhere real.
    const key = `${edge.from}|${to}|${edge.kind}`;
    const existing = out.get(key);
    if (existing) {
      existing.count++;
      if (edge.line && edge.line < existing.line) existing.line = edge.line;
      if (edge.label && !existing.labels.includes(edge.label)) existing.labels.push(edge.label);
      continue;
    }
    out.set(key, {
      from: edge.from,
      to,
      kind: edge.kind,
      external,
      line: edge.line ?? null,
      count: 1,
      labels: edge.label ? [edge.label] : [],
      spec: edge.to,
    });
  }
  return [...out.values()];
}
