import "@krill-software/desktop-ui/styles";
import "./styles.css";

import { mountChrome, showBootError } from "@krill-software/desktop-ui";

import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize, LogicalPosition } from "@tauri-apps/api/window";
import { getMatches } from "@tauri-apps/plugin-cli";
import { confirm, message, open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";

import { redo, selectAll, undo } from "@codemirror/commands";

import { detectDialect, type Dialect } from "./dialect";
import { createEditor, type EditorHandle, type LintStatus } from "./editor";
import { buildEnvPanel, parseEnv, serializeEnv, sidecarPath, type EnvPanel } from "./env";

interface PersistedState {
  font_size?: number;
  sidebar_hidden?: boolean;
  window?: { width: number; height: number; x: number; y: number };
}

interface DocState {
  path: string | null;
  savedHash: number;
  currentHash: number;
}

const PRODUCT_NAME = "Script Editor";
const FONT_MIN = 12;
const FONT_MAX = 28;
const FONT_DEFAULT = 14;
const UNTITLED_NAME = "untitled.sh";
const SCRIPT_FILTER = { name: "Shell script", extensions: ["sh", "bash", "zsh"] };

const persisted: PersistedState = {};
const docState: DocState = {
  path: null,
  savedHash: hash(""),
  currentHash: hash(""),
};

let editor: EditorHandle;
let env: EnvPanel;
let saveStateTimer: number | undefined;
let titleEl: HTMLElement | null = null;
let metaEl: HTMLElement | null = null;

// ---- Hash + dirty tracking -------------------------------------------

function hash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function isDirty(): boolean {
  return docState.currentHash !== docState.savedHash;
}

// ---- Font size --------------------------------------------------------

let fontSize = FONT_DEFAULT;

function applyFontSize(size: number) {
  fontSize = Math.max(FONT_MIN, Math.min(FONT_MAX, size));
  document.documentElement.style.setProperty("--fm-font-size", `${fontSize}px`);
  persisted.font_size = fontSize;
  schedulePersist();
}

// ---- Status line ------------------------------------------------------

const status: { line: number; col: number; lint: LintStatus } = { line: 1, col: 1, lint: 0 };

function currentDialect(): Dialect {
  return detectDialect(editor.view.state.doc.line(1).text, docState.path);
}

function lintLabel(dialect: Dialect, lint: LintStatus): string {
  if (lint === "not-installed") return `${dialect === "zsh" ? "zsh" : "shellcheck"} not installed`;
  if (lint === "failed") return "lint failed";
  if (lint === 0) return "no issues";
  return lint === 1 ? "1 issue" : `${lint} issues`;
}

function renderStatus() {
  if (!metaEl) return;
  const dialect = currentDialect();
  metaEl.textContent = `Ln ${status.line} · Col ${status.col} · ${dialect} · ${lintLabel(dialect, status.lint)}`;
}

// ---- File helpers ----------------------------------------------------

function basename(path: string): string {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

function updateTitle() {
  const name = docState.path ? basename(docState.path) : UNTITLED_NAME;
  if (titleEl) titleEl.textContent = name;
  document.body.dataset.dirty = String(isDirty());
  const mark = isDirty() ? " •" : "";
  const label = `${name}${mark} — ${PRODUCT_NAME}`;
  document.title = label;
  getCurrentWindow().setTitle(label).catch(() => {});
}

function onDocChange(contents: string) {
  docState.currentHash = hash(contents);
  updateTitle();
}

/** The buffer now matches what is on disk at `path`. */
function markSaved(path: string | null, contents: string) {
  docState.path = path;
  docState.savedHash = hash(contents);
  docState.currentHash = docState.savedHash;
  updateTitle();
  // The path can change the dialect without the text changing.
  editor.relint();
  renderStatus();
  env.setNote(
    path
      ? `Passed to the script on Run. Stored in ${basename(sidecarPath(path))}.`
      : "Passed to the script on Run. Stored next to the script once it is saved.",
  );
}

// ---- Environment sidecar ---------------------------------------------

function setSidebar(visible: boolean) {
  document.body.dataset.aux = visible ? "visible" : "hidden";
}

/** Read the script's sidecar; no sidecar means no variables. */
async function loadEnv(scriptPath: string): Promise<void> {
  let vars: ReturnType<typeof parseEnv> = [];
  try {
    const res = await invoke<{ contents: string }>("read_file", { path: sidecarPath(scriptPath) });
    vars = parseEnv(res.contents);
  } catch {
    /* no sidecar */
  }
  env.set(vars);
  // A script that has variables always shows them.
  if (vars.length > 0) setSidebar(true);
}

/** Write the variables next to the script; no variables means no sidecar. */
async function saveEnv(): Promise<void> {
  if (!docState.path) return;
  const path = sidecarPath(docState.path);
  const vars = env.get();
  try {
    if (vars.length > 0) await invoke("write_file", { path, contents: serializeEnv(vars) });
    else await invoke("remove_file", { path });
  } catch (e) {
    await showError("Can't save the environment file", e);
  }
}

async function showError(title: string, e: unknown) {
  await message(String(e), { title, kind: "error" });
}

// ---- File open / save ------------------------------------------------

async function openPath(path: string): Promise<void> {
  try {
    const res = await invoke<{ path: string; contents: string }>("read_file", { path });
    editor.setDoc(res.contents);
    markSaved(res.path, editor.getDoc());
    await loadEnv(res.path);
  } catch (e) {
    await showError("Can't open this file", e);
  }
}

async function openViaDialog(): Promise<void> {
  if (!(await confirmDiscardIfDirty())) return;
  const selected = await openDialog({
    multiple: false,
    directory: false,
    filters: [SCRIPT_FILTER, { name: "All files", extensions: ["*"] }],
  });
  if (typeof selected === "string") await openPath(selected);
}

async function writeTo(path: string): Promise<boolean> {
  try {
    const contents = editor.getDoc();
    const written = await invoke<string>("write_file", { path, contents });
    const moved = written !== docState.path;
    markSaved(written, contents);
    // The variables follow the script to its new name.
    if (moved && env.get().length > 0) await saveEnv();
    return true;
  } catch (e) {
    await showError("Can't save this file", e);
    return false;
  }
}

async function save(): Promise<boolean> {
  return docState.path ? writeTo(docState.path) : saveAs();
}

async function saveAs(): Promise<boolean> {
  const selected = await saveDialog({
    defaultPath: docState.path ?? UNTITLED_NAME,
    filters: [SCRIPT_FILTER],
  });
  return typeof selected === "string" ? writeTo(selected) : false;
}

async function newFile(): Promise<void> {
  if (!(await confirmDiscardIfDirty())) return;
  editor.setDoc("");
  markSaved(null, "");
  env.set([]);
  editor.view.focus();
}

async function confirmDiscardIfDirty(): Promise<boolean> {
  if (!isDirty()) return true;
  return await confirm("You have unsaved changes. Discard them?", {
    title: "Unsaved changes",
    kind: "warning",
  });
}

async function quit(): Promise<void> {
  if (!(await confirmDiscardIfDirty())) return;
  await getCurrentWindow().close();
}

// ---- Run --------------------------------------------------------------

/** Runs what is on disk, so save first. */
async function runInTerminal(): Promise<void> {
  if ((isDirty() || !docState.path) && !(await save())) return;
  // A value still being typed has not fired its change event yet.
  await saveEnv();
  try {
    await invoke("run_in_terminal", {
      path: docState.path,
      dialect: currentDialect(),
      env: env.get().map((v) => [v.key, v.value]),
    });
  } catch (e) {
    await showError("Can't run this script", e);
  }
}

// ---- Chrome ----------------------------------------------------------

function initChrome() {
  const chrome = mountChrome({
    productName: PRODUCT_NAME,
    version: __APP_VERSION__,
    actions: {
      "new":        () => void newFile(),
      "open":       () => void openViaDialog(),
      "save":       () => void save(),
      "save-as":    () => void saveAs(),
      "quit":       () => void quit(),
      "undo":       () => { undo(editor.view); editor.view.focus(); },
      "redo":       () => { redo(editor.view); editor.view.focus(); },
      "select-all": () => { selectAll(editor.view); editor.view.focus(); },
      "toggle-sidebar": () => {
        const visible = document.body.dataset.aux !== "visible";
        setSidebar(visible);
        persisted.sidebar_hidden = !visible;
        schedulePersist();
      },
    },
    customMenu: [
      {
        group: "file",
        items: [
          { label: "Run in terminal", shortcut: "Ctrl+Enter", action: () => void runInTerminal() },
        ],
      },
      {
        group: "view",
        items: [
          { label: "Increase font size", shortcut: "Ctrl+=", action: () => applyFontSize(fontSize + 1) },
          { label: "Decrease font size", shortcut: "Ctrl+-", action: () => applyFontSize(fontSize - 1) },
          { label: "Reset font size",    shortcut: "Ctrl+0", action: () => applyFontSize(FONT_DEFAULT) },
        ],
      },
    ],
    showStatusLine: true,
    showAuxPane: true,
    updater: true,
  });
  titleEl = chrome.title;

  // Environment sidebar — shown unless the user hid it.
  env = buildEnvPanel(() => void saveEnv());
  chrome.aux!.appendChild(env.element);
  setSidebar(!persisted.sidebar_hidden);
  chrome.viewport.id = "viewport";

  const editorRoot = document.createElement("section");
  editorRoot.id = "editor-root";
  chrome.viewport.appendChild(editorRoot);

  // Version left, live state right — one span so the separators space evenly.
  chrome.statusInfo!.textContent = `v${__APP_VERSION__}`;
  metaEl = document.createElement("span");
  chrome.statusState!.appendChild(metaEl);

  editor = createEditor(editorRoot, {
    onChange: onDocChange,
    onCursor: (line, col) => {
      status.line = line;
      status.col = col;
      renderStatus();
    },
    onLint: (lint) => {
      status.lint = lint;
      renderStatus();
    },
    getDialect: currentDialect,
  });
  renderStatus();
}

// ---- Window persistence ---------------------------------------------

function schedulePersist() {
  if (saveStateTimer !== undefined) clearTimeout(saveStateTimer);
  saveStateTimer = window.setTimeout(() => {
    invoke("save_state", { state: persisted }).catch(() => {});
  }, 300);
}

async function installWindowPersistence() {
  const w = getCurrentWindow();
  if (persisted.window) {
    const { width, height, x, y } = persisted.window;
    await w.setSize(new LogicalSize(width, height)).catch(() => {});
    await w.setPosition(new LogicalPosition(x, y)).catch(() => {});
  }
  const record = async () => {
    try {
      const size = await w.innerSize();
      const pos = await w.outerPosition();
      const factor = await w.scaleFactor();
      persisted.window = {
        width: Math.round(size.width / factor),
        height: Math.round(size.height / factor),
        x: Math.round(pos.x / factor),
        y: Math.round(pos.y / factor),
      };
      schedulePersist();
    } catch {
      /* ignore */
    }
  };
  await w.onResized(record);
  await w.onMoved(record);
  await w.onCloseRequested(async (event) => {
    if (!isDirty()) return;
    event.preventDefault();
    const ok = await confirm("You have unsaved changes. Close anyway?", {
      title: "Unsaved changes",
      kind: "warning",
    });
    if (ok) await w.destroy();
  });
}

async function boot() {
  try {
    const loaded = await invoke<PersistedState | null>("load_state");
    if (loaded) Object.assign(persisted, loaded);
  } catch {
    /* no prior state */
  }

  applyFontSize(persisted.font_size ?? FONT_DEFAULT);

  initChrome();
  await installWindowPersistence();

  let openedFromArg = false;
  try {
    const matches = await getMatches();
    const fileArg = matches.args.file?.value;
    if (typeof fileArg === "string" && fileArg.length > 0) {
      await openPath(fileArg);
      openedFromArg = true;
    }
  } catch {
    /* cli plugin unavailable or no args */
  }

  if (!openedFromArg && import.meta.env.DEV) {
    try {
      const devFile = await invoke<string | null>("dev_test_file");
      if (devFile) await openPath(devFile);
    } catch {
      /* no dev file available */
    }
  }

  updateTitle();
  editor.view.focus();
}

boot().catch((e) => {
  console.error("boot failed:", e);
  showBootError(e);
});
