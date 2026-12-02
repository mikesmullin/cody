/**
 * The reference panel — hilite's idea, carried over.
 *
 * Whatever the pointer is over, this panel says exactly what would be cited if
 * you clicked: the symbol id, its kind, its file and line range, its signature.
 * Hover and click read the same id, so the panel can never describe one thing
 * while the click cites another.
 */

export function registerPanel(M) {
  M.component('codyPanel', () => ({
    get graph() { return M.store('graph'); },
    get view() { return M.store('view'); },
    get cite() { return M.store('cite'); },

    get target() {
      const id = this.view.hoverId ?? this.view.focusId;
      if (!id) return null;
      const node = this.graph.node(id);
      if (node) {
        return {
          id: node.id,
          what: node.stereotype ? `«${node.stereotype}» ${node.kind}` : node.kind,
          file: node.file,
          from: node.line,
          to: node.endLine,
          extra: `${node.members.length} member(s)`,
          lang: node.lang,
        };
      }
      const hit = this.graph.member(id);
      if (!hit) return null;
      const { node: owner, member } = hit;
      const flags = [
        member.exported ? 'exported' : null,
        member.async ? 'async' : null,
        member.static ? 'static' : null,
      ].filter(Boolean);
      return {
        id: member.id,
        what: `${member.kind}${flags.length ? ' · ' + flags.join(' · ') : ''}`,
        file: owner.file,
        from: member.line,
        to: member.endLine,
        sig: member.sig ? `${member.name}${member.sig}` : null,
        returns: member.returns,
        extra: `visibility ${member.vis}`,
        lang: owner.lang,
      };
    },

    get where() {
      const t = this.target;
      if (!t) return '';
      return t.from === t.to ? `${t.file}:${t.from}` : `${t.file}:${t.from}-${t.to}`;
    },

    template: `
<aside class="panel" :class="cite.armed ? 'armed' : ''">
  <div x-show="!target" class="panel-idle">
    <i class="ph ph-cursor"></i>
    <span>Point at a box or a member.</span>
  </div>
  <template x-if="target">
    <div class="panel-body">
      <div class="panel-row"><span class="k">sym</span>
        <code class="v strong" x-text="target.id"></code></div>
      <div class="panel-row"><span class="k">kind</span>
        <span class="v" x-text="target.what"></span></div>
      <div class="panel-row" x-show="target.sig"><span class="k">sig</span>
        <code class="v" x-text="target.sig"></code></div>
      <div class="panel-row" x-show="target.returns"><span class="k">type</span>
        <code class="v" x-text="target.returns"></code></div>
      <div class="panel-row"><span class="k">file</span>
        <code class="v" x-text="where"></code></div>
      <div class="panel-row"><span class="k">note</span>
        <span class="v dim" x-text="target.extra"></span></div>
    </div>
  </template>
  <div class="panel-hint" x-show="cite.armed">
    <i class="ph ph-crosshair"></i> click to cite · <kbd>n</kbd> next group ·
    <kbd>e</kbd> disarm
  </div>
</aside>`,
  }));
}
