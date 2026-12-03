# cody

Browse a codebase as UML in your browser — and cite code back to your agent.

![cody showing a Rust module as a UML class diagram, with two citation groups marked](docs/screenshot.png)

> `cody web` on a Rust project, scoped to one module. Containment diamonds run
> from `mappings.rs` to the types it declares; `«struct»` and `«enumeration»`
> are real UML stereotypes, `+`/`-` real visibility. Citation mode is armed
> (bottom-left): the bright rows are the group being built, the dimmer ones
> were cited earlier, and the panel names exactly what the next click would
> cite — `src/mappings.rs:81-83`.

`cd` into any project, run `cody web`, and your browser opens on a class
diagram of what is there. Navigate the tree, read the diagram, drill into
source lines. Then press **E** and point: clicking a class, a function, or a
range of lines adds it to a Citation Group on your clipboard. Paste that into
your agent's chat and it knows *exactly* what you meant.

If the worktree is dirty, cody opens in **diff mode** — the tree lists only the
files you changed, the diagram only the types you changed, and the source view
folds every unchanged line away. See [Diff mode](#diff-mode).

It is [hilite](https://github.com/mikesmullin/hilite) for code instead of DOM.
hilite cites a rendered UI region by xpath; cody cites a symbol by id. Same
gestures (`E` arms, click toggles, `N` next group), same fenced clipboard
block — different subject.

```bash
cd ~/src/my-project
cody web                 # → http://127.0.0.1:3097, browser opens
```

## Why

Telling an agent "fix the retry logic" makes it go looking. Telling it

```
- sym:    src/agent.mjs#withProviderRetry
  kind:   function (exported, async)
  file:   src/agent.mjs:721-790
  sig:    withProviderRetry(fn, opts = {})
```

does not. The citation names a file, a line range and a signature, so there is
nothing left to guess — and no chance it edits the other `retry` three modules
over.

## Usage

```
cody web [dir]        scan dir (default: .) and open the browser UI
cody graph [dir]      print the scanned graph as JSON
cody symbols [dir]    list every symbol as  kind<TAB>id<TAB>file:line
cody diff [dir]       what the worktree changed, and the symbols it touched
cody langs            list supported languages
```

| option | |
|--------|--|
| `--port <n>` | port for `web` (default 3097) |
| `--no-open` | do not launch a browser |
| `--host <h>` | bind address (default `127.0.0.1`) |
| `--no-diff` | skip git entirely; no diff mode in the UI |

### Gestures

| gesture | effect |
|---------|--------|
| `E` | arm / disarm citation mode. Ignored while the filter box has focus, so typing is never hijacked. |
| `Esc` | disarm, keeping citations (or clear the focused box) |
| hover | outline the target and fill the reference panel: symbol id, kind, file, range, signature |
| click a **box header** | cite the whole module / class / struct |
| click a **member row** | cite that function, method or field |
| click a member row (not armed) | jump to its source |
| click + drag the **source gutter** | cite a line range |
| crosshair button in the gutter | cite the whole symbol that line belongs to |
| `N` | clear the visible selection and start the next citation group; citations already made are retained |
| right-click | clear the current group |
| `F` | fit the diagram to the window |
| `/` | focus the filter box |
| `G` | diff mode on / off |
| click a **fold banner** | reveal the unchanged lines it is hiding |
| collapse all | fold every folder and file; the tree **starts collapsed**, and a search sees past it |
| scroll | zoom, about the pointer |
| drag the background | pan |
| **middle-drag** | pan from anywhere, boxes included — the left button over a box belongs to selecting and citing |

Every citation goes to the clipboard immediately — the point is to paste into
a chat without reaching for a button. **Copy** re-copies if focus was lost.

## Diff mode

In a git worktree with uncommitted work, cody starts in diff mode, because the
code you are about to talk to an agent about is almost always the code you just
changed. `G` toggles it; the button in the top bar shows the counts.

The comparison is **against HEAD**, so staged and unstaged changes are one
thing — that is what "uncommitted" means to the person looking at it.

| view | diff mode shows |
|------|-----------------|
| **tree** | only changed files, and under each only the symbols a changed line falls inside. A changed file whose edit landed between symbols (an import, a comment) shows as a bare file row. Deleted files are listed, struck through, holding nothing. |
| **diagram** | only boxes a changed line falls inside, and inside each box only its changed members — a 40-method type reads as the three methods you edited. |
| **source** | changed lines highlighted; every unchanged run folds into one `156 unchanged lines` banner you can click to open. Deleted lines leave a `3 lines removed` marker, since they have no line left to highlight. |

Line numbers never change: folding is presentational, and a citation always
carries the real line in the file.

```
cody diff            # the same answer on stdout
cody diff --json     # …as JSON
```

Citations made in diff mode carry the fact:

```
scope:   diff vs HEAD (branch main)

- sym:    app/src/components/agent_editor.rs#isolation_mode
  kind:   function (visibility -)
  file:   app/src/components/agent_editor.rs:204-217
  changed: lines 204-217
```

That `changed:` line is the point. Without it the agent gets "look at this
function"; with it, "look at what I just changed in this function" — and the
symbol id alone cannot express the difference.

## The reference

One triple-backticked block holding every citation group, numbered so you can
paste once and then refer to `(1)`, `(2)`, `(3)`:

````
```
# cody reference

## [1] Citation Group

root:    /workspace/agl
when:    2026-12-02T21:20:04.001Z
tool:    cody v0.1.0
via:     click
matched: 2 symbol(s)

- sym:    src/agent.mjs#chatCompletions
  kind:   function (exported, async)
  file:   src/agent.mjs:256-317
  sig:    chatCompletions(body, { signal } = {})
- sym:    src/switch.mjs#runSwitch
  kind:   function (exported, async)
  file:   src/switch.mjs:118-248
  sig:    runSwitch({ domain, input, state: startState, decide, signal = null } = {})

## [2] Citation Group

root:    /workspace/agl
when:    2026-12-02T21:22:30.524Z
tool:    cody v0.1.0
via:     line-range
matched: 1 symbol(s)

- sym:    src/lib/debug.mjs:L2-L5
  kind:   line-range
  file:   src/lib/debug.mjs:2-5
  code:   |
      if (process.env.DEBUG == '1') {
        console.debug((msg ? msg + ' ' : '') + (obj ? JSON.stringify(obj) : ''));
      }
    }
```
````

Group numbers are never re-indexed, so a cleared group leaves a gap rather
than renumbering the others — `(2)` in a chat always means the same citation.

## Languages

| language | boxes | members |
|----------|-------|---------|
| **Rust** | `struct`, `enum` «enumeration», `trait` «trait», type aliases | fields with types, inherent + trait methods, consts |
| **JavaScript** | the module, plus a box per `class` | functions, methods, getters/setters, fields, exported consts |
| **CSS** | the stylesheet, plus a box per `@media`/`@supports`/`@keyframes` | selectors (with declaration counts), custom properties |
| **HTML** | the document | elements carrying an `id`, a `class`, or semantic weight |

Grammars come from `@vscode/tree-sitter-wasm`, which ships 16 of them —
adding Python, Go, Java or TypeScript is one entry in `src/scan/langs.mjs`
plus an extractor in `src/scan/extract/`. The HTML grammar is vendored (see
below).

### What the edges mean

| edge | drawn as | from |
|------|----------|------|
| `import` | plain arrow | `import`, `require`, dynamic `import`, `use`, `mod x;`, `@import` |
| `nests` | dashed, diamond | a class/struct/at-rule declared inside its file |
| `implements` | dashed, hollow triangle | `impl Trait for Type` |
| `extends` | solid, hollow triangle | `class A extends B` |
| `styles` / `scripts` | plain arrow | `<link href>` / `<script src>` |

Dependencies that leave the project are hidden by default — tick **external**
to fold them back in, one arrow per package or crate.

## How it works

- **The module is the classifier.** Most JavaScript in the wild has no classes
  at all (the project this was built against has 5k lines and zero), so a
  literal class diagram would be empty. Treating the file as the box and its
  exports as the public members is what actually produces a readable diagram;
  real classes still get their own box, nested inside the module's.

- **`impl` blocks are not boxes.** A reader wants `Parser` with all its
  methods, not `Parser` beside three anonymous impl blocks. Impls resolve onto
  the type they implement, and only the trait relationship survives as an
  edge. Because `impl Foo` is legal *above* `struct Foo`, declaration happens
  in a first pass and resolution in a second — a single pass invents an orphan
  box for the impl and then a second box for the struct.

- **Nothing is left unconnected.** A box with no edges lands in layer 0, so a
  project's every type would lay out as one unreadable row. Declaring a type
  emits a containment edge from its file, which is both accurate UML and what
  makes the layering mean something.

- **Layering tolerates cycles.** Two modules importing each other is normal and
  a longest-path layering would not terminate on it, so back-edges are removed
  by DFS before layering and still drawn afterwards, bowed out to the side so
  a cycle looks like a cycle.

- **Semantic zoom.** Below ~62% the member rows stop being legible and start
  being grey smear, so they are dropped and the boxes shrink to headers. The
  question at that scale is "what depends on what", not "what are the
  arguments".

- **Wide layers wrap.** A layer is a row, and a row of 24 boxes is 7,700px
  wide — which fits a window at 16%, where nothing is legible. So a layer
  splits into as many rows as it takes to keep the canvas near a 1.7 aspect
  ratio, at a width derived from the layout's own totals rather than from the
  window (deciding layout from the viewport and then fitting to it is the
  bistable trap that `fit` already learned about). Diff mode made this urgent,
  since its boxes are mostly unconnected and all pile into layer 0, but a large
  clean project was laying out 39,000px wide.

- **The diff is read at scan time, not in the browser.** git's line numbers and
  the parser's line numbers are only comparable if they came from the same read
  of the file. Polling git separately would be cheaper and would quietly
  mis-mark every symbol below an edit.

- **Untracked files are listed one by one** (`--untracked-files=all`). git's
  default collapses a wholly-new directory into a single `newdir/` entry, which
  matches no scanned file — so every file in a new folder would be invisible in
  exactly the mode meant to show new work.

- **A changed file cody cannot parse is still named.** A dirty `Cargo.lock` or
  `README.md` has no grammar and so no symbols, but counting it in the top bar
  and then not listing it would leave two numbers on screen disagreeing. Diff
  mode counts what it can show and says what it cannot.

- **Pan and zoom never redraw.** m.js owns every structural change; a drag
  writes exactly one `transform` attribute per frame. The one exception is
  crossing the semantic-zoom threshold, which really is structural — and that
  fires on a threshold crossing, not per frame.

- **Citations are retained per group, and the report is rebuilt from the
  retained data** — never re-read from the current view. A group cited before
  you changed the filter still renders exactly as it was cited.

- **Hover and click can never disagree.** Every box and every member row is a
  real addressable element carrying its symbol id, so the reference panel
  always describes precisely what a click would cite.

- **The server is loopback-only and serves a whitelist.** `cody web` hands out
  the full text of every source file under the scanned root, which does not
  belong on `0.0.0.0` by accident. `/api/source` will only read a path the
  scan already found, so `?file=../../.ssh/id_rsa` resolves to nothing.

## Built with

[m.js](https://github.com/mikesmullin/m-js) for the UI (components, stores,
and SVG straight from the template), [Bun](https://bun.sh) for the CLI and
server, [tree-sitter](https://tree-sitter.github.io) for real concrete syntax
trees rather than regex guesses, and
[Phosphor](https://phosphoricons.com) for icons.

> **Why the HTML grammar is checked in.** `tree-sitter-wasms` is the obvious
> one-stop package — 36 grammars, one dependency — but its HTML grammar is
> built against the legacy `dylink` ABI and *traps on any tag outside the
> known HTML set*: `<rect>`, `<path>`, `<g>`, `<my-widget>`. That is inline
> SVG and web components, i.e. most real pages, and an 82-byte document
> reproduces it. So javascript, rust and css come from
> `@vscode/tree-sitter-wasm` (maintained, current ABI) and HTML is vendored
> from the `tree-sitter-html` release. A grammar that traps costs only its own
> file — the parser stays usable and the scan finishes — but it costs that file
> entirely, which is why it was worth fixing rather than tolerating.

## Layout

| path | what it is |
|------|------------|
| `bin/cody.mjs` | the CLI |
| `src/scan/langs.mjs` | extension → grammar registry |
| `src/scan/parser.mjs` | tree-sitter runtime, grammars cached per language |
| `src/scan/walk.mjs` | directory walk, ignores vendored trees |
| `src/scan/model.mjs` | the one shape every extractor produces |
| `src/scan/extract/*.mjs` | one extractor per language |
| `src/scan/graph.mjs` | scan + edge resolution + diff annotation |
| `src/scan/git.mjs` | worktree status and changed line ranges |
| `src/server/serve.mjs` | the local web service |
| `web/lib/layout.mjs` | layered DAG layout (pure, testable) |
| `web/lib/diff.mjs` | folding unchanged lines (pure, testable) |
| `web/lib/cite.mjs` | citation groups + clipboard |
| `web/components/*.mjs` | m.js components: diagram, tree, source, panel, cite bar |

## Tests

```bash
bun test tests/
```

164 tests over the extractors, edge resolution, layout, citations, the diff
and the server — including path-traversal refusal, a real temporary git repo
for the worktree cases, and a named regression test for each defect called out
above.

## License

MIT — see [LICENSE](LICENSE).
