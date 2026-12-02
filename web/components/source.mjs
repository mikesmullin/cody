/**
 * Source drill-down with line-range citation.
 *
 * The third citation kind, and the one that needs a gesture rather than a
 * click: click a line number to cite one line, click a second with shift held
 * to cite the range. Dragging the gutter does the same thing continuously.
 */

import { cites, itemForLines } from '../lib/cite.mjs';

export function registerSource(M) {
  M.component('codySource', () => ({
    anchor: null,      // first line of a pending range
    hoverLine: null,
    dragging: false,

    get view() { return M.store('view'); },
    get cite() { return M.store('cite'); },
    get graph() { return M.store('graph'); },

    /** Members of this file, so a line can be labelled with its symbol. */
    get marks() {
      const map = new Map();
      for (const node of this.graph.nodesInFile(this.view.file)) {
        for (const m of node.members) {
          if (!map.has(m.line)) map.set(m.line, m);
        }
      }
      return map;
    },

    get rows() {
      const marks = this.marks;
      return this.view.sourceLines.map((text, i) => {
        const no = this.view.sourceFrom + i;
        return { no, text: text === '' ? ' ' : text, mark: marks.get(no) ?? null };
      });
    },

    /** Is this line inside the pending or a cited range? */
    inPending(no) {
      if (this.anchor == null || this.hoverLine == null) return false;
      const lo = Math.min(this.anchor, this.hoverLine);
      const hi = Math.max(this.anchor, this.hoverLine);
      return no >= lo && no <= hi;
    },

    citedLine(no) {
      const file = this.view.file;
      for (const g of cites.groups.values()) {
        for (const item of g.items.values()) {
          if (item.file === file && no >= item.from && no <= item.to) return true;
        }
      }
      return false;
    },

    rowClass(row) {
      return [
        'src-row',
        row.mark ? 'has-mark' : '',
        this.inPending(row.no) ? 'pending' : '',
        this.citedLine(row.no) ? 'cited' : '',
        this.view.gotoLine === row.no ? 'target' : '',
      ].filter(Boolean).join(' ');
    },

    // --- citation gesture ---------------------------------------------------

    downLine(row, ev) {
      if (!this.cite.armed) {
        // Not armed: clicking the gutter is just a focus, cheap and harmless.
        this.anchor = row.no;
        this.hoverLine = row.no;
        return;
      }
      ev.preventDefault();
      if (ev.shiftKey && this.anchor != null) {
        this.citeRange(this.anchor, row.no);
        return;
      }
      this.dragging = true;
      this.anchor = row.no;
      this.hoverLine = row.no;
    },

    overLine(row) {
      if (this.dragging) this.hoverLine = row.no;
    },

    upLine(row) {
      if (!this.dragging) return;
      this.dragging = false;
      this.citeRange(this.anchor, row.no ?? this.anchor);
    },

    citeRange(a, b) {
      const from = Math.min(a, b);
      const to = Math.max(a, b);
      const code = this.view.sourceLines.slice(
        from - this.view.sourceFrom,
        to - this.view.sourceFrom + 1,
      );
      cites.toggle(itemForLines(this.view.file, from, to, code), 'line-range');
      // Keep the anchor: shift-clicking a later line should extend from the
      // line you just cited. Clearing it made the second half of the gesture
      // (click a line, shift-click its end) silently impossible.
      this.anchor = from;
      this.hoverLine = null;
    },

    /** Cite the whole symbol a line belongs to — one click, no dragging. */
    citeMark(row, ev) {
      ev.stopPropagation();
      if (!row.mark) return;
      const node = this.graph.nodesInFile(this.view.file)
        .find((n) => n.members.some((m) => m.id === row.mark.id));
      if (!node) return;
      const code = this.view.sourceLines.slice(
        row.mark.line - this.view.sourceFrom,
        row.mark.endLine - this.view.sourceFrom + 1,
      );
      cites.toggle({
        id: row.mark.id,
        kind: row.mark.kind,
        name: row.mark.name,
        file: node.file,
        from: row.mark.line,
        to: row.mark.endLine,
        sig: row.mark.sig,
        returns: row.mark.returns,
        vis: row.mark.vis,
        exported: row.mark.exported,
        async: row.mark.async,
        code: code.length <= 40 ? code : undefined,
      }, 'symbol');
    },

    init() {
      // Scroll the requested line into view once the rows exist.
      requestAnimationFrame(() => {
        const line = this.view.gotoLine;
        if (!line) return;
        document
          .querySelector(`.src-row[data-line="${line}"]`)
          ?.scrollIntoView({ block: 'center' });
      });
    },

    template: `
<div class="source">
  <div class="source-head">
    <i class="ph ph-file-code"></i>
    <span class="path" x-text="view.file"></span>
    <span class="meta" x-text="view.sourceTotal + ' lines'"></span>
    <button type="button" class="tool" @click="view.setPane('diagram')">
      <i class="ph ph-diamonds-four"></i> diagram</button>
  </div>

  <p x-show="view.sourceError" class="source-error" x-text="view.sourceError"></p>

  <div class="source-body" @mouseleave="dragging = false">
    <div x-for="row in rows" :key="row.no" :class="rowClass(row)" :data-line="row.no"
         @mousedown="downLine(row, $event)"
         @mouseenter="overLine(row)"
         @mouseup="upLine(row)">
      <span class="gutter" x-text="row.no"></span>
      <button type="button" x-show="row.mark" class="mark-btn"
              @click="citeMark(row, $event)"
              :title="'Cite ' + (row.mark ? row.mark.name : '')">
        <i class="ph ph-crosshair"></i>
      </button>
      <code class="code" x-text="row.text"></code>
    </div>
  </div>
</div>`,
  }));
}
