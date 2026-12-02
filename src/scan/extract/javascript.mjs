/**
 * JavaScript -> UML.
 *
 * A JS module is the box. Most JS in the wild (the agl project this was built
 * against has 5k lines and zero classes) hangs its API off module-level
 * functions, so treating the file as the classifier and its exports as the
 * public members is what actually produces a readable diagram. Real classes get
 * their own box and their methods as members, nested under the module.
 *
 * Walked by hand rather than queried: the walk carries a container stack, which
 * is how a method knows which class it belongs to without a second resolution
 * pass over captures.
 */

import { makeNode, symbolId, VIS } from '../model.mjs';

const FN_VALUES = new Set(['arrow_function', 'function', 'function_expression', 'generator_function']);

function line(node) {
  return node.startPosition.row + 1;
}
function endLine(node) {
  return node.endPosition.row + 1;
}

/** Walk up past wrappers to see whether an `export` introduced this node. */
function exportedFlag(node) {
  let cur = node;
  for (let i = 0; i < 4 && cur; i++) {
    cur = cur.parent;
    if (!cur) break;
    if (cur.type === 'export_statement') return true;
    if (cur.type === 'program') break;
  }
  return false;
}

/** `(a, b = 1, ...rest)` collapsed onto one line. */
function signature(node) {
  const params = node.childForFieldName('parameters') ?? node.childForFieldName('parameter');
  if (!params) return '()';
  return params.text.replace(/\s+/g, ' ').replace(/,\s*\)/, ')').trim();
}

function isAsync(node) {
  for (const child of node.children) {
    if (child.type === 'async') return true;
    if (child.type === 'formal_parameters') break;
  }
  return false;
}

function hasModifier(node, type) {
  return node.children.some((c) => c.type === type);
}

export function extract({ rel, source, root, lang }) {
  const moduleNode = makeNode({
    id: rel,
    name: rel.split('/').pop(),
    kind: 'module',
    file: rel,
    lang,
    line: 1,
    endLine: source.split('\n').length,
  });
  const nodes = [moduleNode];
  const edges = [];

  // One member per distinct id — a getter/setter pair collapses to one row.
  const seen = new Set();
  function push(box, member) {
    if (seen.has(member.id)) return;
    seen.add(member.id);
    box.members.push(member);
  }

  function addFn(box, nameNode, fnNode, kind, extra = {}) {
    if (!nameNode) return;
    const name = nameNode.text;
    push(box, {
      id: symbolId(box.id, box === moduleNode ? name : `${box.name}.${name}`),
      name,
      kind,
      vis: name.startsWith('#') || name.startsWith('_') ? VIS.private : VIS.public,
      line: line(fnNode),
      endLine: endLine(fnNode),
      sig: signature(fnNode),
      async: isAsync(fnNode) || undefined,
      // `exported` is a module-level fact. A method of an exported class is
      // reached through the class, not re-exported, and marking every one of
      // them hides which of the module's own symbols are actually public.
      exported: (box === moduleNode && exportedFlag(fnNode)) || undefined,
      ...extra,
    });
  }

  function walk(node, box) {
    for (const child of node.namedChildren) {
      switch (child.type) {
        case 'class_declaration':
        case 'class': {
          const nameNode = child.childForFieldName('name');
          const name = nameNode?.text ?? '(anonymous class)';
          const classBox = makeNode({
            id: symbolId(rel, name),
            name,
            kind: 'class',
            file: rel,
            lang,
            line: line(child),
            endLine: endLine(child),
            exported: exportedFlag(child) || undefined,
            owner: rel,
          });
          nodes.push(classBox);
          // `class A extends B` is the one real inheritance edge JS has.
          const heritage = child.children.find((c) => c.type === 'class_heritage');
          if (heritage) {
            const base = heritage.namedChildren[0];
            if (base) {
              edges.push({
                from: classBox.id, to: base.text, kind: 'extends',
                external: true, label: 'extends',
              });
            }
          }
          const body = child.childForFieldName('body');
          if (body) walk(body, classBox);
          continue;
        }

        case 'function_declaration':
        case 'generator_function_declaration':
          addFn(box, child.childForFieldName('name'), child, 'function');
          continue;

        case 'method_definition': {
          const nameNode = child.childForFieldName('name');
          // get/set/static live as anonymous children before the name.
          let kind = 'method';
          if (hasModifier(child, 'get')) kind = 'getter';
          else if (hasModifier(child, 'set')) kind = 'setter';
          addFn(box, nameNode, child, kind, {
            static: hasModifier(child, 'static') || undefined,
          });
          continue;
        }

        case 'field_definition': {
          const nameNode = child.childForFieldName('property');
          if (nameNode) {
            const name = nameNode.text;
            push(box, {
              id: symbolId(box.id, box === moduleNode ? name : `${box.name}.${name}`),
              name,
              kind: 'field',
              vis: name.startsWith('#') || name.startsWith('_') ? VIS.private : VIS.public,
              line: line(child),
              endLine: endLine(child),
              static: hasModifier(child, 'static') || undefined,
            });
          }
          continue;
        }

        case 'lexical_declaration':
        case 'variable_declaration': {
          for (const decl of child.namedChildren) {
            if (decl.type !== 'variable_declarator') continue;
            const nameNode = decl.childForFieldName('name');
            const value = decl.childForFieldName('value');
            if (!nameNode) continue;
            if (value && FN_VALUES.has(value.type)) {
              addFn(box, nameNode, value, 'function', {
                exported: exportedFlag(child) || undefined,
                line: line(decl),
              });
              // the arrow's own span is the body; prefer the declarator's start
              const m = box.members[box.members.length - 1];
              if (m) m.line = line(decl);
            } else if (exportedFlag(child) || /^[A-Z0-9_]+$/.test(nameNode.text)) {
              // Exported or SCREAMING_CASE values are API surface worth showing.
              push(box, {
                id: symbolId(box.id, nameNode.text),
                name: nameNode.text,
                kind: 'constant',
                vis: nameNode.text.startsWith('_') ? VIS.private : VIS.public,
                line: line(decl),
                endLine: endLine(decl),
                exported: exportedFlag(child) || undefined,
              });
            }
          }
          continue;
        }

        case 'import_statement': {
          const src = child.childForFieldName('source');
          if (src) {
            edges.push({
              from: rel, to: unquote(src.text), kind: 'import',
              external: false, line: line(child),
            });
          }
          continue;
        }

        case 'export_statement': {
          // `export { a } from './x.mjs'` is a dependency too.
          const src = child.childForFieldName('source');
          if (src) {
            edges.push({
              from: rel, to: unquote(src.text), kind: 'import',
              external: false, line: line(child), label: 're-export',
            });
          }
          walk(child, box);
          continue;
        }

        default:
          // Dive through wrappers (statement_block, program, class_body, labeled…)
          // but never into a function body: locals are not UML members.
          if (!FN_VALUES.has(child.type) && child.type !== 'arrow_function') {
            walk(child, box);
          }
      }
    }
  }

  walk(root, moduleNode);

  // `require('x')` in otherwise-ESM files.
  collectRequires(root, rel, edges);

  return { nodes, edges };
}

function collectRequires(root, rel, edges) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === 'call_expression') {
      const fn = node.childForFieldName('function');
      if (fn?.text === 'require' || fn?.text === 'import') {
        const args = node.childForFieldName('arguments');
        const first = args?.namedChildren[0];
        if (first?.type === 'string') {
          edges.push({
            from: rel, to: unquote(first.text), kind: 'import',
            external: false, line: node.startPosition.row + 1,
            label: fn.text === 'require' ? 'require' : 'dynamic',
          });
        }
      }
    }
    for (const c of node.namedChildren) stack.push(c);
  }
}

function unquote(text) {
  return text.replace(/^['"`]|['"`]$/g, '');
}
