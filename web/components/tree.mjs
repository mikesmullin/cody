/**
 * The sidebar: directories -> files -> symbols.
 *
 * The tree is where high-level browsing actually happens (the diagram is for
 * relationships), so symbol rows here are citable too — clicking a function in
 * the tree while armed cites exactly what clicking it in the diagram would.
 *
 * In diff mode the tree is the list of files the worktree touched, and the
 * symbols under each are narrowed to the ones a changed line falls inside. A
 * changed file whose edit landed between symbols (an import, a comment) shows
 * as a file row with nothing under it, which is the honest answer rather than
 * an empty-looking bug.
 */

import { cites, itemForNode, itemForMember } from '../lib/cite.mjs';
import { diffBadge } from '../lib/diff.mjs';

/** Group the scanned files into a nested directory tree. */
function buildTree(files) {
  const root = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.rel.split('/');
    const fileName = parts.pop();
    let cur = root;
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!cur.dirs.has(part)) {
        cur.dirs.set(part, { name: part, path: acc, dirs: new Map(), files: [] });
      }
      cur = cur.dirs.get(part);
    }
    cur.files.push({ ...f, name: fileName });
  }
  return root;
}

/**
 * Flatten to rows so the template is one x-for instead of a recursive one.
 * `byFile` is passed in rather than read off the store: writing an index onto
 * reactive state from inside a render getter re-triggers the redraw that is
 * computing it, which is an infinite loop, not a cache.
 */
function flatten(dir, depth, out, ctx) {
  const { view, byFile, forceOpen, diff, entries } = ctx;
  for (const sub of [...dir.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
    // A search overrides collapse. Otherwise typing in the filter box while
    // the tree is shut returns a list of folder names — the matches are all
    // hidden behind exactly the state the filter is meant to see past.
    const collapsed = forceOpen ? false : view.isCollapsed(sub.path);
    out.push({ type: 'dir', key: 'd:' + sub.path, name: sub.name, path: sub.path, depth, collapsed });
    if (!collapsed) flatten(sub, depth + 1, out, ctx);
  }
  for (const f of dir.files) {
    const entry = entries[f.rel] ?? null;
    out.push({
      type: 'file', key: 'f:' + f.rel, name: f.name, path: f.rel, lang: f.lang, depth,
      gone: f.gone ?? false,
      status: f.gone ? 'deleted' : entry?.status ?? null,
      badge: f.gone ? 'gone' : diffBadge(entry),
    });
    if (f.gone) continue; // nothing on disk, so nothing to list under it
    if (!forceOpen && view.isCollapsed('file:' + f.rel)) continue;
    const nodes = byFile.get(f.rel) ?? [];
    for (const node of nodes) {
      // The module box repeats the filename; show its members directly under
      // the file rather than a box row that says the same thing twice.
      const isModuleBox = node.id === f.rel;
      const members = diff ? node.members.filter((m) => m.changed) : node.members;
      // A box whose own lines are untouched is not part of this diff, and
      // neither are its members by definition — skip the whole box.
      if (diff && !isModuleBox && !node.changed && !members.length) continue;
      if (!isModuleBox) {
        out.push({
          type: 'box', key: 'b:' + node.id, name: node.name, id: node.id,
          kind: node.kind, stereotype: node.stereotype, depth: depth + 1, node,
          changed: Boolean(node.changed),
        });
      }
      for (const m of members) {
        out.push({
          type: 'member', key: 'm:' + m.id, name: m.name, id: m.id,
          kind: m.kind, vis: m.vis, line: m.line, sig: m.sig,
          depth: depth + (isModuleBox ? 1 : 2), node, member: m,
          changed: Boolean(m.changed),
        });
      }
    }
  }
}

/**
 * Every row the sidebar shows, built from plain data.
 *
 * Exported and pure so the filtering rules — search overriding collapse, diff
 * mode narrowing to changed symbols — can be tested without a DOM or a store.
 */
export function treeRows({ files, nodes, view, query = '', diff = false, entries = {} }) {
  const byFile = new Map();
  for (const n of nodes) {
    if (!byFile.has(n.file)) byFile.set(n.file, []);
    byFile.get(n.file).push(n);
  }
  const q = query.trim().toLowerCase();
  const matching = q
    ? files.filter((f) =>
      f.rel.toLowerCase().includes(q)
      || (byFile.get(f.rel) ?? []).some((n) =>
        n.name.toLowerCase().includes(q)
        || n.members.some((m) => m.name.toLowerCase().includes(q))))
    : files;
  const out = [];
  flatten(buildTree(matching), 0, out, {
    view, byFile, forceOpen: Boolean(q), diff, entries,
  });
  return out;
}

/**
 * Every collapsible key in a file list: one per directory, one per file.
 *
 * A file is collapsible because it holds symbols, so "collapse all" folds
 * those away too — folding only directories would still leave a few hundred
 * member rows on screen, which is the thing being escaped. Exported and pure
 * so it can be tested without a DOM.
 */
export function collapsibleKeys(files) {
  const keys = [];
  const dirs = new Set();
  for (const f of files) {
    const parts = f.rel.split('/');
    parts.pop();
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      if (!dirs.has(acc)) { dirs.add(acc); keys.push(acc); }
    }
    keys.push('file:' + f.rel);
  }
  return keys;
}

const LANG_ICON = {
  javascript: 'ph-file-js', rust: 'ph-file-code',
  css: 'ph-file-css', html: 'ph-file-html',
};
const KIND_ICON = {
  function: 'ph-function', method: 'ph-function', getter: 'ph-arrow-square-out',
  setter: 'ph-arrow-square-in', field: 'ph-circle', constant: 'ph-lock-simple',
  variant: 'ph-git-branch', selector: 'ph-paint-brush', 'at-rule': 'ph-at',
  'custom-property': 'ph-palette', element: 'ph-brackets-angle',
  class: 'ph-cube', struct: 'ph-cube', trait: 'ph-plugs', enum: 'ph-list-numbers',
  module: 'ph-package', stylesheet: 'ph-paint-roller', document: 'ph-file-html',
};

export function registerTree(M) {
  M.component('codyTree', () => ({
    get graph() { return M.store('graph'); },
    get view() { return M.store('view'); },
    get cite() { return M.store('cite'); },

    get diff() { return this.view.diff && this.graph.hasDiff; },

    get listed() {
      return this.diff ? this.graph.changedFiles : this.graph.files;
    },

    get rows() {
      return treeRows({
        files: this.listed,
        nodes: this.graph.nodes,
        view: this.view,
        query: this.view.query,
        diff: this.diff,
        entries: this.graph.git?.files ?? {},
      });
    },

    get collapsibleKeys() {
      return collapsibleKeys(this.listed);
    },

    get allCollapsed() {
      const keys = this.collapsibleKeys;
      if (!keys.length) return false;
      const have = new Set(this.view.collapsedDirs);
      return keys.every((k) => have.has(k));
    },

    get countLabel() {
      return this.diff
        ? `${this.graph.diffCounts.shown} changed`
        : `${this.listed.length} files`;
    },

    get unparsed() {
      return this.diff ? this.graph.unparsedChanged : [];
    },

    get unparsedNote() {
      const n = this.unparsed;
      const head = n.slice(0, 3).join(', ');
      return `${n.length} changed file${n.length === 1 ? '' : 's'} cody cannot parse: ` +
        `${head}${n.length > 3 ? `, +${n.length - 3} more` : ''}`;
    },

    toggleAll() {
      this.view.collapsedDirs = this.allCollapsed ? [] : this.collapsibleKeys;
    },

    indent(row) { return `padding-left:${8 + row.depth * 13}px`; },
    langIcon(lang) { return LANG_ICON[lang] ?? 'ph-file'; },
    kindIcon(kind) { return KIND_ICON[kind] ?? 'ph-dot'; },

    rowClass(row) {
      const id = row.id ?? row.path;
      // A file row cites its module box, whose id *is* the path — so the mark
      // has to key off the same id the click uses, not only off `row.id`.
      const citable = row.type === 'file' ? row.path : row.id;
      return [
        'row', `r-${row.type}`,
        this.view.scope === row.path ? 'scoped' : '',
        this.view.focusId === id ? 'focused' : '',
        row.gone ? 'is-gone' : '',
        row.status ? `st-${row.status}` : '',
        // Only worth marking outside diff mode: in it, every row is changed.
        !this.diff && row.changed ? 'is-changed' : '',
        citable && cites.has(citable) ? 'cited-now'
          : citable && cites.citedAnywhere(citable) ? 'cited-prev' : '',
      ].filter(Boolean).join(' ');
    },

    clickDir(row) {
      if (this.cite.armed) return;
      this.view.toggleDir(row.path);
    },

    scopeTo(row, ev) {
      ev.stopPropagation();
      this.view.scope = this.view.scope === row.path ? 'all' : row.path;
      window.dispatchEvent(new CustomEvent('cody:fit'));
    },

    clickFile(row) {
      if (row.gone) return; // no content, no symbols, nothing to open or cite
      if (this.cite.armed) {
        const node = this.graph.node(row.path);
        if (node) cites.toggle(itemForNode(node), 'click');
        return;
      }
      this.view.toggleDir('file:' + row.path);
      this.view.focus(row.path);
      window.dispatchEvent(new CustomEvent('cody:fit'));
    },

    clickBox(row) {
      if (this.cite.armed) {
        cites.toggle(itemForNode(row.node), 'click');
        return;
      }
      this.view.focus(row.id);
    },

    clickMember(row) {
      if (this.cite.armed) {
        cites.toggle(itemForMember(row.node, row.member), 'click');
        return;
      }
      this.view.openSource(row.node.file, row.line);
    },

    template: `
<div class="tree">
  <div class="tree-search">
    <i class="ph ph-magnifying-glass"></i>
    <input type="search" placeholder="filter symbols…" x-model="view.query"
           spellcheck="false" />
    <button type="button" x-show="view.query" @click="view.query = ''" title="Clear">
      <i class="ph ph-x"></i></button>
  </div>

  <div x-show="view.scope !== 'all'" class="scope-chip">
    <i class="ph ph-crop"></i>
    <span x-text="view.scope"></span>
    <button type="button" @click="view.scope = 'all'" title="Clear scope">
      <i class="ph ph-x"></i></button>
  </div>

  <div class="tree-tools">
    <button type="button" class="tree-tool" @click="toggleAll()"
            :title="allCollapsed ? 'Expand all (every folder and file)' : 'Collapse all (every folder and file)'">
      <i class="ph" :class="allCollapsed ? 'ph-arrows-out-line-vertical' : 'ph-arrows-in-line-vertical'"></i>
      <span x-text="allCollapsed ? 'expand all' : 'collapse all'"></span>
    </button>
    <span class="tree-count" :class="diff ? 'on' : ''" x-text="countLabel"></span>
  </div>

  <div x-show="unparsed.length" class="tree-note" :title="unparsed.join('\n')">
    <i class="ph ph-info"></i>
    <span x-text="unparsedNote"></span>
  </div>

  <div class="tree-rows">
    <div x-for="row in rows" :key="row.key" :class="rowClass(row)" :style="indent(row)"
         :data-sym="row.id || ''">

      <template x-if="row.type === 'dir'">
        <div class="row-inner" @click="clickDir(row)">
          <i class="ph caret" :class="row.collapsed ? 'ph-caret-right' : 'ph-caret-down'"></i>
          <i class="ph ph-folder dim"></i>
          <span class="label" x-text="row.name"></span>
          <button type="button" class="scope-btn" @click="scopeTo(row, $event)"
                  title="Scope the diagram to this folder">
            <i class="ph ph-crop"></i></button>
        </div>
      </template>

      <template x-if="row.type === 'file'">
        <div class="row-inner" @click="clickFile(row)">
          <i class="ph" :class="row.gone ? 'ph-file-x' : langIcon(row.lang)"></i>
          <span class="label" x-text="row.name"></span>
          <span x-show="row.badge" class="diff-badge" x-text="row.badge"></span>
          <button type="button" class="scope-btn" x-show="!row.gone"
                  @click="scopeTo(row, $event)"
                  title="Scope the diagram to this file">
            <i class="ph ph-crop"></i></button>
        </div>
      </template>

      <template x-if="row.type === 'box'">
        <div class="row-inner" @click="clickBox(row)">
          <i class="ph" :class="kindIcon(row.kind)"></i>
          <span class="label" x-text="row.name"></span>
          <span x-show="row.stereotype" class="stereo"
                x-text="'«' + row.stereotype + '»'"></span>
        </div>
      </template>

      <template x-if="row.type === 'member'">
        <div class="row-inner" @click="clickMember(row)">
          <span class="vis" x-text="row.vis"></span>
          <i class="ph" :class="kindIcon(row.kind)"></i>
          <span class="label" x-text="row.name"></span>
          <span class="line" x-text="':' + row.line"></span>
        </div>
      </template>
    </div>
  </div>
</div>`,
  }));
}
