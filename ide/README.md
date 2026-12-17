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

Deliberately close to PyCharm: menu bar, toolbar, project tree, editor with
gutter and syntax highlighting, bottom tool windows, status bar. Draggable
splitters, both sizes persisted.

| Area | What it does |
|---|---|
| **Terminal** | Linux-style shell over the virtual filesystem. `ls cd pwd mkdir touch cat rm rmdir cp mv echo head tail wc find grep sort uniq diff stat file tree history help export env` plus pipes, `>`, `>>`, `&&`, `\|\|`. Tab completion, history with ↑/↓. |
| **Console** | The program's own output: `SAY`, `ASK` prompts, faults. **This is where `ASK` is answered** — it never blocks the rest of the IDE. |
| **Preview** | A canvas for the program's floating windows (`WIN`, `POS`, `SIZE`, `ROW`, `TEXT`, `BAR`, `BOX`, `BTN`, `COLOR`, `HIDE`, `SHOW`, `CLOSE`). Live widgets update as slots change. |
| **Problems** | Syntax and runtime faults, click to jump to the line. |

Terminal and Console are separate on purpose: the Terminal is *your* shell,
the Console is the *program's* stdout.

Programs that never call `WIN` are pure console programs — output lands in the
Console and the Preview stays empty. The first `WIN` is what makes it a GUI
program; Preview opens automatically.

## Keyboard

| Key | Action |
|---|---|
| `Ctrl+Enter` | Run |
| `Ctrl+F2` | Stop |
| `Ctrl+F9` | Syntax check |
| `Ctrl+S` | Save |
| `Ctrl+W` | Close editor |
| `Ctrl+Space` | Code completion |
| `Ctrl+`/ | Toggle comment |
| `Tab` | Insert four spaces (IT indents with spaces; tabs are a syntax error) |
| `Enter` | Auto-indent to the current line's depth |

## Storage

Everything lives in **IndexedDB** (`it-ide`), so files survive a reload.
Clearing site data wipes the project — use **File → Export Project** to keep a
JSON backup, and **Import** to restore one.

## Files

```
index.html                 layout
styles/ide.css             PyCharm Darcula + IntelliJ light theme
styles/animations.css      motion
src/main.js                wiring, actions, menus, tree, tabs
src/docs/it-manual.js      the IT v1.4 manual, embedded (generated)
src/interpreter/tokens.js  keyword table and line classification
src/interpreter/parser.js  indentation-based parser, chain linking
src/interpreter/runtime.js execution, chains, slots, faults
src/fs/vfs.js              IndexedDB virtual filesystem
src/shell/shell.js         command parser + builtin commands
src/editor/editor.js       textarea + highlight overlay editor
src/editor/highlight.js    IT syntax highlighting
src/ui/console.js          program output + ASK input
src/ui/preview.js          IT window/widget renderer
src/ui/terminal.js         interactive shell pane
src/ui/runner.js           binds runtime to Console + Preview
tests/harness.html         interpreter conformance tests (50)
tests/vfs-shell.html       filesystem + shell tests (26)
tests/selftest.js          in-IDE suite, Tools > Run Interpreter Self-Tests (28)
tests/serve.pl             tiny static server (no node/python needed)
```

## Testing

- **In the IDE:** Tools → *Run Interpreter Self-Tests*.
- **Standalone:** `http://localhost:8000/tests/harness.html` and
  `http://localhost:8000/tests/vfs-shell.html`.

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
