# Script Editor — Spec (v1)

Edits shell scripts. Open a `.sh`, `.bash`, or `.zsh` file, see it highlighted, see what shellcheck thinks of it, run it in your terminal.

## Identity

| Field       | Value                              |
|-------------|------------------------------------|
| Slug        | `script-editor`                    |
| productName | `Script Editor`                    |
| Binary      | `krill-script-editor`              |
| Identifier  | `software.krill.script-editor`     |
| State dir   | `$XDG_STATE_HOME/krill-script-editor/` |
| Repo        | `krill-software/script-editor`     |
| Icon        | Lucide `file-terminal`             |
| Kind        | Quiet (writing) — no rail, controls live in the menu bar |

## Goals

- Open, edit, save one shell script at a time.
- Syntax highlighting for sh, bash, and zsh.
- Inline lint findings as you type.
- One action to run the script in the user's own terminal.
- Environment variables for Run, kept in a plain file next to the script.

## Non-goals (v1)

- No built-in terminal, output pane, or REPL. The user already has a terminal; the app hands the script to it.
- No other languages (Python, fish, PowerShell…). Shell only.
- No autocomplete, no snippets, no formatter, no auto-fix for findings.
- No project tree, tabs, or multi-file search.
- No settings (dialect, lint rules, and terminal are all detected, not configured).
- No named environment profiles (dev / staging / prod). One set of variables per script.
- No script arguments field.
- No Windows/macOS builds.

## Stack

- **Shell:** Tauri 2.
- **Frontend:** TypeScript + Vite. Editor: CodeMirror 6 with the `shell` stream mode from `@codemirror/legacy-modes` and `@codemirror/lint` for findings.
- **Chrome:** [`@krill-software/desktop-ui`](https://github.com/krill-software/desktop-ui).
- **State / fs / dev helpers:** [`krill-desktop-core`](https://github.com/krill-software/desktop-core).

## Dialect

The dialect is detected, never chosen:

1. A shebang on line 1 naming `sh`, `dash`, `bash`, or `zsh` wins (`dash` is treated as `sh`).
2. Otherwise the file extension: `.bash` → bash, `.zsh` → zsh, anything else → sh.

The dialect is shown in the status line and decides both the linter and the interpreter used by Run.

## Lint

Lint runs on the buffer (not the saved file) about 400ms after the last edit.

| Dialect    | Checker                                  | Coverage            |
|------------|------------------------------------------|---------------------|
| sh, bash   | system `shellcheck --shell=<dialect>`    | Full shellcheck     |
| zsh        | `zsh -n`                                 | Syntax errors only — shellcheck does not support zsh |

Findings are a wavy underline on the offending range; hovering shows the message and the `SC` code. The status line carries the count.

shellcheck is not bundled. The `.deb` recommends it; when it is missing the status line says `shellcheck not installed` and the editor otherwise works normally.

## Highlighting

Palette-only — no extra colors:

| Token              | Style                      |
|--------------------|----------------------------|
| Keyword            | Space Cadet, bold          |
| String             | Shimmering Blush           |
| Variable (`$x`)    | Brilliant Rose             |
| Comment, shebang   | Artichoke, comment italic  |
| Flag (`-x`)        | Artichoke                  |
| Everything else    | Space Cadet                |

## Run

`File → Run in terminal` (`Ctrl+Enter`):

1. Saves the script if it is dirty or untitled (Save As dialog for untitled).
2. Opens a new window of the user's terminal emulator, with the script's folder as working directory.
3. Runs `<dialect interpreter> <path>` with the script's environment variables (see Environment), prints the exit code, then leaves an interactive `$SHELL` open so the output stays readable.

Terminal lookup order: `xdg-terminal-exec`, `$TERMINAL`, `x-terminal-emulator`, then a short list of known emulators. If none is found, an error dialog says so.

The script does not need its executable bit set; the app never changes file permissions.

## Environment

A left sidebar (`View → Toggle sidebar`, `Ctrl+\`) lists `NAME` / `value` rows that are passed to the script on Run. Lint ignores them.

- **Storage:** a dotenv sidecar next to the script — `deploy.sh` → `deploy.env`. Plain `NAME=value` lines, single-quoted when needed, so it also works without the app: `set -a; . ./deploy.env`.
- **Written** when a row is edited or removed and before Run — independent of the script's own dirty state. Removing the last variable deletes the sidecar.
- **Read** when a script is opened. Comments and blank lines in a hand-written sidecar are ignored, and are not kept when the app rewrites the file.
- **Visibility:** the sidebar is shown by default. Hiding it is remembered in `state.json`; it still opens on its own when the opened script has a sidecar with variables.
- Rows whose name is not a valid identifier are neither saved nor passed.
- Values are stored in plain text. This is not a secret manager.

## Typography

- JetBrains Mono (`--fm-mono`), 14px default, adjustable via `Ctrl+=` / `Ctrl+-` / `Ctrl+0` (12–28, persisted).
- Line height 1.6. Lines do not wrap — long lines scroll horizontally.
- Line numbers visible.

## UX

- Single window per file. Filename centered in the titlebar; dirty state as the accent `•`.
- Status line: `vX.Y.Z` left; `Ln · Col · <dialect> · <lint state>` right.
- Canonical actions: New, Open, Save, Save As, Quit, Undo, Redo, Select All, Toggle sidebar. Custom: Run in terminal (File), font size (View).
- Opening with no argument gives an empty `untitled.sh`.
- Confirm on close / new / open when dirty. No autosave.

## File handling

- **Formats:** `.sh`, `.bash`, `.zsh` (and anything else opened explicitly). Default save extension `.sh`.
- **MIME:** `application/x-shellscript`.
- **Encoding:** UTF-8 only.
- **Open from CLI:** `krill-script-editor path/to/script.sh`.

## Milestones

1. **M1 — Edit, lint, run.** Open / edit / save, dialect detection, highlighting, shellcheck + `zsh -n` findings, Run in terminal, environment sidecar.
2. **M2 — Polish.** Text search (`Ctrl+F`), external-change detection, landing page, release.
