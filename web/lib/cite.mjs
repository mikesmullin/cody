/**
 * Citation groups and the clipboard block — cody's reason to exist.
 *
 * Modelled on hilite's contract (`e` arms, click toggles, `n` starts the next
 * group, the whole aggregate goes to the clipboard as one fenced block) because
 * the muscle memory should carry over. What changes is *what* a citation is:
 * hilite cites a DOM region by xpath, cody cites a symbol by id. An agent can
 * act on `src/agent.mjs#chatCompletions  (function, 467-535)` directly — it
 * names a file, a line range and a signature, so the agent can open exactly
 * that code without guessing which `chatCompletions` was meant.
 *
 * Citations are retained per group and the report is rebuilt from the retained
 * data, never re-read from the current view — so a group cited before a filter
 * changed still renders exactly as it was cited.
 */

export const VERSION = '0.1.0';

export class Citations {
  constructor({ root = '', tool = `cody v${VERSION}` } = {}) {
    this.root = root;
    this.tool = tool;
    /**
     * What the user was looking at when they cited. In diff mode this is the
     * difference between "look at this function" and "look at what I just
     * changed in this function", and the agent cannot infer it from the ids.
     */
    this.mode = null;
    this.groupNo = 1;
    /** groupNo -> { via, when, items: Map<id, item> } */
    this.groups = new Map();
    this.listeners = new Set();
    this.last = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    for (const fn of this.listeners) fn(this);
  }

  current() {
    let g = this.groups.get(this.groupNo);
    if (!g) {
      g = { no: this.groupNo, via: null, when: null, items: new Map() };
      this.groups.set(this.groupNo, g);
    }
    return g;
  }

  has(id) {
    return this.current().items.has(id);
  }

  /** Is this id cited in any group? Cited-elsewhere renders differently. */
  citedAnywhere(id) {
    for (const g of this.groups.values()) if (g.items.has(id)) return true;
    return false;
  }

  /**
   * Toggle one citation in the current group.
   * @param {object} item  { id, kind, name, file, from, to, sig, extra }
   * @returns {'added'|'removed'}
   */
  toggle(item, via = 'click') {
    const g = this.current();
    if (g.items.has(item.id)) {
      g.items.delete(item.id);
      this._touch(g, via);
      this._emit();
      return 'removed';
    }
    g.items.set(item.id, { ...item });
    this._touch(g, via);
    this._emit();
    return 'added';
  }

  add(items, via = 'click') {
    const g = this.current();
    for (const item of [].concat(items)) {
      if (!g.items.has(item.id)) g.items.set(item.id, { ...item });
    }
    this._touch(g, via);
    this._emit();
  }

  _touch(g, via) {
    g.via = via;
    g.when = new Date().toISOString();
    g.mode = this.mode;
  }

  /** Clear the current group's citations; the group number does not advance. */
  clearCurrent() {
    this.groups.delete(this.groupNo);
    this._emit();
  }

  /** Keep what is cited, start the next group. */
  nextGroup() {
    // An empty current group would leave a hole in the numbering.
    if (this.current().items.size === 0) return this.groupNo;
    this.groupNo++;
    this._emit();
    return this.groupNo;
  }

  /** Drop everything, back to group 1. */
  reset() {
    this.groups.clear();
    this.groupNo = 1;
    this.last = null;
    this._emit();
  }

  counts() {
    let total = 0;
    let present = 0;
    for (const g of this.groups.values()) {
      if (!g.items.size) continue;
      present++;
      total += g.items.size;
    }
    return { groups: present, total, current: this.current().items.size, groupNo: this.groupNo };
  }

  /** Every cited id, for painting the canvas. */
  citedIds() {
    const ids = new Set();
    for (const g of this.groups.values()) for (const id of g.items.keys()) ids.add(id);
    return ids;
  }

  /**
   * The aggregate report, unfenced. Groups keep their numbers (a skipped group
   * leaves a gap) so `(2)` in a chat always means the same citation.
   */
  report() {
    const lines = ['# cody reference', ''];
    const nos = [...this.groups.keys()].sort((a, b) => a - b);
    for (const no of nos) {
      const g = this.groups.get(no);
      if (!g.items.size) continue;
      lines.push(`## [${no}] Citation Group`, '');
      lines.push(`root:    ${this.root}`);
      lines.push(`when:    ${g.when}`);
      lines.push(`tool:    ${this.tool}`);
      lines.push(`via:     ${g.via}`);
      if (g.mode) lines.push(`scope:   ${g.mode}`);
      lines.push(`matched: ${g.items.size} symbol(s)`);
      lines.push('');
      for (const item of g.items.values()) lines.push(...renderItem(item));
      lines.push('');
    }
    if (nos.every((no) => !this.groups.get(no).items.size)) {
      lines.push('(nothing cited)');
    }
    return lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  }

  /** The fenced block that actually goes to the clipboard. */
  block() {
    return '```\n' + this.report() + '\n```';
  }

  async copy() {
    const text = this.block();
    const count = this.counts().total;
    let ok = false;
    try {
      // Needs a secure context and focus; localhost counts as secure.
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      ok = legacyCopy(text);
    }
    this.last = { text, count, at: new Date().toISOString(), ok };
    this._emit();
    return this.last;
  }
}

/**
 * The one citation engine the whole UI shares. It lives here rather than in
 * the store module because it is not m.js state: it owns its own notification
 * and its own clipboard, and the store merely mirrors its counts for display.
 */
export const cites = new Citations();

/** `44-47, 51` — twinned with the same helper in src/scan/git.mjs, which
 * serves the CLI; src and web cannot import across each other cleanly. */
export function formatRanges(ranges) {
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}

function renderItem(item) {
  const out = [];
  const where = item.from === item.to
    ? `${item.file}:${item.from}`
    : `${item.file}:${item.from}-${item.to}`;
  out.push(`- sym:    ${item.id}`);
  const flags = [
    item.exported ? 'exported' : null,
    item.async ? 'async' : null,
    item.static ? 'static' : null,
    item.vis && item.vis !== '+' ? `visibility ${item.vis}` : null,
  ].filter(Boolean);
  out.push(`  kind:   ${item.kind}${flags.length ? ` (${flags.join(', ')})` : ''}`);
  out.push(`  file:   ${where}`);
  if (item.changedLines?.length) {
    // The most useful line in the whole block when reviewing a diff: it tells
    // the agent which part of the symbol is new, not merely that it is dirty.
    out.push(`  changed: lines ${formatRanges(item.changedLines)}`);
  }
  if (item.sig) out.push(`  sig:    ${item.name}${item.sig}${item.returns ? ` -> ${item.returns}` : ''}`);
  else if (item.returns) out.push(`  type:   ${item.returns}`);
  if (item.stereotype) out.push(`  uml:    «${item.stereotype}»`);
  if (item.members) out.push(`  members: ${item.members}`);
  if (item.code) {
    out.push('  code:   |');
    for (const line of item.code) out.push(`    ${line}`);
  }
  return out;
}

/** Clipboard fallback for a context where the async API is unavailable. */
function legacyCopy(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

/** Build a citation item from a box node. */
export function itemForNode(node) {
  return {
    id: node.id,
    kind: node.kind,
    name: node.name,
    file: node.file,
    from: node.line,
    to: node.endLine,
    vis: node.vis,
    stereotype: node.stereotype,
    changedLines: node.changedLines,
    // In diff mode the diagram hands over a node whose members are only the
    // changed ones; `memberCount` is the real total, so the citation can say
    // "3 of 41" instead of claiming the type has three members.
    members: node.members?.length
      ? (node.memberCount && node.memberCount !== node.members.length
        ? `${node.members.length} of ${node.memberCount}`
        : `${node.members.length}`)
      : undefined,
  };
}

/** Build a citation item from a member row. */
export function itemForMember(node, member) {
  return {
    id: member.id,
    kind: member.kind,
    name: member.name,
    file: node.file,
    from: member.line,
    to: member.endLine,
    sig: member.sig,
    returns: member.returns,
    vis: member.vis,
    exported: member.exported,
    async: member.async,
    static: member.static,
    changedLines: member.changedLines,
  };
}

/** Build a citation item from a line range in the source view. */
export function itemForLines(file, from, to, code) {
  return {
    id: from === to ? `${file}:L${from}` : `${file}:L${from}-L${to}`,
    kind: 'line-range',
    name: `L${from}${from === to ? '' : `-L${to}`}`,
    file,
    from,
    to,
    code,
  };
}
