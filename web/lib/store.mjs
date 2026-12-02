/**
 * Stores. Three, split by what changes them:
 *   graph  — the scan result. Changes only on load / rescan.
 *   view   — what the user is looking at. Changes on navigation.
 *   cites  — the citation state, wrapping the Citations engine.
 */

import { cites } from './cite.mjs';
import { api } from './api.mjs';

export { cites };

export function registerStores(M) {
  M.store('graph', {
    loading: true,
    error: null,
    root: '',
    name: '',
    nodes: [],
    edges: [],
    files: [],
    errors: [],
    counts: null,
    langs: {},

    async load(rescan = false) {
      this.loading = true;
      this.error = null;
      try {
        const g = await api.graph(rescan);
        this.root = g.root;
        this.name = g.root.split('/').filter(Boolean).pop() ?? g.root;
        this.nodes = g.nodes;
        this.edges = g.edges;
        this.files = g.files;
        this.errors = g.errors;
        this.counts = g.counts;
        this.langs = g.langs;
        this.generatedAt = g.generatedAt;
      } catch (err) {
        this.error = err.message;
      }
      this.loading = false;
    },

    node(id) {
      return this.nodes.find((n) => n.id === id) ?? null;
    },

    /** Boxes that belong to one file, module box first. */
    nodesInFile(file) {
      return this.nodes.filter((n) => n.file === file);
    },

    member(id) {
      for (const n of this.nodes) {
        const m = n.members.find((x) => x.id === id);
        if (m) return { node: n, member: m };
      }
      return null;
    },
  });

  M.store('view', {
    pane: 'diagram',        // 'diagram' | 'source' | 'issues'
    scope: 'all',           // 'all' | a directory prefix | a file
    focusId: null,          // the box under inspection
    hoverId: null,
    file: null,             // source pane: which file
    sourceFrom: 1,
    sourceTo: 1,
    sourceLines: [],
    sourceTotal: 0,
    sourceError: null,
    primedCollapse: false,  // the tree starts shut; set once, on first load
    expanded: [],           // box ids showing every member
    direction: 'TB',
    showExternal: false,
    query: '',
    collapsedDirs: [],

    isExpanded(id) { return this.expanded.includes(id); },
    toggleExpand(id) {
      this.expanded = this.isExpanded(id)
        ? this.expanded.filter((x) => x !== id)
        : [...this.expanded, id];
    },
    isCollapsed(dir) { return this.collapsedDirs.includes(dir); },
    toggleDir(dir) {
      this.collapsedDirs = this.isCollapsed(dir)
        ? this.collapsedDirs.filter((x) => x !== dir)
        : [...this.collapsedDirs, dir];
    },

    setPane(pane) { this.pane = pane; },

    focus(id) {
      this.focusId = id;
      this.pane = 'diagram';
    },

    /** Open the source pane at a file, optionally scrolled to a line. */
    async openSource(file, line = null) {
      this.pane = 'source';
      this.file = file;
      this.sourceError = null;
      try {
        const res = await api.source(file);
        this.sourceLines = res.lines;
        this.sourceTotal = res.total;
        this.sourceFrom = res.from;
        this.sourceTo = res.to;
        this.gotoLine = line;
      } catch (err) {
        this.sourceError = err.message;
        this.sourceLines = [];
      }
    },
  });
}

export function registerCiteStore(M) {
  M.store('cite', {
    armed: false,
    groupNo: 1,
    total: 0,
    inGroup: 0,
    groups: 0,
    flash: null,
    lastCopyOk: null,

    sync() {
      const c = cites.counts();
      this.groupNo = c.groupNo;
      this.total = c.total;
      this.inGroup = c.current;
      this.groups = c.groups;
    },
  });
}
