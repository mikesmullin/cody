/**
 * Layered layout for the UML canvas (Sugiyama, trimmed to what a code graph
 * actually needs).
 *
 * Real codebases have cycles — two modules importing each other is normal, and
 * a longest-path layering would not terminate on one. So layering runs over a
 * DAG with back-edges removed by DFS, and the removed edges are still drawn,
 * just marked so the renderer can show them curving back.
 *
 * Pure: takes the graph, returns coordinates. No DOM, so it is testable and
 * can be re-run on filter changes without touching the canvas.
 */

export const BOX = {
  padX: 12,
  headerH: 34,
  stereoH: 15,
  rowH: 18,
  minW: 160,
  maxW: 360,
  charW: 6.6,       // ~11px monospace advance
  gapX: 48,
  gapY: 72,
  maxRows: 8,       // rows shown before a "+n more" row
  // A layer is a row, and a row of 24 boxes is 7700px wide — which fits a
  // window at 16%, where nothing is legible. Wide layers wrap into several
  // rows instead, at a width chosen to land the whole canvas near this aspect
  // ratio. Diff mode made this urgent (its boxes are mostly unconnected, so
  // they all pile into layer 0) but it applies just as much to a large clean
  // project, which laid out 39,000px wide.
  aspect: 1.7,
  minWrap: 1300,    // below this, wrapping costs more than it saves
};

/** Cheap text measure — a monospace advance beats a canvas round-trip here. */
function textW(s, charW = BOX.charW) {
  return (s?.length ?? 0) * charW;
}

export function boxSize(node, { expanded = false, dense = false } = {}) {
  // Dense mode is the zoomed-out reading: headers and edges only. Member rows
  // at 40% are a grey smear that costs height without being legible, and the
  // question at that scale is "what depends on what", not "what are the args".
  if (dense) {
    const w = Math.min(BOX.maxW, Math.max(BOX.minW, textW(node.name, 7.4) + BOX.padX * 2 + 10));
    return { w, h: BOX.headerH + (node.stereotype ? BOX.stereoH : 0) - 4, rows: [], overflow: 0 };
  }
  const rows = visibleMembers(node, expanded);
  const overflow = node.members.length - rows.length;
  const widest = Math.max(
    textW(node.name, 7.4),
    ...rows.map((m) => textW(`${m.vis} ${m.name}${m.sig ?? ''}${m.returns ? ': ' + m.returns : ''}`)),
    node.stereotype ? textW(`«${node.stereotype}»`) : 0,
  );
  const w = Math.min(BOX.maxW, Math.max(BOX.minW, widest + BOX.padX * 2 + 10));
  const h = BOX.headerH
    + (node.stereotype ? BOX.stereoH : 0)
    + rows.length * BOX.rowH
    + (overflow > 0 ? BOX.rowH : 0)
    + 8;
  return { w, h, rows, overflow };
}

/** Exported/public members first — the diagram should lead with the API. */
export function visibleMembers(node, expanded) {
  const sorted = [...node.members].sort((a, b) => {
    const ax = a.exported ? 0 : a.vis === '+' ? 1 : 2;
    const bx = b.exported ? 0 : b.vis === '+' ? 1 : 2;
    if (ax !== bx) return ax - bx;
    return a.line - b.line;
  });
  return expanded ? sorted : sorted.slice(0, BOX.maxRows);
}

/**
 * @param {{nodes:Array,edges:Array}} graph
 * @param {{expanded?:Set<string>, direction?:'TB'|'LR'}} opts
 */
export function layout(graph, {
  expanded = new Set(), direction = 'TB', dense = false, wrap = true, wrapAt = null,
} = {}) {
  const nodes = graph.nodes.filter(Boolean);
  const ids = new Set(nodes.map((n) => n.id));
  // Only edges between boxes we are drawing can take part in layering.
  const edges = graph.edges.filter((e) => ids.has(e.from) && ids.has(e.to));

  const out = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));

  // --- break cycles: DFS, any edge back to a node on the current stack is a
  // back-edge. Drawn, but not allowed to influence the layering.
  const back = new Set();
  {
    const adj = new Map(nodes.map((n) => [n.id, []]));
    for (const e of edges) adj.get(e.from).push(e);
    const state = new Map(); // 0 unvisited, 1 on stack, 2 done
    const visit = (id) => {
      state.set(id, 1);
      for (const e of adj.get(id) ?? []) {
        const s = state.get(e.to) ?? 0;
        if (s === 1) back.add(e);
        else if (s === 0) visit(e.to);
      }
      state.set(id, 2);
    };
    for (const n of nodes) if (!state.get(n.id)) visit(n.id);
  }

  for (const e of edges) {
    if (back.has(e)) continue;
    out.get(e.from).push(e.to);
    indeg.set(e.to, indeg.get(e.to) + 1);
  }

  // --- layer by longest path from the sources (Kahn order).
  const layer = new Map(nodes.map((n) => [n.id, 0]));
  const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
  const deg = new Map(indeg);
  const order = [];
  while (queue.length) {
    const id = queue.shift();
    order.push(id);
    for (const to of out.get(id)) {
      layer.set(to, Math.max(layer.get(to), layer.get(id) + 1));
      deg.set(to, deg.get(to) - 1);
      if (deg.get(to) === 0) queue.push(to);
    }
  }
  // Anything left sat in a cycle the back-edge pass did not fully linearize.
  for (const n of nodes) if (!order.includes(n.id)) layer.set(n.id, layer.get(n.id) ?? 0);

  // --- group into layers, then order within each layer by barycenter to cut
  // crossings. Two passes is the usual cost/benefit sweet spot.
  const layers = [];
  for (const n of nodes) {
    const l = layer.get(n.id);
    (layers[l] ??= []).push(n);
  }
  for (let i = 0; i < layers.length; i++) layers[i] ??= [];

  const pos = new Map();
  layers.forEach((row, l) => row.forEach((n, i) => pos.set(n.id, i)));
  const preds = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (back.has(e)) continue;
    preds.get(e.to).push(e.from);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let l = 1; l < layers.length; l++) {
      layers[l].sort((a, b) => bary(a) - bary(b) || a.name.localeCompare(b.name));
      layers[l].forEach((n, i) => pos.set(n.id, i));
    }
  }
  function bary(n) {
    const ps = preds.get(n.id).map((p) => pos.get(p)).filter((v) => v !== undefined);
    if (!ps.length) return pos.get(n.id) ?? 0;
    return ps.reduce((a, b) => a + b, 0) / ps.length;
  }

  // --- coordinates. Sizes come first since a layer's extent depends on them.
  const sized = new Map(
    nodes.map((n) => [n.id, boxSize(n, { expanded: expanded.has(n.id), dense })]),
  );

  const placed = [];
  let cursor = 0;
  const horizontal = direction === 'LR';
  const gapAlong = horizontal ? BOX.gapY : BOX.gapX;
  const gapDepth = horizontal ? BOX.gapX : BOX.gapY;
  const alongOf = (s) => (horizontal ? s.h : s.w);
  const depthOf = (s) => (horizontal ? s.w : s.h);

  // Pick the wrap width from the layout's own totals, not from the window:
  // fitting already learned the hard way that deciding layout from the
  // viewport and then fitting to it is bistable. Solving
  // W / ((A/W) * d) = aspect for W gives W = sqrt(aspect * A * d), where A is
  // the total along-extent of every box and d the average layer depth.
  const totalAlong = nodes.reduce((sum, n) => sum + alongOf(sized.get(n.id)) + gapAlong, 0);
  const avgDepth = layers.length
    ? layers.reduce(
      (sum, row) => sum + Math.max(...row.map((n) => depthOf(sized.get(n.id))), 0) + gapDepth,
      0,
    ) / layers.length
    : 0;
  const limit = wrapAt ?? (wrap
    ? Math.max(BOX.minWrap, Math.sqrt(BOX.aspect * totalAlong * avgDepth))
    : Infinity);

  layers.forEach((row, layerIndex) => {
    // Split the layer into as many rows as it takes to stay under `limit`,
    // keeping the barycenter order so a wrapped layer still reads left to
    // right. A box wider than the limit gets a row to itself rather than
    // being dropped.
    const chunks = [];
    let chunk = [];
    let used = 0;
    for (const n of row) {
      const span = alongOf(sized.get(n.id)) + gapAlong;
      if (chunk.length && used + span > limit) {
        chunks.push(chunk);
        chunk = [];
        used = 0;
      }
      chunk.push(n);
      used += span;
    }
    if (chunk.length) chunks.push(chunk);

    for (const part of chunks) {
      const sizes = part.map((n) => sized.get(n.id));
      const along = sizes.reduce((sum, s) => sum + alongOf(s) + gapAlong, 0) - gapAlong;
      const depth = Math.max(...sizes.map(depthOf), 0);
      let off = -along / 2;
      part.forEach((n, i) => {
        const s = sizes[i];
        placed.push({
          node: n,
          x: horizontal ? cursor : off,
          y: horizontal ? off : cursor,
          w: s.w,
          h: s.h,
          rows: s.rows,
          overflow: s.overflow,
          layer: layerIndex,
        });
        off += alongOf(s) + gapAlong;
      });
      cursor += depth + gapDepth;
    }
  });

  // --- normalise to a positive origin and compute the content extent.
  const minX = Math.min(...placed.map((p) => p.x), 0);
  const minY = Math.min(...placed.map((p) => p.y), 0);
  const pad = 40;
  for (const p of placed) {
    p.x += -minX + pad;
    p.y += -minY + pad;
  }
  const width = Math.max(...placed.map((p) => p.x + p.w), 0) + pad;
  const height = Math.max(...placed.map((p) => p.y + p.h), 0) + pad;

  const byId = new Map(placed.map((p) => [p.node.id, p]));
  const routed = edges.map((e) => ({
    ...e,
    isBack: back.has(e),
    path: route(byId.get(e.from), byId.get(e.to), back.has(e), horizontal),
  })).filter((e) => e.path);

  return { boxes: placed, edges: routed, width, height, layers: layers.length, byId };
}

/**
 * An orthogonal-ish path between two boxes. Edges leave the bottom and enter
 * the top (or right/left in LR), which is what makes a layered diagram read as
 * layered; a straight centre-to-centre line would cross its own boxes.
 */
function route(from, to, isBack, horizontal) {
  if (!from || !to) return null;
  const f = anchor(from, to, horizontal);
  const t = anchor(to, from, horizontal);

  if (isBack) {
    // Bow the back-edge out to the side so it is visibly a cycle, not a
    // dependency drawn backwards.
    const side = horizontal ? 0 : Math.max(from.x + from.w, to.x + to.w) + 36;
    if (horizontal) {
      const below = Math.max(from.y + from.h, to.y + to.h) + 28;
      return `M ${f.x} ${f.y} C ${f.x} ${below} ${t.x} ${below} ${t.x} ${t.y}`;
    }
    return `M ${f.x} ${f.y} C ${side} ${f.y} ${side} ${t.y} ${t.x} ${t.y}`;
  }

  const mid = horizontal ? (f.x + t.x) / 2 : (f.y + t.y) / 2;
  return horizontal
    ? `M ${f.x} ${f.y} C ${mid} ${f.y} ${mid} ${t.y} ${t.x} ${t.y}`
    : `M ${f.x} ${f.y} C ${f.x} ${mid} ${t.x} ${mid} ${t.x} ${t.y}`;
}

/** The point on `box`'s edge facing `other`. */
function anchor(box, other, horizontal) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const ocx = other.x + other.w / 2;
  const ocy = other.y + other.h / 2;
  if (horizontal) {
    return { x: ocx > cx ? box.x + box.w : box.x, y: cy };
  }
  return { x: cx, y: ocy > cy ? box.y + box.h : box.y };
}
