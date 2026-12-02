import { test, expect, describe } from 'bun:test';
import { layout, boxSize, visibleMembers, BOX } from '../web/lib/layout.mjs';

const box = (id, members = 0, extra = {}) => ({
  id, name: id, kind: 'module', file: id, lang: 'javascript',
  line: 1, endLine: 10, stereotype: null,
  members: Array.from({ length: members }, (_, i) => ({
    id: `${id}#m${i}`, name: `m${i}`, kind: 'function', vis: '+',
    line: i + 1, endLine: i + 1, sig: '()',
  })),
  ...extra,
});

const edge = (from, to, kind = 'import') => ({ from, to, kind, external: false });

describe('box sizing', () => {
  test('long member lists collapse to a capped row count plus an overflow', () => {
    const { rows, overflow } = boxSize(box('a', 30));
    expect(rows).toHaveLength(BOX.maxRows);
    expect(overflow).toBe(30 - BOX.maxRows);
  });

  test('expanded shows everything', () => {
    const { rows, overflow } = boxSize(box('a', 30), { expanded: true });
    expect(rows).toHaveLength(30);
    expect(overflow).toBe(0);
  });

  test('dense mode drops member rows entirely and shrinks the box', () => {
    const normal = boxSize(box('a', 8));
    const dense = boxSize(box('a', 8), { dense: true });
    expect(dense.rows).toHaveLength(0);
    expect(dense.overflow).toBe(0);
    expect(dense.h).toBeLessThan(normal.h);
  });

  test('width is clamped between the min and max', () => {
    expect(boxSize(box('a')).w).toBeGreaterThanOrEqual(BOX.minW);
    const wide = box('a');
    wide.members = [{ id: 'x', name: 'y'.repeat(400), kind: 'function', vis: '+', line: 1, endLine: 1, sig: '()' }];
    expect(boxSize(wide).w).toBeLessThanOrEqual(BOX.maxW);
  });

  test('exported members sort ahead of private ones', () => {
    const n = box('a');
    n.members = [
      { id: 'a#p', name: 'p', vis: '-', line: 1, endLine: 1, kind: 'function' },
      { id: 'a#e', name: 'e', vis: '+', line: 9, endLine: 9, kind: 'function', exported: true },
      { id: 'a#u', name: 'u', vis: '+', line: 5, endLine: 5, kind: 'function' },
    ];
    expect(visibleMembers(n, true).map((m) => m.name)).toEqual(['e', 'u', 'p']);
  });
});

describe('layering', () => {
  test('dependencies land in deeper layers than their importers', () => {
    const g = { nodes: [box('a'), box('b'), box('c')], edges: [edge('a', 'b'), edge('b', 'c')] };
    const { boxes } = layout(g);
    const at = (id) => boxes.find((p) => p.node.id === id).layer;
    expect(at('a')).toBe(0);
    expect(at('b')).toBe(1);
    expect(at('c')).toBe(2);
  });

  test('a node is placed below its deepest importer, not its first', () => {
    // longest-path layering: shared is used by both a (layer 0) and b (layer 1)
    const g = {
      nodes: [box('a'), box('b'), box('shared')],
      edges: [edge('a', 'b'), edge('a', 'shared'), edge('b', 'shared')],
    };
    const { boxes } = layout(g);
    const at = (id) => boxes.find((p) => p.node.id === id).layer;
    expect(at('shared')).toBe(2);
  });

  test('a cycle still terminates and keeps both boxes', () => {
    const g = { nodes: [box('a'), box('b')], edges: [edge('a', 'b'), edge('b', 'a')] };
    const { boxes, edges } = layout(g);
    expect(boxes).toHaveLength(2);
    expect(edges.some((e) => e.isBack)).toBe(true);
  });

  test('a three-node cycle terminates', () => {
    const g = {
      nodes: [box('a'), box('b'), box('c')],
      edges: [edge('a', 'b'), edge('b', 'c'), edge('c', 'a')],
    };
    expect(layout(g).boxes).toHaveLength(3);
  });

  test('a self-edge does not hang the layering', () => {
    const g = { nodes: [box('a')], edges: [edge('a', 'a')] };
    expect(layout(g).boxes).toHaveLength(1);
  });

  test('edges to nodes outside the scope are dropped, not drawn to nowhere', () => {
    const g = { nodes: [box('a')], edges: [edge('a', 'gone')] };
    expect(layout(g).edges).toHaveLength(0);
  });

  test('every box lands at a positive origin with a measured extent', () => {
    const g = { nodes: [box('a', 4), box('b', 2)], edges: [edge('a', 'b')] };
    const { boxes, width, height } = layout(g);
    for (const p of boxes) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.y).toBeGreaterThan(0);
      expect(p.x + p.w).toBeLessThanOrEqual(width);
      expect(p.y + p.h).toBeLessThanOrEqual(height);
    }
  });

  test('every drawn edge gets a path', () => {
    const g = { nodes: [box('a'), box('b')], edges: [edge('a', 'b')] };
    for (const e of layout(g).edges) expect(e.path).toMatch(/^M /);
  });

  test('an empty graph does not throw', () => {
    const { boxes, width } = layout({ nodes: [], edges: [] });
    expect(boxes).toHaveLength(0);
    expect(Number.isFinite(width)).toBe(true);
  });

  test('LR flows along x where TB flows along y', () => {
    const g = { nodes: [box('a'), box('b')], edges: [edge('a', 'b')] };
    const tb = layout(g, { direction: 'TB' });
    const lr = layout(g, { direction: 'LR' });
    const span = (l) => {
      const [p, q] = ['a', 'b'].map((id) => l.boxes.find((x) => x.node.id === id));
      return { dx: Math.abs(q.x - p.x), dy: Math.abs(q.y - p.y) };
    };
    expect(span(tb).dy).toBeGreaterThan(span(tb).dx);
    expect(span(lr).dx).toBeGreaterThan(span(lr).dy);
  });
});
