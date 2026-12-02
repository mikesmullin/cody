/**
 * Programmatic entry: scan a directory into a graph without the web UI.
 *
 *   import { scan } from 'cody';
 *   const graph = await scan('/path/to/project');
 */

export { scan } from './scan/graph.mjs';
export { walk } from './scan/walk.mjs';
export { withTree, parserFor } from './scan/parser.mjs';
export { LANGS, langOf, supportedExts } from './scan/langs.mjs';
export { NODE_KINDS, MEMBER_KINDS, VIS, STEREOTYPE, symbolId, lineRangeId } from './scan/model.mjs';
export { startServer } from './server/serve.mjs';
