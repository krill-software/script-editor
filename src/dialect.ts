export type Dialect = "sh" | "bash" | "zsh";

/** Shebang on line 1 wins; otherwise the file extension; otherwise sh. */
export function detectDialect(firstLine: string, path: string | null): Dialect {
  const shebang = /^#!.*?\b(bash|zsh|dash|sh)\b/.exec(firstLine);
  if (shebang) return shebang[1] === "dash" ? "sh" : (shebang[1] as Dialect);
  if (path?.endsWith(".bash")) return "bash";
  if (path?.endsWith(".zsh")) return "zsh";
  return "sh";
}
