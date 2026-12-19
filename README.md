# IT IDE

A browser IDE for the **IT** programming language. No build step, no dependencies,
no server — plain ES modules that run straight from a static host.

## Quick start

```bash
# serve the folder (ES modules need http://, not file://)
python -m http.server 8000
# or
npx serve .
```

Open `http://localhost:8000`.

## Deploy to GitHub Pages

1. Push this folder to a repo.
2. **Settings → Pages → Build and deployment → Source: Deploy from a branch.**
3. Pick the branch and `/ (root)`, save.

Every path is relative, so it works from a project subpath
(`user.github.io/repo/`) without changes.

## Layout

Deliberately close to PyCharm, but flat: a left icon rail, a project card, the
editor card, a docked tool window and a status bar. No menu bar, no toolbar.
Everything is monochrome except the syntax highlighting. Draggable splitters,
sizes persisted.

Only `index.html`, `styles/` and `src/` are needed to deploy. `tests/` is
development-only — it is harmless to ship, but it can be left out of the repo
(or ignored with a [`.gitignore`](.gitignore)) if you prefer.

| Area | What it does |
|---|---|
| **Terminal** | Linux-style shell over the virtual filesystem. `ls cd pwd mkdir touch cat rm rmdir cp mv echo head tail wc find grep sort uniq diff stat file tree history help export env` plus pipes, `>`, `>>`, `&&`, `\|\|`. Tab completion, history with ↑/↓. Typing an `.it` file's path (`it hello.it`, or just `hello.it`) runs it in the Console. |
| **Console** | The program's own output: `SAY`, `ASK` prompts, faults. **This is where `ASK` is answered** — it never blocks the rest of the IDE. |
| **Preview** | A canvas for the program's floating windows (`WIN`, `POS`, `SIZE`, `ROW`, `TEXT`, `BAR`, `BOX`, `BTN`, `COLOR`, `HIDE`, `SHOW`, `CLOSE`). Live widgets update as slots change. |
| **Problems** | Syntax and runtime faults, click to jump to the line. Also lists project-wide search hits. |
| **Debug** | Breakpoints, single stepping and a live slot inspector. |

Terminal and Console are separate on purpose: the Terminal is *your* shell,
the Console is the *program's* stdout.

Programs that never call `WIN` are pure console programs — output lands in the
Console and the Preview stays empty. The first `WIN` is what makes it a GUI
program; Preview opens automatically.

## Editing

- **Find / Replace** — `Ctrl+F`, `Ctrl+H`. Match counter, `Enter` / `Shift+Enter`
  to cycle, `Aa` for case sensitivity, Replace / Replace all. `Replace all` is a
  single undo step.
- **Navigation** — `Ctrl+G` go to line, `Ctrl+Shift+N` go to file,
  `Ctrl+Shift+F` find in project.
- **Project tree** — right-click for Open / Rename / Duplicate / New / Delete,
  or `F2` to rename and `Del` to delete the selected file. Deleting asks first.
- **Unsaved work is safe.** Dirty buffers are mirrored to IndexedDB as you type
  and restored (with the open tabs) on reload. Closing a dirty tab asks first,
  and the browser warns before leaving the page.
- **Live syntax markers** — the offending line gets a red squiggle in the editor
  and a red gutter dot; the editor's top-right ✓ means the file parses. Every
  syntax error in the file is reported, not just the first.
- **Linter** — warnings in the Problems pane for real mistakes: a slot read
  before it is set, an unused `MARK`, code after `STOP`, widgets outside `WIN`,
  a `LOOP` with no `NEXT`, empty blocks.
- **Hover docs** — rest the mouse on any keyword to see its manual entry,
  signature and related keywords. Nothing to maintain: it reads the embedded
  manual.
- **Format document** — `Ctrl+Shift+I` re-indents to four spaces per level and
  uppercases keywords.
- **Local History** — every save is snapshotted (40 per file). Browse them in
  the History tool window or the tree's right-click menu, and restore any one
  as an unsaved edit.
- **Installable / offline** — the IDE is a PWA (`manifest.webmanifest` +
  `sw.js`), so it installs on a phone's home screen and works with no network.
- **Phone layout** — below 760px the sidebar collapses and the tool window
docks under the editor.

## Debugging

| Step | How |
|---|---|
| Set a breakpoint | Click a line number in the gutter (click again to remove) |
| Start debugging | `F5`, or the **▶▶ Debug** button in the Debug pane |
| Run to next breakpoint | `F5` / **▶ Continue** |
| Advance one statement | `F10` / **⤼ Step** |
| End the run | `Shift+F5` / **■ Stop** |

Breakpoints are remembered per file. While paused, the current statement gets a
`▶` marker in the gutter and the slot inspector lists every assigned `ITn`
with its current value; values that changed since the previous stop are
highlighted. With no breakpoints set, `F5` stops on the first statement.

`ASK` still waits for Console input while debugging, exactly as it does in a
normal run.

## Keyboard

| Key | Action |
|---|---|
| `Ctrl+Enter` | Run |
| `Ctrl+Shift+Enter` | Run with a RANDIT seed (reproducible runs) |
| `Ctrl+F2` | Stop |
| `F5` | Debug / continue |
| `F10` | Step one statement |
| `Shift+F5` | Stop debugging |
| `Ctrl+F9` | Syntax check |
| `Ctrl+S` | Save |
| `Ctrl+F` / `Ctrl+H` | Find / Replace in file |
| `Ctrl+G` | Go to line |
| `Ctrl+Shift+N` | Go to file |
| `Ctrl+Shift+F` | Find in project |
| `F2` | Rename selected file in the project tree |
| `Del` | Delete selected file in the project tree |
| `Ctrl+W` | Close editor |
| `Ctrl+Space` | Code completion |
| `Ctrl+Shift+M` | Maximize / restore the tool window (Preview fills the whole work area) |
| `Ctrl+Shift+I` | Format document |
| `Ctrl+` `` ` `` | Show / hide the tool window |
| `Ctrl+`/ | Toggle comment |
| `Tab` | Insert four spaces (IT indents with spaces; tabs are a syntax error) |
| `Enter` | Auto-indent to the current line's depth |

## Storage

Everything lives in **IndexedDB** (`it-ide`), so files survive a reload.
Besides files it stores: unsaved drafts, the open tab set, breakpoints, splitter
sizes and the theme. Clearing site data wipes all of it — use **Export Project**
to keep a JSON backup, and **Import** to restore one.

## Files

```
index.html                 layout
styles/ide.css             monochrome shell (dark + light)
styles/animations.css      motion
src/main.js                wiring, actions, tree, tabs, find, debug UI
src/docs/it-manual.js      GENERATED from it/it-lang.txt — do not edit
src/docs/docs.js           splits the manual into per-keyword hover docs
src/docs/lint.js           style/correctness warnings over the AST
src/interpreter/tokens.js  keyword table and line classification
src/interpreter/parser.js  indentation-based parser, chain linking
src/interpreter/runtime.js execution, chains, slots, faults, debugger pauses
src/fs/vfs.js              IndexedDB virtual filesystem
src/shell/shell.js         command parser + builtin commands
src/editor/editor.js       textarea + highlight overlay editor
src/editor/highlight.js    IT syntax highlighting
src/ui/console.js          program output + ASK input
src/ui/preview.js          IT window/widget renderer
src/ui/findbar.js          Ctrl+F / Ctrl+H bar
src/ui/terminal.js         interactive shell pane
src/ui/runner.js           binds runtime to Console + Preview, debug control
tests/harness.html         interpreter + keyword + manual + linter tests (117)
tests/keywords.js          coverage matrix: all 45 keywords
tests/manual.js            the embedded manual must match the language
tests/lint.js              the linter flags mistakes and ignores clean code
tests/vfs-shell.html       filesystem + shell tests (26)
tests/selftest.js          in-IDE suite, Tools > Run Interpreter Self-Tests (28)
tests/gen-manual.pl        regenerates src/docs/it-manual.js
tests/serve.pl             tiny static server (no node/python needed)
manifest.webmanifest      PWA metadata
sw.js                      offline cache
icon.svg                   app icon
```

## Testing

- **In the IDE:** Tools → *Run Interpreter Self-Tests*.
- **Standalone:** `http://localhost:8000/tests/harness.html` and
  `http://localhost:8000/tests/vfs-shell.html`.
- **After editing the manual:** `perl tests/gen-manual.pl it/it-lang.txt
  src/docs/it-manual.js`, then the manual test in `harness.html` will pass
  again. The test fails when the embedded copy drifts.

## Known deviations from the language manual

The manual leaves some behaviour undefined. The interpreter picks these; if
your real `it` runtime differs, change these in `runtime.js`.

1. **`RANDNO` draw order in a chain.** Operands are evaluated in source order at
   chain start (§2 step 1), then PEMDAS reorders the *reduction*. A `RANDNO`
   therefore draws in source order regardless of precedence.
2. **`WAIT` yields instead of freezing.** The manual says `WAIT` blocks the
   single-threaded interpreter; here it awaits so the UI stays responsive.
   Behaviour the program can observe is unchanged.
3. **`STOP` inside a `RUN` subroutine** exits the subroutine only (treated as
   `RETURN`). `STOP` inside a loop inside a subroutine still breaks that loop.
4. **`NEXT` inside a subroutine** acts on the subroutine's own loops only.
5. **Integer width** is JavaScript's 64-bit float with `Math.trunc` division.
   Values above 2^53 lose precision.
6. **`ASKKEY`** is synchronous on `keydown`; keys with no ASCII code store 0,
   `Enter` stores 13 (§4.44).
7. **`BOX`** writes the parsed integer into the slot on `change`; invalid input
   reverts to the stored value.
8. **`COLOR n` is greyscale, not colour.** The manual's §4.43 table is a
   rainbow. The IDE shell was specified as pure black-and-white, so the seven
   `COLOR` values map onto a grey ramp with the same brightness ordering
   (`IT7` brightest). Programs behave identically; only the palette differs.
   Restore real hues by editing `COLORS` in `src/editor/highlight.js`.
9. **Debugging pauses before a statement**, not after it, so the line shown is
   the one about to execute.
