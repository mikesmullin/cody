/**
 * The one shape every extractor produces, and the only shape the UI reads.
 *
 * A citation has to survive being pasted into a chat and read by an agent that
 * cannot see the diagram, so `id` is the whole contract: `file#member` is both
 * the diagram's click target and a string the agent can grep for.
 */

/** UML box kinds, in the order a diagram should stack them. */
export const NODE_KINDS = [
  'module', 'class', 'struct', 'enum', 'trait', 'interface', 'stylesheet', 'document',
];

/** Members that live inside a box. */
export const MEMBER_KINDS = [
  'function', 'method', 'getter', 'setter', 'field', 'variant',
  'constant', 'selector', 'at-rule', 'custom-property', 'element',
];

export const STEREOTYPE = {
  module: 'module',
  stylesheet: 'stylesheet',
  document: 'document',
  trait: 'trait',
  interface: 'interface',
  enum: 'enumeration',
  struct: 'struct',
  class: null,
};

/** UML visibility glyphs. */
export const VIS = { public: '+', private: '-', protected: '#', package: '~' };

export function symbolId(file, name) {
  return name ? `${file}#${name}` : file;
}

export function lineRangeId(file, from, to) {
  return from === to ? `${file}:L${from}` : `${file}:L${from}-L${to}`;
}

/**
 * @typedef {Object} Member
 * @property {string} id        `file#name` — the citation handle
 * @property {string} name
 * @property {string} kind      one of MEMBER_KINDS
 * @property {string} vis       a VIS glyph
 * @property {number} line      1-based first line
 * @property {number} endLine   1-based last line
 * @property {string} [sig]     rendered signature, e.g. `(a, b = 1)`
 * @property {boolean} [async]
 * @property {boolean} [static]
 * @property {boolean} [exported]
 * @property {string} [returns]
 */

/**
 * @typedef {Object} Node
 * @property {string} id
 * @property {string} name
 * @property {string} kind      one of NODE_KINDS
 * @property {string} file
 * @property {string} lang
 * @property {number} line
 * @property {number} endLine
 * @property {string|null} stereotype
 * @property {Member[]} members
 */

/**
 * @typedef {Object} Edge
 * @property {string} from      node id
 * @property {string} to        node id, or an unresolved specifier
 * @property {'import'|'extends'|'implements'|'uses'|'styles'|'scripts'} kind
 * @property {boolean} external true when `to` left the project
 * @property {string} [label]
 */

export function makeNode(partial) {
  return {
    stereotype: STEREOTYPE[partial.kind] ?? null,
    members: [],
    ...partial,
  };
}
