# Script Editor

A minimal, single-window shell script editor for Linux. Open a `.sh`, `.bash`, or `.zsh` file, see it highlighted, see what shellcheck thinks of it, run it in your terminal.

Built on Tauri 2 (Rust + system webview) with a TypeScript frontend and CodeMirror 6. See [SPEC.md](SPEC.md) for the design rationale.

## Features

- **sh, bash, zsh** — the dialect is read from the shebang, then the file extension. Shown in the status line.
- **Lint as you type** — sh and bash go through the system `shellcheck`; zsh gets a syntax check from `zsh -n`. Findings are underlined; hover for the message.
- **Run in terminal** — `Ctrl+Enter` saves the script, opens a new window of your own terminal emulator, runs it, and leaves the shell open.
- **Environment sidebar** — `NAME` / `value` rows passed to the script on Run. Stored as a plain dotenv file next to the script (`deploy.sh` → `deploy.env`).
- **Palette-only highlighting** — no extra colors.
- **Quiet by design** — no settings panel, no project tree, no built-in terminal.

## Requirements

`shellcheck` for sh / bash findings (the `.deb` recommends it). Without it the editor works and the status line says `shellcheck not installed`.

## Keybindings

| Action              | Key            |
|---------------------|----------------|
| New                 | `Ctrl+N`       |
| Open                | `Ctrl+O`       |
| Save                | `Ctrl+S`       |
| Save As             | `Ctrl+Shift+S` |
| Run in terminal     | `Ctrl+Enter`   |
| Toggle sidebar      | `Ctrl+\`       |
| Undo / Redo         | `Ctrl+Z` / `Ctrl+Shift+Z` |
| Font size           | `Ctrl+=` / `Ctrl+-` / `Ctrl+0` |
| Quit                | `Ctrl+Q`       |

## Run from CLI

```sh
krill-script-editor path/to/script.sh
```

Without an arg, the app starts on an empty `untitled.sh`.

## Build from source

Requires Rust 1.77+, Node 20+, pnpm, and Tauri 2's Linux build deps.

```sh
pnpm install
pnpm tauri dev      # development with hot reload
pnpm tauri build    # release artifacts in src-tauri/target/release/bundle/
```

## Releasing

Bump the version in `package.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json` (all three must match), then:

```sh
pnpm release
```

This runs `tauri build` and gathers AppImage + .deb under `release/v<version>/` with SHA256 checksums. Tag and push to trigger the GitHub Release workflow.

## License

MIT.
