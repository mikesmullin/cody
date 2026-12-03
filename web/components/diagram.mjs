/**
 * The UML canvas.
 *
 * m.js renders the SVG from the template and owns every structural change
 * (boxes appearing, members expanding, citation marks). Pan and zoom do NOT go
 * through a redraw — they mutate one `transform` attribute on the root <g>
 * directly, which is the only way a drag stays at frame rate. That split is the
 * whole performance story: m.js for the tree, direct DOM for the hot value.
 *
 * Every box and every member row is an addressable click target carrying its
 * symbol id, because citation mode has to be able to cite exactly what the
 * pointer is over — the lesson hilite learned the hard way is that hover and
 * click must never disagree.
 *
 * Diff mode narrows the canvas to the boxes a changed line falls inside, and
 * each of those boxes to its changed members. That is done by substituting the
 * node list the layout sees rather than by teaching the layout about git: the
 * layout's job is coordinates, and it should stay that way.
 */

import { layout, BOX } from '../lib/layout.mjs';
import { cites, itemForNode, itemForMember } from '../lib/cite.mjs';

const EDGE_STYLE = {
  import: { cls: 'e-import', marker: 'arrow' },
  nests: { cls: 'e-nests', marker: 'diamond' },
  extends: { cls: 'e-extends', marker: 'triangle' },
  implements: { cls: 'e-implements', marker: 'triangle' },
  styles: { cls: 'e-styles', marker: 'arrow' },
  scripts: { cls: 'e-scripts', marker: 'arrow' },
  uses: { cls: 'e-uses', marker: 'arrow' },
};

export function registerDiagram(M) {
  M.component('codyDiagram', () => ({
    // --- viewport, kept out of m.js state on purpose (see the header note)
    zoom: 1,
    panX: 0,
    panY: 0,
    dragging: false,
    _start: null,
    _gEl: null,
    // Reactive, unlike zoom itself: crossing the threshold is a structural
    // change (boxes lose their member rows and relayout), which is m.js's job.
    // The zoom *value* stays out of state so a drag never triggers a redraw.
    dense: false,

    get graph() { return M.store('graph'); },
    get view() { return M.store('view'); },
    get cite() { return M.store('cite'); },

    get diff() { return this.view.diff && this.graph.hasDiff; },

    /** Boxes in scope, after diff mode, the sidebar's scope and the search box. */
    get scoped() {
      const g = this.graph;
      const v = this.view;
      let nodes = g.nodes;
      if (this.diff) {
        // Only what the diff touched, and inside each box only the members it
        // touched — so a 40-method type reads as the three methods you edited.
        // `memberCount` keeps the original total, because a citation that says
        // "3 members" of a 40-member class would be a lie.
        nodes = nodes
          .filter((n) => n.changed)
          .map((n) => ({ ...n, members: n.members.filter((m) => m.changed), memberCount: n.members.length }));
      }
      if (v.scope && v.scope !== 'all') {
        nodes = nodes.filter((n) => n.file === v.scope || n.file.startsWith(v.scope + '/'));
      }
      const q = v.query.trim().toLowerCase();
      if (q) {
        nodes = nodes.filter((n) =>
          n.name.toLowerCase().includes(q)
          || n.file.toLowerCase().includes(q)
          || n.members.some((m) => m.name.toLowerCase().includes(q)));
      }
      return nodes;
    },

    get laid() {
      const nodes = this.scoped;
      const ids = new Set(nodes.map((n) => n.id));
      const edges = this.graph.edges.filter(
        (e) => ids.has(e.from) && (ids.has(e.to) || (this.view.showExternal && e.external)),
      );
      return layout(
        { nodes, edges },
        {
          expanded: new Set(this.view.expanded),
          direction: this.view.direction,
          dense: this.dense,
        },
      );
    },

    rowY(box, i) {
      return box.y
        + BOX.headerH
        + (box.node.stereotype ? BOX.stereoH : 0)
        + i * BOX.rowH;
    },

    memberLabel(m) {
      const sig = m.sig ?? '';
      const ret = m.returns ? `: ${m.returns}` : '';
      let label = `${m.vis} ${m.name}${sig}${ret}`;
      if (label.length > 50) label = label.slice(0, 49) + '…';
      return label;
    },

    boxClass(box) {
      const id = box.node.id;
      return [
        'box',
        `k-${box.node.kind}`,
        this.view.focusId === id ? 'focused' : '',
        // Outside diff mode this is the only hint that a box is dirty; inside
        // it, every box is, so marking them all would say nothing.
        !this.diff && box.node.changed ? 'is-changed' : '',
        cites.has(id) ? 'cited-now' : cites.citedAnywhere(id) ? 'cited-prev' : '',
      ].filter(Boolean).join(' ');
    },

    memberClass(m) {
      return [
        'mem',
        `mk-${m.kind}`,
        m.exported ? 'is-export' : '',
        m.static ? 'is-static' : '',
        !this.diff && m.changed ? 'is-changed' : '',
        cites.has(m.id) ? 'cited-now' : cites.citedAnywhere(m.id) ? 'cited-prev' : '',
      ].filter(Boolean).join(' ');
    },

    edgeClass(e) {
      return [
        'edge',
        EDGE_STYLE[e.kind]?.cls ?? 'e-uses',
        e.isBack ? 'is-back' : '',
        e.external ? 'is-ext' : '',
        this.view.focusId && (e.from === this.view.focusId || e.to === this.view.focusId)
          ? 'is-lit' : '',
      ].filter(Boolean).join(' ');
    },

    marker(e) {
      return `url(#m-${EDGE_STYLE[e.kind]?.marker ?? 'arrow'})`;
    },

    // --- interaction -------------------------------------------------------

    clickBox(box, ev) {
      ev.stopPropagation();
      if (this.cite.armed) {
        cites.toggle(itemForNode(box.node), 'click');
        return;
      }
      this.view.focus(box.node.id);
    },

    clickMember(box, m, ev) {
      ev.stopPropagation();
      if (this.cite.armed) {
        cites.toggle(itemForMember(box.node, m), 'click');
        return;
      }
      // Not citing: a member row is a jump to its source.
      this.view.openSource(box.node.file, m.line);
    },

    clickOverflow(box, ev) {
      ev.stopPropagation();
      this.view.toggleExpand(box.node.id);
    },

    hoverBox(box) { this.view.hoverId = box.node.id; },
    hoverMember(m) { this.view.hoverId = m.id; },
    leave() { this.view.hoverId = null; },

    // --- pan / zoom: one attribute, written directly ------------------------

    /** Below this, member rows stop being readable and start being noise. */
    DENSE_AT: 0.62,

    _apply() {
      // Deliberately not a redraw. One setAttribute per frame keeps the drag
      // smooth no matter how many boxes are on screen.
      this._gEl?.setAttribute(
        'transform',
        `translate(${this.panX} ${this.panY}) scale(${this.zoom})`,
      );
      // The one exception: crossing the dense threshold changes what the boxes
      // *are*, so hand that back to m.js. It fires on a threshold crossing,
      // not per frame, so a drag still costs one attribute write.
      const shouldBeDense = this.zoom < this.DENSE_AT;
      if (shouldBeDense !== this.dense) {
        this.dense = shouldBeDense;
        M.redraw();
      }
      // Kept out of the template (see the note on the empty span) so this
      // write is not undone by the next redraw.
      const label = document.getElementById('zoom-label');
      if (label) label.textContent = `${Math.round(this.zoom * 100)}%`;
    },

    down(ev) {
      const middle = ev.button === 1;
      if (ev.button !== 0 && !middle) return;

      // Left-drag pans the background only: over a box the left button belongs
      // to selecting and citing. Middle-drag pans from anywhere, boxes
      // included — that is the whole point of having it, since on a dense
      // diagram the background you are allowed to grab can be nowhere near
      // where you want to drag from.
      if (!middle && ev.target.closest?.('.box')) return;

      // Chrome and Firefox open their autoscroll widget on a middle press;
      // without this the page starts auto-scrolling mid-pan.
      if (middle) ev.preventDefault();

      this.dragging = true;
      this._start = { x: ev.clientX - this.panX, y: ev.clientY - this.panY };
      this._gEl = ev.currentTarget.querySelector('#canvas-root');
      ev.currentTarget.classList.add('panning');
    },

    move(ev) {
      if (!this.dragging) return;
      this.panX = ev.clientX - this._start.x;
      this.panY = ev.clientY - this._start.y;
      this._apply();
    },

    up(ev) {
      this.dragging = false;
      ev.currentTarget.classList.remove('panning');
    },

    wheel(ev) {
      ev.preventDefault();
      this._gEl ??= ev.currentTarget.querySelector('#canvas-root');
      const prev = this.zoom;
      const next = Math.min(3, Math.max(0.15, prev * (ev.deltaY < 0 ? 1.12 : 1 / 1.12)));
      // Zoom about the pointer, so the thing under the cursor stays put.
      const rect = ev.currentTarget.getBoundingClientRect();
      const mx = ev.clientX - rect.left;
      const my = ev.clientY - rect.top;
      this.panX = mx - ((mx - this.panX) * next) / prev;
      this.panY = my - ((my - this.panY) * next) / prev;
      this.zoom = next;
      this._apply();
    },

    zoomBy(f) {
      this.zoom = Math.min(3, Math.max(0.15, this.zoom * f));
      this._apply();
    },

    fit() {
      const host = document.getElementById('canvas-host');
      if (!host) return;

      // Fitting and dense mode are genuinely bistable: the dense layout is
      // small enough to fit at a zoom that says "you don't need dense", while
      // the full layout needs a zoom that says "you do". Iterating flips
      // between the two forever and leaves the zoom computed for whichever
      // mode it is no longer in.
      //
      // So decide once, from the full layout only: if showing member rows
      // would require zooming below the legibility threshold, go dense — then
      // fit whatever that decision produced. Deterministic, and it always
      // ends with the zoom and the layout agreeing.
      const wasDense = this.dense;
      this.dense = false;
      const full = this.laid;
      if (!full.width) { this.dense = wasDense; return; }
      const fullZoom = Math.min(host.clientWidth / full.width, host.clientHeight / full.height);
      this.dense = fullZoom * 0.95 < this.DENSE_AT;

      const l = this.laid;
      const z = Math.min(1.4, Math.max(0.15,
        Math.min(host.clientWidth / l.width, host.clientHeight / l.height) * 0.95));
      this.zoom = z;
      this.panX = (host.clientWidth - l.width * z) / 2;
      this.panY = 24;
      this._apply();
      M.redraw();
    },

    init() {
      // Fit once the first layout has real sizes.
      requestAnimationFrame(() => {
        this._gEl = document.getElementById('canvas-root');
        this.fit();
        this._apply();
      });
      this._onFit = () => this.fit();
      window.addEventListener('cody:fit', this._onFit);
    },

    destroy() {
      // x-show remounts this component when the pane changes; without the
      // removal each remount left another listener bound to a dead instance.
      if (this._onFit) window.removeEventListener('cody:fit', this._onFit);
    },

    template: `
<div id="canvas-host" class="canvas-host"
     @mousedown="down($event)" @mousemove="move($event)"
     @mouseup="up($event)" @mouseleave="up($event)"
     @wheel="wheel($event)" @click="view.focusId = null">

  <div class="canvas-tools">
    <button type="button" class="tool" @click="zoomBy(1.2)" title="Zoom in">
      <i class="ph ph-magnifying-glass-plus"></i></button>
    <button type="button" class="tool" @click="zoomBy(1/1.2)" title="Zoom out">
      <i class="ph ph-magnifying-glass-minus"></i></button>
    <button type="button" class="tool" @click="fit()" title="Fit to window">
      <i class="ph ph-corners-out"></i></button>
    <button type="button" class="tool"
            @click="view.direction = view.direction === 'TB' ? 'LR' : 'TB'"
            :title="'Flow: ' + view.direction">
      <i class="ph ph-flow-arrow"></i></button>
    <span id="zoom-label" class="zoom-label"></span>
  </div>

  <svg class="canvas" :width="laid.width" :height="laid.height"
       :viewBox="'0 0 ' + laid.width + ' ' + laid.height"
       preserveAspectRatio="xMidYMin meet">
    <defs>
      <marker id="m-arrow" viewBox="0 0 10 10" refX="9" refY="5"
              markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M 0 0 L 10 5 L 0 10 z" class="mk-fill" />
      </marker>
      <marker id="m-triangle" viewBox="0 0 12 12" refX="11" refY="6"
              markerWidth="10" markerHeight="10" orient="auto-start-reverse">
        <path d="M 0 0 L 12 6 L 0 12 z" class="mk-hollow" />
      </marker>
      <marker id="m-diamond" viewBox="0 0 14 10" refX="13" refY="5"
              markerWidth="11" markerHeight="9" orient="auto-start-reverse">
        <path d="M 0 5 L 7 0 L 14 5 L 7 10 z" class="mk-fill" />
      </marker>
    </defs>

    <g id="canvas-root">
      <!-- edges first: they must sit under the boxes -->
      <g class="edges">
        <path x-for="e in laid.edges" :key="e.from + '>' + e.to + e.kind"
              :class="edgeClass(e)" :d="e.path"
              :marker-end="marker(e)" />
      </g>

      <g class="boxes">
        <g x-for="box in laid.boxes" :key="box.node.id" :class="boxClass(box)"
           :data-sym="box.node.id"
           @mouseenter="hoverBox(box)" @mouseleave="leave()"
           @click="clickBox(box, $event)">

          <rect class="box-bg" :x="box.x" :y="box.y" :width="box.w" :height="box.h"
                rx="7" ry="7" />

          <!-- header -->
          <text class="box-name" :x="box.x + box.w / 2" :y="box.y + 21"
                text-anchor="middle" x-text="box.node.name"></text>
          <text x-show="box.node.stereotype" class="box-stereo"
                :x="box.x + box.w / 2" :y="box.y + 33"
                text-anchor="middle"
                x-text="'«' + box.node.stereotype + '»'"></text>
          <line class="box-rule" :x1="box.x" :y1="box.y + 34 + (box.node.stereotype ? 15 : 0) - 6"
                :x2="box.x + box.w" :y2="box.y + 34 + (box.node.stereotype ? 15 : 0) - 6" />

          <!-- members -->
          <g x-for="(m, i) in box.rows" :key="m.id" :class="memberClass(m)"
             :data-sym="m.id"
             @mouseenter="hoverMember(m)"
             @click="clickMember(box, m, $event)">
            <rect class="mem-hit" :x="box.x + 1" :y="rowY(box, i) - 13"
                  :width="box.w - 2" :height="18" />
            <text class="mem-text" :x="box.x + 10" :y="rowY(box, i)"
                  x-text="memberLabel(m)"></text>
          </g>

          <!-- overflow row -->
          <g x-show="box.overflow > 0" class="mem mem-more"
             @click="clickOverflow(box, $event)">
            <rect class="mem-hit" :x="box.x + 1" :y="rowY(box, box.rows.length) - 13"
                  :width="box.w - 2" :height="18" />
            <text class="mem-text more" :x="box.x + 10" :y="rowY(box, box.rows.length)"
                  x-text="'+ ' + box.overflow + ' more'"></text>
          </g>
        </g>
      </g>
    </g>
  </svg>

  <div x-show="!laid.boxes.length" class="canvas-empty">
    <i class="ph ph-crosshair"></i>
    <p x-text="view.query ? 'Nothing matches “' + view.query + '”' : 'No symbols in scope'"></p>
  </div>
</div>`,
  }));
}
