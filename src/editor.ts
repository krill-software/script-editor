import { invoke } from "@tauri-apps/api/core";

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { HighlightStyle, StreamLanguage, syntaxHighlighting } from "@codemirror/language";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { type Diagnostic, forceLinting, linter } from "@codemirror/lint";
import { EditorState, type Text } from "@codemirror/state";
import { EditorView, drawSelection, highlightActiveLineGutter, keymap, lineNumbers } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

import type { Dialect } from "./dialect";

// Classes only — the colors live in styles.css so they follow the palette
// (and its dark mode) instead of being baked into JS.
const highlight = HighlightStyle.define([
  { tag: t.keyword, class: "sh-keyword" },
  { tag: t.string, class: "sh-string" },
  { tag: t.definition(t.variableName), class: "sh-variable" },
  { tag: [t.comment, t.meta], class: "sh-comment" },
  { tag: t.attributeName, class: "sh-flag" },
]);

interface Finding {
  line: number;
  endLine: number;
  column: number;
  endColumn: number;
  level: "error" | "warning" | "info" | "style";
  code: number | null;
  message: string;
}

/** What the last lint pass found: a count, or why there is none. */
export type LintStatus = number | "not-installed" | "failed";

function toDiagnostic(doc: Text, f: Finding): Diagnostic {
  const startLine = doc.line(Math.max(1, Math.min(doc.lines, f.line)));
  const endLine = doc.line(Math.max(1, Math.min(doc.lines, f.endLine)));
  const from = Math.min(startLine.to, startLine.from + f.column - 1);
  let to = Math.min(endLine.to, endLine.from + f.endColumn - 1);
  // No usable range (zsh only reports a line): mark the rest of the line.
  if (to <= from) to = startLine.to;
  return {
    from,
    to,
    severity: f.level === "error" ? "error" : f.level === "warning" ? "warning" : "info",
    message: f.code ? `SC${f.code}: ${f.message}` : f.message,
  };
}

export interface EditorHandle {
  view: EditorView;
  getDoc(): string;
  setDoc(contents: string): void;
  /** Re-run the linter now (the dialect changed without an edit). */
  relint(): void;
}

export interface EditorCallbacks {
  onChange(doc: string): void;
  onCursor(line: number, col: number): void;
  onLint(status: LintStatus): void;
  getDialect(): Dialect;
}

export function createEditor(parent: HTMLElement, cb: EditorCallbacks): EditorHandle {
  const lint = linter(
    async (view) => {
      const doc = view.state.doc;
      try {
        const findings = await invoke<Finding[]>("lint", {
          body: doc.toString(),
          dialect: cb.getDialect(),
        });
        cb.onLint(findings.length);
        return findings.map((f) => toDiagnostic(doc, f));
      } catch (e) {
        cb.onLint(e === "NOT_INSTALLED" ? "not-installed" : "failed");
        return [];
      }
    },
    { delay: 400 },
  );

  const state = EditorState.create({
    extensions: [
      history(),
      drawSelection(),
      lineNumbers(),
      highlightActiveLineGutter(),
      EditorState.tabSize.of(2),
      StreamLanguage.define(shell),
      syntaxHighlighting(highlight),
      lint,
      keymap.of([
        // Ctrl+Enter belongs to "Run in terminal".
        ...defaultKeymap.filter((k) => k.key !== "Mod-Enter"),
        ...historyKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged) cb.onChange(u.state.doc.toString());
        if (u.docChanged || u.selectionSet) {
          const head = u.state.selection.main.head;
          const line = u.state.doc.lineAt(head);
          cb.onCursor(line.number, head - line.from + 1);
        }
      }),
    ],
  });

  const view = new EditorView({ state, parent });

  return {
    view,
    getDoc: () => view.state.doc.toString(),
    setDoc: (contents: string) => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: contents },
      });
    },
    relint: () => forceLinting(view),
  };
}
