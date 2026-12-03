/**
 * Stores. Three, split by what changes them:
 *   graph  — the scan result. Changes only on load / rescan.
 *   view   — what the user is looking at. Changes on navigation.
 *   cites  — the citation state, wrapping the Citations engine.
 */

import { cites } from './cite.mjs';
import { api } from './api.mjs';

export { cites };

/** Enough to pick an icon for a file that no longer exists on disk. */
function langFromExt(rel) {
  const ext = rel.slice(rel.lastIndexOf('.'));
  return { '.mjs': 'javascript', '.js': 'javascript', '.jsx': 'javascript', '.cjs': 'javascript',
    '.rs': 'rust', '.css': 'css', '.html': 'html' }[ext] ?? 'text';
}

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
    git: null,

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
        this.git = g.git ?? null;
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

    /** The diff entry for a file, or null when it is unchanged. */
    gitEntry(file) {
      return this.git?.files?.[file] ?? null;
    },

    /** Is diff mode even offerable? A clean checkout has nothing to show. */
    get hasDiff() {
      return Boolean(this.git?.dirty);
    },

    /** Files the diff touched, in scan order, plus the ones it removed. */
    get changedFiles() {
      const entries = this.git?.files ?? {};
      const out = this.files.filter((f) => entries[f.rel]);
      for (const rel of this.git?.deleted ?? []) {
        // A deleted file has no content and no symbols, so it can never be a
        // scanned file — but leaving it out of diff mode means the one change
        // you cannot see any other way is also the one cody hides.
        out.push({ rel, lang: langFromExt(rel), bytes: 0, changed: true, status: 'deleted', gone: true });
      }
      return out;
    },

    /**
     * What diff mode can actually show, which is not what git reports: a
     * changed Cargo.lock or README is a real change cody has no grammar for.
     * Counting git's total in the UI would leave two numbers on screen
     * disagreeing with each other.
     */
    get diffCounts() {
      const entries = this.git?.files ?? {};
      const shown = this.files.filter((f) => entries[f.rel]).length;
      return {
        shown,
        deleted: this.git?.deleted?.length ?? 0,
        unparsed: Object.keys(entries).length - shown,
      };
    },

    /** Changed files with no grammar — named, so the gap is visible. */
    get unparsedChanged() {
      const have = new Set(this.files.map((f) => f.rel));
      return Object.keys(this.git?.files ?? {}).filter((rel) => !have.has(rel)).sort();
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
    diff: false,            // diff mode: show only what the worktree changed
    primedDiff: false,      // the initial mode is decided once, on first load
    expandedGaps: [],       // folded runs of unchanged lines the user opened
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
    isGapOpen(key) { return this.expandedGaps.includes(key); },
    openGap(key) {
      if (!this.isGapOpen(key)) this.expandedGaps = [...this.expandedGaps, key];
    },
    /** Reveal the whole file at once — the escape hatch from folded reading. */
    unfoldAll(keys) { this.expandedGaps = [...new Set([...this.expandedGaps, ...keys])]; },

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
      // A gap key means nothing in a different file, and a stale one would
      // silently unfold a run of the new file that happens to share its bounds.
      if (this.file !== file) this.expandedGaps = [];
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
