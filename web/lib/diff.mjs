/**
 * Folding a file down to what changed.
 *
 * Pure, and deliberately kept out of the component: deciding which lines to
 * hide is the part worth testing, and the part most likely to be wrong at the
 * edges — a change on line 1, a change on the last line, two changes close
 * enough that the gap between them is not worth folding.
 *
 * The rule is: show every changed line, plus `context` lines around it, and
 * fold the rest into one clickable row per run. A gap shorter than `minGap` is
 * left alone, because collapsing two lines into a "2 unchanged lines" banner
 * costs a row to save a row and makes the file harder to read, not easier.
 */

/** Expand to inclusive ranges, merge anything touching, clip to the file. */
function normalize(ranges, total, pad) {
  const out = [];
  for (const [from, to] of ranges) {
    const lo = Math.max(1, Math.min(from, to) - pad);
    const hi = Math.min(total, Math.max(from, to) + pad);
    if (hi >= lo) out.push([lo, hi]);
  }
  out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const [lo, hi] of out) {
    const last = merged[merged.length - 1];
    if (last && lo <= last[1] + 1) {
      if (hi > last[1]) last[1] = hi;
    } else {
      merged.push([lo, hi]);
    }
  }
  return merged;
}

/**
 * @param {number} total   lines in the file
 * @param {Array<[number,number]>} ranges  changed line ranges
 * @param {{context?:number, minGap?:number, anchors?:number[]}} opts
 *        `anchors` are single lines that must stay visible even though nothing
 *        was added there — a pure deletion has no new line to highlight, and
 *        without an anchor the only evidence of it folds away.
 * @returns {Array<{type:'lines'|'gap', from:number, to:number, count:number, key:string}>}
 */
export function foldSegments(total, ranges, { context = 3, minGap = 4, anchors = [] } = {}) {
  if (!total || total < 1) return [];
  const all = [
    ...ranges,
    ...anchors.filter((n) => n >= 1 && n <= total).map((n) => [n, n]),
  ];
  if (!all.length) {
    return [{ type: 'gap', from: 1, to: total, count: total, key: `g1-${total}` }];
  }

  let keep = normalize(all, total, context);

  // Close any gap too short to be worth a banner.
  const closed = [keep[0]];
  for (let i = 1; i < keep.length; i++) {
    const prev = closed[closed.length - 1];
    const next = keep[i];
    if (next[0] - prev[1] - 1 < minGap) prev[1] = next[1];
    else closed.push(next);
  }
  keep = closed;

  const segs = [];
  let cursor = 1;
  for (const [lo, hi] of keep) {
    if (lo > cursor) {
      segs.push({ type: 'gap', from: cursor, to: lo - 1, count: lo - cursor, key: `g${cursor}-${lo - 1}` });
    }
    segs.push({ type: 'lines', from: lo, to: hi, count: hi - lo + 1, key: `l${lo}-${hi}` });
    cursor = hi + 1;
  }
  if (cursor <= total) {
    segs.push({ type: 'gap', from: cursor, to: total, count: total - cursor + 1, key: `g${cursor}-${total}` });
  }
  return segs;
}

/**
 * Re-emit segments with the named gaps turned back into lines.
 *
 * Clicking a banner has to reveal exactly the lines it was hiding, so the
 * expansion is keyed by the gap's own key rather than by index — an index
 * would shift the moment anything else expanded.
 */
export function applyExpanded(segs, expanded) {
  return segs.map((s) =>
    s.type === 'gap' && expanded.has(s.key) ? { ...s, type: 'lines' } : s,
  );
}

/** A set of every changed line number, for painting rows. */
export function changedLineSet(ranges) {
  const set = new Set();
  for (const [from, to] of ranges ?? []) {
    for (let n = from; n <= to; n++) set.add(n);
  }
  return set;
}

/**
 * Where deleted lines used to sit, keyed by the line they now precede.
 * git reports a pure deletion as "after new line N"; the marker belongs
 * above line N+1, and above line 1 when N is 0.
 */
export function removedBeforeMap(removals) {
  const map = new Map();
  for (const r of removals ?? []) {
    const at = (r.after ?? 0) + 1;
    map.set(at, (map.get(at) ?? 0) + r.count);
  }
  return map;
}

/** `+12 −3`, or null when there is nothing to show. */
export function diffBadge(entry) {
  if (!entry) return null;
  if (entry.status === 'untracked') return 'new';
  if (entry.whole) return entry.status;
  const parts = [];
  if (entry.plus) parts.push(`+${entry.plus}`);
  if (entry.minus) parts.push(`−${entry.minus}`);
  return parts.length ? parts.join(' ') : entry.status;
}
