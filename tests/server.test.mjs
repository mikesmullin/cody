import { test, expect, describe, beforeAll, afterAll } from 'bun:test';
import { startServer } from '../src/server/serve.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

let handle;
let base;
let dir;

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'cody-srv-'));
  await fs.mkdir(path.join(dir, 'src'), { recursive: true });
  await fs.writeFile(path.join(dir, 'src', 'a.mjs'), 'export function go() {}\nconst x = 1;\n');
  await fs.writeFile(path.join(dir, 'secret.txt'), 'TOPSECRET');
  // Use port 0 so the test never collides with a running `cody web`.
  handle = await startServer({ root: dir, port: 0, quiet: true });
  base = `http://127.0.0.1:${handle.server.port}`;
});

afterAll(() => handle?.server.stop(true));

describe('static assets', () => {
  test('serves the shell at /', async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toContain('<div id="app">');
  });

  test('.mjs and .css get the MIME the browser demands', async () => {
    // A .mjs served as JSON is refused by the module loader and a .css by
    // strict MIME checking — both show up only as a blank page.
    const js = await fetch(`${base}/app.mjs`);
    expect(js.headers.get('content-type')).toContain('text/javascript');
    const css = await fetch(`${base}/cody.css`);
    expect(css.headers.get('content-type')).toContain('text/css');
  });

  test('nested component modules resolve', async () => {
    expect((await fetch(`${base}/components/diagram.mjs`)).status).toBe(200);
    expect((await fetch(`${base}/lib/cite.mjs`)).status).toBe(200);
  });

  test('a missing asset is a 404, not a fallthrough', async () => {
    expect((await fetch(`${base}/nope.mjs`)).status).toBe(404);
  });
});

describe('/api/graph', () => {
  test('returns the scanned graph', async () => {
    const g = await (await fetch(`${base}/api/graph`)).json();
    expect(g.root).toBe(dir);
    expect(g.nodes.some((n) => n.id === 'src/a.mjs')).toBe(true);
    expect(g.counts.files).toBe(1);
  });
});

describe('/api/source', () => {
  test('returns the lines of a scanned file', async () => {
    const r = await (await fetch(`${base}/api/source?file=src/a.mjs`)).json();
    expect(r.total).toBe(3);
    expect(r.lines[0]).toBe('export function go() {}');
  });

  test('honours a line window', async () => {
    const r = await (await fetch(`${base}/api/source?file=src/a.mjs&from=2&to=2`)).json();
    expect(r.lines).toEqual(['const x = 1;']);
  });

  test('refuses a file the scan never found', async () => {
    // The whitelist is the scan result, so an unscanned file in the project
    // is as unreachable as one outside it.
    const res = await fetch(`${base}/api/source?file=secret.txt`);
    expect(res.status).toBe(404);
    expect(await res.text()).not.toContain('TOPSECRET');
  });

  test.each([
    '../../../etc/passwd',
    '/etc/passwd',
    'src/../../../etc/passwd',
    '..%2f..%2f..%2fetc%2fpasswd',
  ])('refuses traversal: %s', async (attempt) => {
    const res = await fetch(`${base}/api/source?file=${encodeURIComponent(attempt)}`);
    expect(res.status).toBe(404);
    const body = await res.text();
    expect(body).not.toContain('root:');
  });

  test('requires the file parameter', async () => {
    expect((await fetch(`${base}/api/source`)).status).toBe(400);
  });
});

describe('/api/meta', () => {
  test('describes the scanned project', async () => {
    const m = await (await fetch(`${base}/api/meta`)).json();
    expect(m.root).toBe(dir);
    expect(m.name).toBe(path.basename(dir));
    expect(m.counts.files).toBe(1);
  });
});
