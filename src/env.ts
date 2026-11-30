// Environment variables for Run, kept in a dotenv sidecar next to the
// script (`deploy.sh` → `deploy.env`). The file is plain `KEY=value` lines
// that a shell can source, so it stays useful without this app.

export interface EnvVar {
  key: string;
  value: string;
}

const KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
/** Values made only of these need no quoting in a sourced file. */
const BARE_VALUE_RE = /^[A-Za-z0-9_@%+=:,./-]*$/;

export function sidecarPath(scriptPath: string): string {
  const slash = scriptPath.lastIndexOf("/");
  const dot = scriptPath.lastIndexOf(".");
  // dot > slash + 1 keeps dotfiles whole: `.zshrc` → `.zshrc.env`.
  return (dot > slash + 1 ? scriptPath.slice(0, dot) : scriptPath) + ".env";
}

function unquote(raw: string): string {
  if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'")) {
    return raw.slice(1, -1).replaceAll("'\\''", "'");
  }
  if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) return raw.slice(1, -1);
  return raw;
}

export function parseEnv(text: string): EnvVar[] {
  const vars: EnvVar[] = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim().replace(/^export\s+/, "");
    const eq = line.indexOf("=");
    if (line.startsWith("#") || eq < 1) continue;
    vars.push({ key: line.slice(0, eq).trim(), value: unquote(line.slice(eq + 1).trim()) });
  }
  return vars;
}

export function serializeEnv(vars: EnvVar[]): string {
  return vars
    .map(({ key, value }) => {
      const quoted = BARE_VALUE_RE.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;
      return `${key}=${quoted}\n`;
    })
    .join("");
}

export interface EnvPanel {
  element: HTMLElement;
  /** Rows with a valid variable name; half-typed rows are left out. */
  get(): EnvVar[];
  set(vars: EnvVar[]): void;
  /** Tell the user where the variables are stored. */
  setNote(text: string): void;
}

export function buildEnvPanel(onChange: () => void): EnvPanel {
  const element = document.createElement("section");
  element.className = "env-panel";

  const header = document.createElement("h2");
  header.className = "env-header";
  header.textContent = "Environment";

  const rows = document.createElement("div");
  rows.className = "env-rows";

  const add = document.createElement("button");
  add.className = "env-add";
  add.type = "button";
  add.textContent = "+ Add variable";

  const note = document.createElement("p");
  note.className = "env-note";

  element.append(header, rows, add, note);

  function input(className: string, placeholder: string, value: string): HTMLInputElement {
    const el = document.createElement("input");
    el.className = `fm-filter-input ${className}`;
    el.type = "text";
    el.placeholder = placeholder;
    el.value = value;
    el.spellcheck = false;
    el.autocomplete = "off";
    el.addEventListener("change", onChange);
    return el;
  }

  function addRow(v: EnvVar): HTMLInputElement {
    const row = document.createElement("div");
    row.className = "env-row";

    const key = input("env-key", "NAME", v.key);
    key.addEventListener("input", () => {
      key.setAttribute("aria-invalid", String(key.value !== "" && !KEY_RE.test(key.value)));
    });
    const value = input("env-value", "value", v.value);

    const remove = document.createElement("button");
    remove.className = "env-remove";
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove variable");
    remove.textContent = "×";
    remove.addEventListener("click", () => {
      row.remove();
      onChange();
    });

    row.append(key, value, remove);
    rows.appendChild(row);
    return key;
  }

  add.addEventListener("click", () => addRow({ key: "", value: "" }).focus());

  return {
    element,
    get: () =>
      [...rows.children]
        .map((row) => ({
          key: row.querySelector<HTMLInputElement>(".env-key")!.value,
          value: row.querySelector<HTMLInputElement>(".env-value")!.value,
        }))
        .filter((v) => KEY_RE.test(v.key)),
    set: (vars) => {
      rows.replaceChildren();
      vars.forEach(addRow);
    },
    setNote: (text) => {
      note.textContent = text;
    },
  };
}
