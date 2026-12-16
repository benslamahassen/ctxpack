import type { ImportRecord, LanguageId, ParsedFile } from "../types.js";

const JS_EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];

export interface ModuleMeta {
  goModule?: string;
  rustPackage?: string;
}

export function readGoModule(text: string): string | undefined {
  const match = /^module\s+(\S+)/m.exec(text);
  return match?.[1];
}

export function readRustPackage(text: string): string | undefined {
  const section = text.split("[package]")[1]?.split(/\n\[/)[0] ?? "";
  const match = /^name\s*=\s*"([^"]+)"/m.exec(section);
  return match?.[1];
}

export function resolveImports(files: readonly ParsedFile[], meta: ModuleMeta): void {
  const paths = new Set(files.map((file) => file.path));
  for (const file of files) {
    for (const imported of file.imports) {
      imported.resolved = resolveSpecifier(file.path, file.language, imported, paths, meta);
    }
  }
}

function resolveSpecifier(
  from: string,
  language: LanguageId,
  imported: ImportRecord,
  paths: Set<string>,
  meta: ModuleMeta,
): string[] {
  const spec = imported.specifier.trim();
  if (!spec) return [];
  if (language === "javascript" || language === "typescript" || language === "tsx") {
    return resolveJavaScript(from, spec, paths);
  }
  if (language === "python") return resolvePython(from, spec, paths);
  if (language === "go") return resolveGo(spec, paths, meta.goModule);
  return resolveRust(from, spec, paths, meta.rustPackage);
}

function resolveJavaScript(from: string, spec: string, paths: Set<string>): string[] {
  if (!spec.startsWith(".")) return [];
  const base = normalize(join(dirname(from), spec));
  const stripped = base.replace(/\.(?:tsx?|jsx?|mjs|cjs|mts|cts)$/, "");
  const candidates =
    stripped === base
      ? javascriptCandidates(base)
      : [...javascriptCandidates(base), ...javascriptCandidates(stripped)];
  return firstExisting(paths, candidates);
}

function javascriptCandidates(base: string): string[] {
  const candidates = [base];
  for (const ext of JS_EXTENSIONS) {
    candidates.push(`${base}${ext}`);
    candidates.push(join(base, `index${ext}`));
  }
  return candidates;
}

function resolvePython(from: string, spec: string, paths: Set<string>): string[] {
  if (spec.startsWith(".")) {
    let rest = spec;
    let dir = dirname(from);
    while (rest.startsWith(".")) {
      if (rest.startsWith("..")) {
        dir = dirname(dir);
        rest = rest.slice(2);
      } else {
        rest = rest.slice(1);
      }
    }
    const base = join(dir, ...rest.split(".").filter(Boolean));
    return firstExisting(paths, [`${base}.py`, join(base, "__init__.py")]);
  }
  if (spec.includes(".") && !spec.startsWith(".")) {
    const base = spec.replaceAll(".", "/");
    const hit = firstExisting(paths, [`${base}.py`, join(base, "__init__.py")]);
    if (hit.length > 0) return hit;
  }
  return firstExisting(paths, [`${spec}.py`, join(spec, "__init__.py")]);
}

function resolveGo(spec: string, paths: Set<string>, goModule: string | undefined): string[] {
  const clean = spec.replaceAll('"', "");
  let dir: string | undefined;
  if (goModule && (clean === goModule || clean.startsWith(`${goModule}/`))) {
    dir = clean === goModule ? "." : clean.slice(goModule.length + 1);
  } else {
    const dirs = new Set(
      [...paths].filter((path) => path.endsWith(".go")).map((path) => dirname(path)),
    );
    const matches = [...dirs].filter(
      (candidate) => candidate !== "." && (clean === candidate || clean.endsWith(`/${candidate}`)),
    );
    if (matches.length === 1) dir = matches[0];
  }
  if (dir === undefined) return [];
  return [...paths]
    .filter((path) => path.endsWith(".go") && dirname(path) === dir)
    .sort((a, b) => a.localeCompare(b))
    .slice(0, 30);
}

function resolveRust(
  from: string,
  spec: string,
  paths: Set<string>,
  rustPackage: string | undefined,
): string[] {
  const brace = spec.indexOf("{");
  const head = (brace >= 0 ? spec.slice(0, brace) : spec).replace(/::$/, "").trim();
  const segments = head
    .split("::")
    .map((part) => part.trim())
    .filter(Boolean);
  if (segments.length === 0) return [];
  let dir = "src";
  if (segments[0] === "crate") segments.shift();
  else if (segments[0] === "self") {
    segments.shift();
    dir = dirname(from);
  } else if (segments[0] === "super") {
    dir = dirname(dirname(from));
    while (segments[0] === "super") {
      segments.shift();
      dir = dirname(dir);
    }
  } else if (rustPackage && segments[0] === rustPackage) segments.shift();
  else if (segments[0] === "std" || segments[0] === "core" || segments[0] === "alloc") return [];
  if (segments.length === 0) return firstExisting(paths, ["src/lib.rs", "src/main.rs"]);
  const tries: string[] = [];
  for (let count = segments.length; count >= 1; count--) {
    const base = join(dir, ...segments.slice(0, count));
    tries.push(`${base}.rs`, join(base, "mod.rs"));
  }
  return firstExisting(paths, tries);
}

function firstExisting(paths: Set<string>, candidates: readonly string[]): string[] {
  for (const candidate of candidates) {
    const normalized = normalize(candidate);
    if (paths.has(normalized)) return [normalized];
  }
  return [];
}

function dirname(path: string): string {
  const index = path.lastIndexOf("/");
  if (index <= 0) return ".";
  return path.slice(0, index);
}

function join(...parts: string[]): string {
  const pieces: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    pieces.push(part);
  }
  return pieces.join("/");
}

function normalize(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") parts.pop();
    else parts.push(part);
  }
  return parts.join("/");
}
