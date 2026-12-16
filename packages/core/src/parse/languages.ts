import type { LanguageId } from "../types.js";

const EXTENSIONS: Record<string, LanguageId> = {
  ".js": "javascript",
  ".jsx": "javascript",
  ".mjs": "javascript",
  ".cjs": "javascript",
  ".ts": "typescript",
  ".mts": "typescript",
  ".cts": "typescript",
  ".tsx": "tsx",
  ".py": "python",
  ".go": "go",
  ".rs": "rust",
};

export function languageFromPath(path: string): LanguageId | undefined {
  const dot = path.lastIndexOf(".");
  if (dot <= 0) return undefined;
  return EXTENSIONS[path.slice(dot).toLowerCase()];
}

export function isSideFile(path: string): boolean {
  const base = path.slice(path.lastIndexOf("/") + 1);
  return base === "go.mod" || base === "Cargo.toml" || base === ".gitignore";
}

export function fenceLanguage(language: LanguageId): string {
  if (language === "typescript") return "ts";
  if (language === "javascript") return "js";
  return language;
}
