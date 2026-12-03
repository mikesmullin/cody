/**
 * Source drill-down with line-range citation.
 *
 * The third citation kind, and the one that needs a gesture rather than a
 * click: click a line number to cite one line, click a second with shift held
 * to cite the range. Dragging the gutter does the same thing continuously.
 *
 * In diff mode the unchanged lines fold into one clickable banner per run, so
 * a 900-line file with three edits reads as three edits. Folding is only ever
 * presentational — the citation still carries the real line numbers, because
 * what an agent needs is the line in the file, not the line on screen.
 */

import { cites, itemForLines } from '../lib/cite.mjs';
import {
  foldSegments, applyExpanded, changedLineSet, removedBeforeMap,
} from '../lib/diff.mjs';

export function registerSource(M) {
  M.component('codySource', () => ({
    anchor: null,      // first line of a pending range
    hoverLine: null,
    dragging: false,

    get view() { return M.store('view'); },
    get cite() { return M.store('cite'); },
    get graph() { return M.store('graph'); },

    /** This file's diff entry, or null when it is unchanged. */
    get entry() { return this.graph.gitEntry(this.view.file); },

    /** Fold only when there is a diff for *this* file to fold around. */
    get diff() {
      return Boolean(this.view.diff && this.graph.hasDiff && this.entry);
    },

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

    /** Changed ranges for this file, whole-file changes included. */
    get ranges() {
      const e = this.entry;
      if (!e) return [];
      return e.whole ? [[1, this.view.sourceTotal || 1]] : e.added;
    },

    get segments() {
      const e = this.entry;
      const anchors = (e?.removals ?? []).map((r) => (r.after ?? 0) + 1);
      return applyExpanded(
        foldSegments(this.view.sourceTotal, this.ranges, { anchors }),
        new Set(this.view.expandedGaps),
      );
    },

    get rows() {
      const marks = this.marks;
      const from = this.view.sourceFrom;
      const lines = this.view.sourceLines;
      const line = (no) => ({
        type: 'line', key: 'l' + no, no,
        text: lines[no - from] === '' ? ' ' : lines[no - from],
        mark: marks.get(no) ?? null,
      });

      if (!this.diff) return lines.map((_, i) => line(from + i));

      const changed = changedLineSet(this.ranges);
      const removed = removedBeforeMap(this.entry.removals);
      const out = [];
      for (const seg of this.segments) {
        if (seg.type === 'gap') {
          out.push({
            type: 'gap', key: seg.key, from: seg.from, to: seg.to, count: seg.count,
          });
          continue;
        }
        for (let no = seg.from; no <= seg.to; no++) {
          const gone = removed.get(no);
          if (gone) out.push({ type: 'removed', key: 'x' + no, at: no, count: gone });
          out.push({ ...line(no), changed: changed.has(no) });
        }
      }
      // A deletion at the very end of the file sits after the last line, so it
      // has no following row to hang off.
      const tail = removed.get(this.view.sourceTotal + 1);
      if (tail) {
        out.push({ type: 'removed', key: 'xtail', at: this.view.sourceTotal + 1, count: tail });
      }
      return out;
    },

    get foldedCount() {
      return this.diff
        ? this.segments.filter((s) => s.type === 'gap').reduce((n, s) => n + s.count, 0)
        : 0;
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
      if (row.type !== 'line') return `src-${row.type}`;
      return [
        'src-row',
        row.mark ? 'has-mark' : '',
        row.changed ? 'is-changed' : '',
        this.inPending(row.no) ? 'pending' : '',
        this.citedLine(row.no) ? 'cited' : '',
        this.view.gotoLine === row.no ? 'target' : '',
      ].filter(Boolean).join(' ');
    },

    // --- folding -------------------------------------------------------------

    openGap(row) {
      this.view.openGap(row.key);
      M.redraw();
    },

    unfoldAll() {
      this.view.unfoldAll(this.segments.filter((s) => s.type === 'gap').map((s) => s.key));
      M.redraw();
    },

    gapLabel(row) {
      return `${row.count} unchanged line${row.count === 1 ? '' : 's'}`;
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
        changedLines: row.mark.changedLines,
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
<div class="source" :class="diff ? 'folded' : ''">
  <div class="source-head">
    <i class="ph ph-file-code"></i>
    <span class="path" x-text="view.file"></span>
    <span class="meta" x-text="view.sourceTotal + ' lines'"></span>
    <span x-show="diff" class="diff-chip">
      <i class="ph ph-git-diff"></i>
      <span x-text="entry ? (entry.status === 'untracked' ? 'new file' : '+' + entry.plus + ' −' + entry.minus) : ''"></span>
    </span>
    <span class="grow"></span>
    <button type="button" class="tool" x-show="foldedCount" @click="unfoldAll()"
            :title="'Show the ' + foldedCount + ' folded line(s)'">
      <i class="ph ph-arrows-out-line-vertical"></i> unfold</button>
    <button type="button" class="tool" @click="view.setPane('diagram')">
      <i class="ph ph-diamonds-four"></i> diagram</button>
  </div>

  <p x-show="view.sourceError" class="source-error" x-text="view.sourceError"></p>

  <div class="source-body" @mouseleave="dragging = false">
    <div x-for="row in rows" :key="row.key" :class="rowClass(row)"
         :data-line="row.no || ''">

      <template x-if="row.type === 'line'">
        <div class="row-inner"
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
      </template>

      <template x-if="row.type === 'gap'">
        <div class="row-inner fold" @click="openGap(row)"
             :title="'Show lines ' + row.from + '–' + row.to">
          <span class="gutter"><i class="ph ph-dots-three-vertical"></i></span>
          <code class="code fold-label" x-text="gapLabel(row)"></code>
        </div>
      </template>

      <template x-if="row.type === 'removed'">
        <div class="row-inner">
          <span class="gutter"><i class="ph ph-minus"></i></span>
          <code class="code removed-label"
                x-text="row.count + ' line' + (row.count === 1 ? '' : 's') + ' removed'"></code>
        </div>
      </template>
    </div>
  </div>
</div>`,
  }));
}
