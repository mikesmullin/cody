/**
 * Boot: register stores and components, wire the hotkeys, mount the shell.
 *
 * The hotkey contract is hilite's, deliberately:
 *   e            arm / disarm (ignored while a form control has focus)
 *   Esc          disarm, keeping citations
 *   n            next citation group
 *   right-click  clear the current group
 * Anyone who already uses hilite should not have to learn a second set.
 */

import M from 'https://mikesmullin.github.io/m-js/dist/m.min.js';
import { registerStores, registerCiteStore, cites } from './lib/store.mjs';
import { registerDiagram } from './components/diagram.mjs';
import { registerTree, collapsibleKeys } from './components/tree.mjs';
import { registerSource } from './components/source.mjs';
import { registerPanel } from './components/panel.mjs';
import { registerCiteBar } from './components/citebar.mjs';

registerStores(M);
registerCiteStore(M);
registerDiagram(M);
registerTree(M);
registerSource(M);
registerPanel(M);
registerCiteBar(M);

const graph = M.store('graph');
const view = M.store('view');
const cite = M.store('cite');

cites.onChange(() => {
  cite.sync();
  M.redraw();
});

/** Typing in the filter box must never be hijacked by a hotkey. */
function typing() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function setArmed(on) {
  cite.armed = on;
  document.body.classList.toggle('citing', on);
  cite.flash = on ? 'citation mode — click to cite' : 'citation mode off';
  setTimeout(() => { cite.flash = null; }, 1800);
  M.redraw();
}

async function autoCopy() {
  // Every citation goes to the clipboard immediately: the whole point is to
  // paste into a chat without reaching for a button.
  const res = await cites.copy();
  if (!res.ok) {
    cite.flash = 'clipboard refused — open the report to copy by hand';
    setTimeout(() => { cite.flash = null; }, 3000);
  }
}

let lastTotal = 0;
cites.onChange(() => {
  const now = cites.counts().total;
  if (now !== lastTotal) {
    lastTotal = now;
    if (now > 0) autoCopy();
  }
});

window.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (typing()) {
    if (ev.key === 'Escape') document.activeElement.blur();
    return;
  }
  const k = ev.key.toLowerCase();
  if (k === 'e') {
    ev.preventDefault();
    setArmed(!cite.armed);
  } else if (ev.key === 'Escape') {
    if (cite.armed) setArmed(false);
    else { view.focusId = null; M.redraw(); }
  } else if (k === 'n' && cite.armed) {
    ev.preventDefault();
    const before = cite.groupNo;
    const after = cites.nextGroup();
    cite.flash = after === before ? 'cite something first' : `group ${after}`;
    setTimeout(() => { cite.flash = null; }, 1800);
    M.redraw();
  } else if (k === 'f') {
    ev.preventDefault();
    window.dispatchEvent(new CustomEvent('cody:fit'));
  } else if (k === '/') {
    ev.preventDefault();
    document.querySelector('.tree-search input')?.focus();
  } else if (k === 'd') {
    view.setPane('diagram');
    M.redraw();
  }
});

// A right-click while armed is a gesture in cody, never the browser's menu.
window.addEventListener('contextmenu', (ev) => {
  if (!cite.armed) return;
  ev.preventDefault();
  cites.clearCurrent();
  cite.flash = 'group cleared';
  setTimeout(() => { cite.flash = null; }, 1600);
  M.redraw();
});

window.addEventListener('cody:toggle-arm', () => setArmed(!cite.armed));

const Shell = () => ({
  get graph() { return graph; },
  get view() { return view; },
  get cite() { return cite; },

  get langLine() {
    return Object.values(graph.langs ?? {})
      .map((l) => `${l.files} ${l.label}`)
      .join(' · ');
  },

  async rescan() {
    await graph.load(true);
    window.dispatchEvent(new CustomEvent('cody:fit'));
  },

  template: `
<div class="app" :class="cite.armed ? 'citing' : ''">
  <header class="topbar">
    <span class="brand"><i class="ph ph-cube-transparent"></i> cody</span>
    <code class="root" x-text="graph.root"></code>

    <nav class="panes">
      <button type="button" :class="view.pane === 'diagram' ? 'on' : ''"
              @click="view.setPane('diagram')">
        <i class="ph ph-diamonds-four"></i> diagram</button>
      <button type="button" :class="view.pane === 'source' ? 'on' : ''"
              @click="view.setPane('source')" :disabled="!view.file">
        <i class="ph ph-code"></i> source</button>
      <button type="button" :class="view.pane === 'issues' ? 'on' : ''"
              @click="view.setPane('issues')" x-show="graph.errors.length">
        <i class="ph ph-warning"></i> <span x-text="graph.errors.length"></span></button>
    </nav>

    <span class="grow"></span>
    <span class="counts dim" x-show="graph.counts"
          x-text="graph.counts.nodes + ' boxes · ' + graph.counts.members + ' members · ' + graph.counts.edges + ' edges'"></span>
    <label class="toggle" title="Show dependencies that leave the project">
      <input type="checkbox" x-model="view.showExternal" /> external</label>
    <button type="button" class="tool" @click="rescan()" title="Re-scan the project">
      <i class="ph ph-arrows-clockwise"></i></button>
  </header>

  <main class="body">
    <aside class="sidebar"><span x-component="codyTree"></span></aside>

    <section class="stage">
      <div x-show="graph.loading" class="stage-msg">
        <i class="ph ph-circle-notch spin"></i> scanning…</div>
      <pre x-show="graph.error" class="app-error" x-text="graph.error"></pre>

      <template x-if="!graph.loading && !graph.error">
        <div class="stage-inner">
          <span x-show="view.pane === 'diagram'" x-component="codyDiagram"></span>
          <span x-show="view.pane === 'source'" x-component="codySource"></span>
          <div x-show="view.pane === 'issues'" class="issues">
            <h2>Files that could not be parsed</h2>
            <p class="dim" x-show="!graph.errors.length">None — every file parsed.</p>
            <ul>
              <li x-for="e in graph.errors" :key="e.file">
                <code x-text="e.file"></code>
                <span class="dim" x-text="e.error"></span>
              </li>
            </ul>
          </div>
        </div>
      </template>

      <span x-show="view.pane === 'diagram'" x-component="codyPanel"></span>
    </section>
  </main>

  <span x-component="codyCiteBar"></span>
</div>`,
});

export async function boot() {
  await graph.load();
  // The engine is constructed at import time, before the scan is known; the
  // report's `root:` line is what tells an agent which checkout the paths are
  // relative to, so it has to be filled in once the graph arrives.
  cites.root = graph.root;

  // The tree opens collapsed. Fully expanded is every symbol of every file at
  // once — 2117 rows on a 151-file checkout — which is a wall, not an
  // overview. Only on first load: a rescan keeps whatever you had open.
  if (!view.primedCollapse) {
    view.primedCollapse = true;
    view.collapsedDirs = collapsibleKeys(graph.files);
  }
  // Drop the static placeholder before mounting. m.js appends its tree, so a
  // leftover boot div stays in the flow and pushes a 100vh layout off-screen.
  const host = document.querySelector('#app');
  for (const el of host.querySelectorAll('.boot')) el.remove();
  M.mount('#app', Shell);
  window.dispatchEvent(new CustomEvent('cody:fit'));
}

// HMR hook: m.js calls this instead of a full reload.
window.__M_BOOT__ = boot;
window.cody = { M, cites, graph, view, cite };

await boot();
