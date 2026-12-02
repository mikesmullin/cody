/**
 * The citation status bar: what is cited, and the one button that matters.
 *
 * Every citation already went to the clipboard automatically (that is hilite's
 * contract and the reason it is fast to use), so Copy here is a re-copy for
 * when focus was lost or the async clipboard call was refused.
 */

import { cites } from '../lib/cite.mjs';

export function registerCiteBar(M) {
  M.component('codyCiteBar', () => ({
    showReport: false,

    get cite() { return M.store('cite'); },
    get view() { return M.store('view'); },

    get report() { return cites.report(); },

    async copy() {
      const res = await cites.copy();
      this.cite.flash = res.ok
        ? `copied ${res.count} citation(s)`
        : 'clipboard refused — the report is below';
      if (!res.ok) this.showReport = true;
      setTimeout(() => { this.cite.flash = null; }, 2400);
    },

    next() {
      const before = this.cite.groupNo;
      const after = cites.nextGroup();
      this.cite.flash = after === before
        ? 'cite something first'
        : `group ${after}`;
      setTimeout(() => { this.cite.flash = null; }, 1800);
    },

    clear() {
      cites.clearCurrent();
      this.cite.flash = 'group cleared';
      setTimeout(() => { this.cite.flash = null; }, 1600);
    },

    reset() {
      cites.reset();
      this.cite.flash = 'all citations dropped';
      setTimeout(() => { this.cite.flash = null; }, 1600);
    },

    template: `
<footer class="citebar" :class="cite.armed ? 'armed' : ''">
  <button type="button" class="arm" @click="$dispatch('cody:toggle-arm')"
          :title="cite.armed ? 'Disarm (e)' : 'Arm citation mode (e)'">
    <i class="ph" :class="cite.armed ? 'ph-crosshair' : 'ph-crosshair-simple'"></i>
    <span x-text="cite.armed ? 'citing' : 'cite off'"></span>
  </button>

  <span class="sep"></span>

  <span class="stat"><span class="n" x-text="cite.groupNo"></span> group</span>
  <span class="stat"><span class="n" x-text="cite.inGroup"></span> in group</span>
  <span class="stat"><span class="n" x-text="cite.total"></span> total</span>

  <span class="flash" x-show="cite.flash" x-text="cite.flash"></span>

  <span class="grow"></span>

  <button type="button" class="tool" @click="next()" :disabled="!cite.inGroup"
          title="Next citation group (n)">
    <i class="ph ph-plus-circle"></i> next group</button>
  <button type="button" class="tool" @click="clear()" :disabled="!cite.inGroup"
          title="Clear this group (right-click the canvas)">
    <i class="ph ph-eraser"></i> clear</button>
  <button type="button" class="tool" @click="reset()" :disabled="!cite.total"
          title="Drop every citation">
    <i class="ph ph-trash"></i> reset</button>
  <button type="button" class="tool"
          @click="showReport = !showReport" :disabled="!cite.total"
          title="Show the clipboard block">
    <i class="ph ph-eye"></i> report</button>
  <button type="button" class="primary" @click="copy()" :disabled="!cite.total"
          title="Copy the fenced block">
    <i class="ph ph-clipboard-text"></i> copy</button>

  <div x-show="showReport" class="report-pop">
    <div class="report-head">
      <span>clipboard block</span>
      <button type="button" @click="showReport = false"><i class="ph ph-x"></i></button>
    </div>
    <pre x-text="report"></pre>
  </div>
</footer>`,
  }));
}
