#!/usr/bin/env bun
/**
 * cody — browse a codebase as UML in your browser, and cite code to your agent.
 *
 * Subcommands:
 *   cody web [dir]        scan dir (default: cwd) and open the browser UI
 *   cody graph [dir]      print the graph as JSON on stdout
 *   cody symbols [dir]    list every symbol, one per line
 *   cody diff [dir]       what the worktree changed, and which symbols it hit
 *   cody langs            list the languages this build can parse
 */

import path from 'node:path';
import fs from 'node:fs';
import { startServer } from '../src/server/serve.mjs';
import { openBrowser } from '../src/server/open.mjs';
import { scan } from '../src/scan/graph.mjs';
import { LANGS, supportedExts } from '../src/scan/langs.mjs';
import { formatRanges } from '../src/scan/git.mjs';

const DEFAULT_PORT = 3097;
const VERSION = '0.1.0';

function usage() {
  console.log(`cody v${VERSION} — a codebase as UML, citable to an agent

usage:
  cody web [dir]        scan dir (default: .) and open the browser UI
  cody graph [dir]      print the scanned graph as JSON
  cody symbols [dir]    list every symbol as  kind<TAB>id<TAB>file:line
  cody diff [dir]       what the worktree changed, and the symbols it touched
  cody langs            list supported languages

options:
  --port <n>            port for \`web\` (default ${DEFAULT_PORT})
  --no-open             do not launch a browser
  --host <h>            bind address (default 127.0.0.1)
  --no-diff             skip git entirely; no diff mode in the UI
  --json                machine-readable output where it applies
  -h, --help            this text
`);
}

function parseArgs(argv) {
  const opts = { _: [], port: DEFAULT_PORT, open: true, host: '127.0.0.1', json: false, diff: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') opts.port = Number(argv[++i]);
    else if (a === '--no-open') opts.open = false;
    else if (a === '--no-diff') opts.diff = false;
    else if (a === '--host') opts.host = argv[++i];
    else if (a === '--json') opts.json = true;
    else if (a === '-h' || a === '--help') opts.help = true;
    else if (a.startsWith('--port=')) opts.port = Number(a.slice(7));
    else if (a.startsWith('--host=')) opts.host = a.slice(7);
    else if (a.startsWith('-')) {
      console.error(`cody: unknown option ${a}`);
      process.exit(2);
    } else opts._.push(a);
  }
  return opts;
}

function resolveDir(arg) {
  const dir = path.resolve(arg ?? process.cwd());
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error(`cody: not a directory: ${dir}`);
    process.exit(1);
  }
  return dir;
}

const opts = parseArgs(process.argv.slice(2));
const cmd = opts._[0] ?? 'web';

if (opts.help) {
  usage();
  process.exit(0);
}

switch (cmd) {
  case 'web': {
    const root = resolveDir(opts._[1]);
    console.log(`cody v${VERSION}  ${root}`);
    let handle;
    try {
      handle = await startServer({ root, port: opts.port, host: opts.host, git: opts.diff });
    } catch (err) {
      if (err.code === 'EADDRINUSE' || /in use|EADDRINUSE/.test(String(err.message))) {
        console.error(`cody: port ${opts.port} is already in use — try --port ${opts.port + 1}`);
        process.exit(1);
      }
      throw err;
    }
    console.log(`  serving ${handle.url}`);
    if (opts.open) {
      const ok = openBrowser(handle.url);
      if (!ok) console.log('  (could not launch a browser — open the URL above)');
    }
    console.log('  press ctrl-c to stop');
    break;
  }

  case 'diff': {
    const root = resolveDir(opts._[1]);
    const g = await scan(root, { git: true });
    if (opts.json) {
      console.log(JSON.stringify(g.git, null, 0));
      break;
    }
    if (!g.git) {
      console.error('cody: not a git worktree');
      process.exit(1);
    }
    const git = g.git;
    if (!git.dirty) {
      console.log(`clean  (${git.branch ?? 'detached'} @ ${git.head ?? '-'})`);
      break;
    }
    console.log(`${git.branch ?? 'detached'} @ ${git.head ?? '-'}  —  ${git.counts.changed} changed, ${git.counts.deleted} deleted`);
    // Grouped by file, with the symbols a changed line actually landed inside:
    // the same answer the UI gives, in a form a shell pipeline can read.
    const byFile = new Map();
    for (const n of g.nodes) {
      if (!n.changed && !n.members.some((m) => m.changed)) continue;
      if (!byFile.has(n.file)) byFile.set(n.file, []);
      byFile.get(n.file).push(n);
    }
    for (const [rel, entry] of Object.entries(git.files)) {
      const tag = entry.status === 'untracked' ? 'new' : `+${entry.plus} -${entry.minus}`;
      console.log(`\n${rel}  (${entry.status}, ${tag}${entry.staged ? ', staged' : ''})`);
      if (!entry.whole && entry.added.length) {
        console.log(`  lines ${formatRanges(entry.added)}`);
      }
      for (const node of byFile.get(rel) ?? []) {
        for (const m of node.members) {
          if (!m.changed) continue;
          console.log(`  ${m.kind.padEnd(10)} ${m.id}  (${formatRanges(m.changedLines)})`);
        }
      }
    }
    for (const rel of git.deleted) console.log(`\n${rel}  (deleted)`);
    break;
  }

  case 'graph': {
    const root = resolveDir(opts._[1]);
    const g = await scan(root);
    console.log(JSON.stringify(g, null, opts.json ? 0 : 2));
    break;
  }

  case 'symbols': {
    const root = resolveDir(opts._[1]);
    const g = await scan(root);
    for (const node of g.nodes) {
      console.log(`${node.kind}\t${node.id}\t${node.file}:${node.line}`);
      for (const m of node.members) {
        console.log(`  ${m.kind}\t${m.id}\t${node.file}:${m.line}`);
      }
    }
    break;
  }

  case 'langs': {
    for (const [id, def] of Object.entries(LANGS)) {
      console.log(`${id.padEnd(12)} ${def.exts.join(' ')}`);
    }
    console.log(`\n${supportedExts().length} extensions`);
    break;
  }

  default:
    console.error(`cody: unknown subcommand "${cmd}"`);
    usage();
    process.exit(2);
}
