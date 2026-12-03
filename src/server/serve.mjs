/**
 * The local web service behind `cody web`.
 *
 * Bound to loopback on purpose: this hands out the full text of every source
 * file under the scanned root, which is not something to put on 0.0.0.0 by
 * accident. /api/source will only read a path that the scan already found,
 * so a crafted `?file=../../.ssh/id_rsa` resolves to nothing rather than to
 * a file outside the project.
 */

import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { scan } from '../scan/graph.mjs';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export async function startServer({ root, port = 3097, host = '127.0.0.1', quiet = false, git = true } = {}) {
  const projectRoot = path.resolve(root);
  let graph = null;
  let scanning = null;
  /** rel -> true, the whitelist /api/source checks against. */
  let allowed = new Set();

  async function ensureGraph(force = false) {
    if (graph && !force) return graph;
    if (scanning) return scanning;
    scanning = (async () => {
      const result = await scan(projectRoot, { git });
      graph = result;
      allowed = new Set(result.files.map((f) => f.rel));
      scanning = null;
      return result;
    })();
    return scanning;
  }

  // Warm the cache so the first page load is not the first scan.
  await ensureGraph();
  if (!quiet) {
    const c = graph.counts;
    console.log(
      `  scanned ${c.files} file(s) → ${c.nodes} box(es), ${c.members} member(s), ` +
      `${c.edges} edge(s) in ${graph.elapsedMs}ms`,
    );
    if (c.errors) console.log(`  ${c.errors} file(s) could not be parsed (see the Issues tab)`);
    if (graph.git?.dirty) {
      const gc = graph.git.counts;
      console.log(
        `  ${graph.git.branch ?? 'detached'} is dirty: ${gc.changed} changed` +
        `${gc.deleted ? `, ${gc.deleted} deleted` : ''} → starting in diff mode`,
      );
    }
  }

  const server = Bun.serve({
    port,
    hostname: host,
    idleTimeout: 60,

    async fetch(req) {
      const url = new URL(req.url);
      const pathname = decodeURIComponent(url.pathname);

      if (pathname === '/api/graph') {
        const force = url.searchParams.get('rescan') === '1';
        const g = await ensureGraph(force);
        return json(g);
      }

      if (pathname === '/api/meta') {
        return json({
          root: projectRoot,
          name: path.basename(projectRoot),
          port,
          counts: graph?.counts ?? null,
          generatedAt: graph?.generatedAt ?? null,
          git: graph?.git
            ? { branch: graph.git.branch, head: graph.git.head, dirty: graph.git.dirty, counts: graph.git.counts }
            : null,
        });
      }

      if (pathname === '/api/source') {
        const rel = url.searchParams.get('file');
        if (!rel) return json({ error: 'file= is required' }, 400);
        // The whitelist is the scan result, so traversal cannot reach outside.
        if (!allowed.has(rel)) return json({ error: `not a scanned file: ${rel}` }, 404);
        const abs = path.join(projectRoot, rel);
        try {
          const text = await fs.readFile(abs, 'utf8');
          const lines = text.split('\n');
          const from = Math.max(1, Number(url.searchParams.get('from') ?? 1));
          const to = Math.min(lines.length, Number(url.searchParams.get('to') ?? lines.length));
          return json({
            file: rel,
            from,
            to,
            total: lines.length,
            lines: lines.slice(from - 1, to),
          });
        } catch (err) {
          return json({ error: err.message }, 500);
        }
      }

      // Static: the web/ directory, with / -> index.html.
      let fileRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const abs = path.resolve(WEB_DIR, fileRel);
      if (!abs.startsWith(WEB_DIR)) return new Response('forbidden', { status: 403 });
      const file = Bun.file(abs);
      if (await file.exists()) {
        const ext = path.extname(abs).toLowerCase();
        return new Response(file, {
          headers: {
            // MIME must be explicit: a .mjs served as JSON is refused by the
            // browser's module loader, and a .css served as JSON by strict
            // MIME checking — both fail silently as a blank page.
            'content-type': MIME[ext] ?? 'application/octet-stream',
            'cache-control': 'no-store',
          },
        });
      }
      return new Response('not found', { status: 404 });
    },
  });

  return { server, url: `http://${host}:${port}`, getGraph: () => graph, rescan: () => ensureGraph(true) };
}
