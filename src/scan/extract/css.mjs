/**
 * CSS -> UML-ish.
 *
 * CSS has no classifiers, so forcing a class diagram onto it would be a lie.
 * What a reader actually wants to cite is "this rule" and "this token", so the
 * stylesheet is one box whose members are its rules and custom properties, and
 * the real structure (@media, @supports) becomes a box per at-rule block.
 */

import { makeNode, symbolId, VIS } from '../model.mjs';

const line = (n) => n.startPosition.row + 1;
const endLine = (n) => n.endPosition.row + 1;

/** `.a, .b > c:hover` tidied onto one line for a member row. */
function selectorText(node) {
  return node.text.replace(/\s+/g, ' ').replace(/\s*,\s*/g, ', ').trim();
}

export function extract({ rel, source, root, lang }) {
  const sheet = makeNode({
    id: rel,
    name: rel.split('/').pop(),
    kind: 'stylesheet',
    file: rel,
    lang,
    line: 1,
    endLine: source.split('\n').length,
  });
  const nodes = [sheet];
  const edges = [];
  const used = new Set();

  /** Custom properties are the design tokens — the thing worth citing. */
  function tokens(block, target) {
    for (const decl of block.namedChildren) {
      if (decl.type !== 'declaration') continue;
      const first = decl.namedChildren[0];
      if (first?.type !== 'property_name' || !first.text.startsWith('--')) continue;
      const value = decl.namedChildren.slice(1).map((c) => c.text).join(' ').replace(/\s+/g, ' ');
      const id = symbolId(target.id, first.text);
      if (used.has(id)) continue;
      used.add(id);
      target.members.push({
        id,
        name: first.text,
        kind: 'custom-property',
        vis: VIS.public,
        line: line(decl),
        endLine: endLine(decl),
        returns: value.trim() || undefined,
      });
    }
  }

  function addRule(node, target) {
    const selectors = node.childForFieldName('selectors')
      ?? node.namedChildren.find((c) => c.type === 'selectors');
    const block = node.childForFieldName('body')
      ?? node.namedChildren.find((c) => c.type === 'block');
    if (!selectors) return;
    const text = selectorText(selectors);
    const id = symbolId(target.id, text);
    const declCount = block
      ? block.namedChildren.filter((c) => c.type === 'declaration').length
      : 0;
    if (!used.has(id)) {
      used.add(id);
      target.members.push({
        id,
        name: text,
        kind: 'selector',
        vis: VIS.public,
        line: line(node),
        endLine: endLine(node),
        // the count is the weight of the rule at a glance
        returns: declCount ? `${declCount} decl` : undefined,
      });
    }
    if (block) tokens(block, target);
  }

  function walk(node, target) {
    for (const child of node.namedChildren) {
      switch (child.type) {
        case 'rule_set':
          addRule(child, target);
          break;

        case 'import_statement': {
          // tree-sitter-css gives @import its own node type, not at_rule, in
          // both the `url(...)` and bare-string spellings.
          const url = /url\(\s*['"]?([^'")]+)/.exec(child.text)?.[1]
            ?? /@import\s+['"]([^'"]+)/.exec(child.text)?.[1];
          if (url) {
            edges.push({
              from: rel, to: url, kind: 'import',
              external: /^https?:/.test(url), line: line(child),
            });
          }
          break;
        }

        case 'charset_statement':
        case 'namespace_statement': {
          const head = child.text.replace(/\s+/g, ' ').replace(/;$/, '').trim();
          target.members.push({
            id: symbolId(target.id, head),
            name: head,
            kind: 'at-rule',
            vis: VIS.public,
            line: line(child),
            endLine: endLine(child),
          });
          break;
        }

        case 'media_statement':
        case 'supports_statement':
        case 'keyframes_statement':
        case 'at_rule': {
          // An at-rule with a body is a scope: it gets a box so its rules are
          // not silently flattened in with the unconditional ones.
          const block = child.namedChildren.find(
            (c) => c.type === 'block' || c.type === 'keyframe_block_list',
          );
          const head = child.text.slice(0, block ? block.startIndex - child.startIndex : undefined)
            .replace(/\s+/g, ' ').trim();
          if (!block) {
            // @import / @charset / @use — a dependency or a bare directive.
            const url = /url\(\s*['"]?([^'")]+)/.exec(child.text)?.[1]
              ?? /@import\s+['"]([^'"]+)/.exec(child.text)?.[1];
            if (url) {
              edges.push({ from: rel, to: url, kind: 'import', external: false, line: line(child) });
            } else {
              target.members.push({
                id: symbolId(target.id, head),
                name: head,
                kind: 'at-rule',
                vis: VIS.public,
                line: line(child),
                endLine: endLine(child),
              });
            }
            break;
          }
          const box = makeNode({
            id: symbolId(rel, head),
            name: head,
            kind: 'stylesheet',
            stereotype: head.split(/[\s(]/)[0].replace('@', '') || 'at-rule',
            file: rel,
            lang,
            line: line(child),
            endLine: endLine(child),
            owner: rel,
          });
          nodes.push(box);
          walk(block, box);
          break;
        }

        case 'keyframe_block': {
          const sel = child.namedChildren[0];
          if (sel) {
            target.members.push({
              id: symbolId(target.id, sel.text),
              name: sel.text,
              kind: 'selector',
              vis: VIS.public,
              line: line(child),
              endLine: endLine(child),
            });
          }
          break;
        }

        case 'declaration':
          break; // handled by tokens()

        default:
          if (child.namedChildCount) walk(child, target);
      }
    }
  }

  walk(root, sheet);
  return { nodes, edges };
}
