/**
 * Rust -> UML. The language this mapping actually fits.
 *
 * struct/enum  -> classifier box
 * trait        -> interface box («trait»)
 * impl T for S -> realization edge S ..|> T, and S gains the methods
 * impl S       -> inherent methods merged into S's box
 * mod          -> a box for free functions, and a namespace prefix
 * use          -> dependency edge
 *
 * `impl` blocks are the interesting case: they are not boxes. A reader wants
 * `Parser` with all its methods, not `Parser` beside three anonymous impl
 * blocks, so impls are resolved onto the type they implement and only the
 * trait relationship survives as an edge.
 */

import { makeNode, symbolId, VIS } from '../model.mjs';

const line = (n) => n.startPosition.row + 1;
const endLine = (n) => n.endPosition.row + 1;

function isPub(node) {
  const vis = node.children.find((c) => c.type === 'visibility_modifier');
  if (!vis) return VIS.private;
  // pub(crate) / pub(super) are narrower than pub — package visibility in UML.
  return /^pub\s*\(/.test(vis.text) ? VIS.package : VIS.public;
}

function signature(node) {
  const params = node.childForFieldName('parameters');
  const ret = node.childForFieldName('return_type');
  const generics = node.childForFieldName('type_parameters');
  const sig = `${generics ? generics.text : ''}${params ? params.text.replace(/\s+/g, ' ') : '()'}`;
  return { sig, returns: ret ? ret.text.replace(/\s+/g, ' ') : undefined };
}

/** The bare type name an `impl` targets: `Vec<T>` -> `Vec`. */
function baseTypeName(node) {
  if (!node) return null;
  const text = node.text;
  const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(text.replace(/^&(mut\s+)?/, '').trim());
  return m ? m[1] : null;
}

export function extract({ rel, source, root, lang }) {
  const fileBox = makeNode({
    id: rel,
    name: rel.split('/').pop(),
    kind: 'module',
    file: rel,
    lang,
    line: 1,
    endLine: source.split('\n').length,
  });
  const nodes = [fileBox];
  const edges = [];
  /** type name -> box, so impl blocks can find the struct they belong to. */
  const byName = new Map();
  /** impl members for a type we have not seen declared yet (or is foreign). */
  const orphans = new Map();

  function box(name, kind, node, { prefix = '' } = {}) {
    const qualified = prefix ? `${prefix}::${name}` : name;
    const b = makeNode({
      id: symbolId(rel, qualified),
      name: qualified,
      kind,
      file: rel,
      lang,
      line: line(node),
      endLine: endLine(node),
      vis: isPub(node),
      // A struct/enum/trait is declared *in* this module. Without the owner
      // link the graph builder gives it no edges at all, so every type in the
      // project lands in layer 0 as one unreadable row of orphan boxes.
      owner: rel,
    });
    nodes.push(b);
    byName.set(qualified, b);
    if (!byName.has(name)) byName.set(name, b);
    return b;
  }

  function addFn(target, node, kind = 'function', { forcePublic = false } = {}) {
    const nameNode = node.childForFieldName('name');
    if (!nameNode) return;
    const { sig, returns } = signature(node);
    target.members.push({
      id: symbolId(target.id, nameNode.text),
      name: nameNode.text,
      kind,
      // Trait members and trait-impl members carry no `pub` because the
      // language does not allow one — they are public by definition. Reading
      // the absent modifier as "private" would mark an entire interface `-`.
      vis: forcePublic ? VIS.public : isPub(node),
      line: line(node),
      endLine: endLine(node),
      sig,
      returns,
      async: node.children.some((c) => c.type === 'async') || undefined,
    });
  }

  function fields(target, listNode, kind = 'field') {
    if (!listNode) return;
    for (const f of listNode.namedChildren) {
      if (f.type !== 'field_declaration') continue;
      const nameNode = f.childForFieldName('name');
      const typeNode = f.childForFieldName('type');
      if (!nameNode) continue;
      target.members.push({
        id: symbolId(target.id, nameNode.text),
        name: nameNode.text,
        kind,
        vis: isPub(f),
        line: line(f),
        endLine: endLine(f),
        returns: typeNode ? typeNode.text.replace(/\s+/g, ' ') : undefined,
      });
    }
  }

  // Two passes. `impl Foo` is legal above `struct Foo`, and a single pass
  // would invent an orphan box for the impl and then a second box for the
  // struct. Pass 1 declares every type; pass 2 resolves impls onto them.
  const DECLARE = new Set(['struct_item', 'union_item', 'enum_item', 'trait_item', 'type_item']);

  function walk(node, container, prefix, pass) {
    for (const child of node.namedChildren) {
      if (pass === 1 && !DECLARE.has(child.type) && child.type !== 'mod_item') continue;
      if (pass === 2 && DECLARE.has(child.type)) continue;
      switch (child.type) {
        case 'struct_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          const b = box(nameNode.text, 'struct', child, { prefix });
          fields(b, child.childForFieldName('body'));
          break;
        }

        case 'union_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          const b = box(nameNode.text, 'struct', child, { prefix });
          b.stereotype = 'union';
          fields(b, child.childForFieldName('body'));
          break;
        }

        case 'enum_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          const b = box(nameNode.text, 'enum', child, { prefix });
          const body = child.childForFieldName('body');
          for (const v of body?.namedChildren ?? []) {
            if (v.type !== 'enum_variant') continue;
            const vn = v.childForFieldName('name');
            if (!vn) continue;
            b.members.push({
              id: symbolId(b.id, vn.text),
              name: vn.text,
              kind: 'variant',
              vis: VIS.public,
              line: line(v),
              endLine: endLine(v),
              sig: v.childForFieldName('body')?.text.replace(/\s+/g, ' '),
            });
          }
          break;
        }

        case 'trait_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          const b = box(nameNode.text, 'trait', child, { prefix });
          const body = child.childForFieldName('body');
          for (const m of body?.namedChildren ?? []) {
            if (m.type === 'function_item' || m.type === 'function_signature_item') {
              addFn(b, m, 'method', { forcePublic: true });
            }
          }
          break;
        }

        case 'impl_item': {
          // `impl Trait for Type` vs `impl Type` — the trait field tells them apart.
          const traitNode = child.childForFieldName('trait');
          const typeNode = child.childForFieldName('type');
          const typeName = baseTypeName(typeNode);
          if (!typeName) break;
          const traitName = baseTypeName(traitNode);
          if (traitName) {
            edges.push({
              from: symbolId(rel, typeName), to: traitName,
              kind: 'implements', external: false, label: traitName,
              line: line(child),
            });
          }
          const target = byName.get(typeName) ?? orphanBox(typeName, child);
          const body = child.childForFieldName('body');
          for (const m of body?.namedChildren ?? []) {
            if (m.type === 'function_item') {
              addFn(target, m, 'method', { forcePublic: Boolean(traitName) });
            }
          }
          break;
        }

        case 'mod_item': {
          const nameNode = child.childForFieldName('name');
          const body = child.childForFieldName('body');
          if (!nameNode) break;
          const sub = prefix ? `${prefix}::${nameNode.text}` : nameNode.text;
          if (body) {
            // An inline `mod x { … }` is a namespace, not a box of its own
            // unless it holds free functions; walk it under the prefix.
            walk(body, container, sub, pass);
          } else if (pass === 2) {
            // `mod x;` points at another file — that is a dependency.
            edges.push({
              from: rel, to: nameNode.text, kind: 'import',
              external: false, label: 'mod', line: line(child),
            });
          }
          break;
        }

        case 'function_item':
          addFn(container, child, 'function');
          break;

        case 'const_item':
        case 'static_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          container.members.push({
            id: symbolId(container.id, nameNode.text),
            name: nameNode.text,
            kind: 'constant',
            vis: isPub(child),
            line: line(child),
            endLine: endLine(child),
            returns: child.childForFieldName('type')?.text,
            static: child.type === 'static_item' || undefined,
          });
          break;
        }

        case 'type_item': {
          const nameNode = child.childForFieldName('name');
          if (!nameNode) break;
          const b = box(nameNode.text, 'struct', child, { prefix });
          b.stereotype = 'type alias';
          b.members.push({
            id: symbolId(b.id, '='),
            name: '=',
            kind: 'field',
            vis: VIS.public,
            line: line(child),
            endLine: endLine(child),
            returns: child.childForFieldName('type')?.text.replace(/\s+/g, ' '),
          });
          break;
        }

        case 'use_declaration': {
          const arg = child.childForFieldName('argument');
          if (arg) {
            // Emit the whole path, not just its first segment: `crate` alone
            // resolves to nothing, while `crate::config::Config` can be walked
            // back to src/config.rs. Folding external crates by their root is
            // the graph's job, which is the only place that knows what is local.
            const full = arg.text.replace(/\s+/g, '');
            const rootSeg = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(full)?.[1];
            if (rootSeg && rootSeg !== 'self') {
              edges.push({
                from: rel, to: full, kind: 'import',
                external: !['crate', 'super'].includes(rootSeg),
                label: full, line: line(child), rustPath: true,
              });
            }
          }
          break;
        }

        default:
          if (child.type.endsWith('_item') === false && child.namedChildCount) {
            // attribute/macro wrappers around real items
            if (child.type === 'attribute_item' || child.type === 'inner_attribute_item') break;
          }
          break;
      }
    }
  }

  function orphanBox(name, node) {
    let b = orphans.get(name);
    if (!b) {
      b = makeNode({
        id: symbolId(rel, name),
        name,
        kind: 'struct',
        file: rel,
        lang,
        line: line(node),
        endLine: endLine(node),
        stereotype: 'impl',
        foreign: true,
        owner: rel,
      });
      orphans.set(name, b);
      byName.set(name, b);
      nodes.push(b);
    }
    return b;
  }

  walk(root, fileBox, '', 1);
  walk(root, fileBox, '', 2);
  return { nodes, edges };
}
