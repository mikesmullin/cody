/**
 * Directory walk: every file we have a grammar for, minus the noise.
 *
 * Ignores are deliberately a fixed list plus .gitignore's simple cases rather
 * than a full gitignore implementation — a wrong include costs one stray box in
 * a diagram, and a vendored dependency tree costs the whole view its legibility.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { langOf } from './langs.mjs';

export const ALWAYS_IGNORE = new Set([
  '.git', 'node_modules', 'target', 'dist', 'build', 'out', 'vendor',
  'coverage', '.next', '.nuxt', '.svelte-kit', '.cache', '.turbo',
  '__pycache__', '.venv', 'venv', 'tmp', '.idea', '.vscode-test',
  'bower_components', '.pnpm-store', 'Pods', '.terraform',
]);

const MAX_BYTES = 1_500_000; // a megabyte-and-a-half file is generated, not authored

/** Parse the simple, directory-ish lines out of a .gitignore. */
async function gitignoreNames(root) {
  const names = new Set();
  try {
    const text = await fs.readFile(path.join(root, '.gitignore'), 'utf8');
    for (let line of text.split('\n')) {
      line = line.trim();
      if (!line || line.startsWith('#') || line.startsWith('!')) continue;
      if (line.includes('*') || line.includes('?') || line.includes('[')) continue;
      names.add(line.replace(/^\/+/, '').replace(/\/+$/, ''));
    }
  } catch {
    /* no .gitignore is fine */
  }
  return names;
}

/**
 * @returns {Promise<Array<{rel:string, abs:string, lang:string, bytes:number}>>}
 */
export async function walk(root, { maxFiles = 4000, follow = false } = {}) {
  const ignored = new Set([...ALWAYS_IGNORE, ...(await gitignoreNames(root))]);
  const found = [];
  const seen = new Set();

  async function visit(dir) {
    if (found.length >= maxFiles) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // unreadable directory: skip it, do not fail the scan
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (found.length >= maxFiles) return;
      if (entry.name.startsWith('.') && entry.name !== '.') {
        if (ignored.has(entry.name)) continue;
      }
      if (ignored.has(entry.name)) continue;
      const abs = path.join(dir, entry.name);
      const rel = path.relative(root, abs).split(path.sep).join('/');

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        if (!follow) continue;
        try {
          const st = await fs.stat(abs);
          isDir = st.isDirectory();
          isFile = st.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        const real = await fs.realpath(abs).catch(() => abs);
        if (seen.has(real)) continue; // cycle guard
        seen.add(real);
        await visit(abs);
        continue;
      }
      if (!isFile) continue;

      const lang = langOf(entry.name);
      if (!lang) continue;
      const st = await fs.stat(abs).catch(() => null);
      if (!st || st.size > MAX_BYTES) continue;
      found.push({ rel, abs, lang, bytes: st.size });
    }
  }

  await visit(root);
  return found;
}
