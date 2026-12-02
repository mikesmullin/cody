/**
 * HTML -> UML-ish.
 *
 * A document is a box; its members are the landmarks worth citing — elements
 * carrying an id, a class, or semantic weight (header/main/section/nav/form).
 * Every div in a 2000-line page is not a member; the ones someone named are.
 *
 * The genuinely useful UML here is the edges: <link href>, <script src> and
 * <img src> are what wires a page to the rest of the project.
 */

import { makeNode, symbolId, VIS } from '../model.mjs';

const line = (n) => n.startPosition.row + 1;
const endLine = (n) => n.endPosition.row + 1;

const SEMANTIC = new Set([
  'html', 'head', 'body', 'header', 'footer', 'main', 'nav', 'aside',
  'section', 'article', 'form', 'table', 'dialog', 'template', 'svg', 'canvas',
]);

function attrs(startTag) {
  const out = {};
  for (const a of startTag.namedChildren) {
    if (a.type !== 'attribute') continue;
    const name = a.namedChildren.find((c) => c.type === 'attribute_name')?.text;
    const raw = a.namedChildren.find(
      (c) => c.type === 'quoted_attribute_value' || c.type === 'attribute_value',
    );
    if (!name) continue;
    const value = raw
      ? (raw.namedChildren.find((c) => c.type === 'attribute_value')?.text ?? raw.text)
          .replace(/^['"]|['"]$/g, '')
      : '';
    out[name.toLowerCase()] = value;
  }
  return out;
}

export function extract({ rel, source, root, lang }) {
  const doc = makeNode({
    id: rel,
    name: rel.split('/').pop(),
    kind: 'document',
    file: rel,
    lang,
    line: 1,
    endLine: source.split('\n').length,
  });
  const nodes = [doc];
  const edges = [];
  const used = new Set();

  function walk(node, depth) {
    for (const child of node.namedChildren) {
      if (child.type !== 'element' && child.type !== 'script_element' && child.type !== 'style_element') {
        if (child.namedChildCount) walk(child, depth);
        continue;
      }
      const startTag = child.namedChildren.find(
        (c) => c.type === 'start_tag' || c.type === 'self_closing_tag',
      );
      if (!startTag) {
        walk(child, depth);
        continue;
      }
      const tag = startTag.namedChildren.find((c) => c.type === 'tag_name')?.text?.toLowerCase();
      const a = attrs(startTag);

      // Edges: what this document pulls in.
      if (tag === 'link' && a.href) {
        edges.push({
          from: rel, to: a.href, kind: 'styles', external: /^https?:/.test(a.href),
          label: a.rel || 'link', line: line(child),
        });
      }
      if ((tag === 'script' || child.type === 'script_element') && a.src) {
        edges.push({
          from: rel, to: a.src, kind: 'scripts', external: /^https?:/.test(a.src),
          label: 'script', line: line(child),
        });
      }
      if (tag === 'img' && a.src && !a.src.startsWith('data:')) {
        edges.push({
          from: rel, to: a.src, kind: 'uses', external: /^https?:/.test(a.src),
          label: 'img', line: line(child),
        });
      }

      // Members: named or semantic landmarks only.
      const named = a.id || a.class;
      if (tag && (named || SEMANTIC.has(tag))) {
        let label = tag;
        if (a.id) label += `#${a.id}`;
        else if (a.class) label += `.${a.class.trim().split(/\s+/).join('.')}`;
        const id = symbolId(rel, `${label}@${line(child)}`);
        if (!used.has(id)) {
          used.add(id);
          doc.members.push({
            id,
            name: label,
            kind: 'element',
            vis: a.id ? VIS.public : VIS.package,
            line: line(child),
            endLine: endLine(child),
            depth,
            sig: a.role ? `[role=${a.role}]` : undefined,
          });
        }
      }
      walk(child, depth + 1);
    }
  }

  walk(root, 0);
  return { nodes, edges };
}
