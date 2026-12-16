import ignore from "ignore";

type Ignore = ReturnType<typeof ignore>;

export interface IgnoreLayer {
  dir: string;
  ig: Ignore;
}

const FORCED = [".git", "node_modules", ".ctxpack", "__pycache__", "target", "vendor"];

const NOISE = [
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
  ".wrangler",
  "*.min.js",
  "*.map",
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "Cargo.lock",
  "go.sum",
];

const SECRETS = [
  ".env",
  ".env.*",
  "!.env.example",
  "*.pem",
  "*.key",
  "*.p12",
  "*.pfx",
  "id_rsa",
  "id_ed25519",
  "credentials.json",
];

export function forcedIgnore(): Ignore {
  return ignore().add(FORCED);
}

export function noiseIgnore(): Ignore {
  return ignore().add(NOISE);
}

export function secretIgnore(): Ignore {
  return ignore().add(SECRETS);
}

export function compileIgnore(text: string): Ignore | undefined {
  try {
    return ignore().add(text);
  } catch {
    return undefined;
  }
}

export function isIgnored(
  layers: readonly IgnoreLayer[],
  secrets: Ignore,
  posixPath: string,
  forced: Ignore = forcedIgnore(),
): boolean {
  if (posixPath.length === 0) return false;
  if (forced.ignores(posixPath) || secrets.ignores(posixPath)) return true;
  let ignored = false;
  for (const layer of layers) {
    if (layer.dir !== "" && posixPath !== layer.dir && !posixPath.startsWith(`${layer.dir}/`)) {
      continue;
    }
    const relative = layer.dir === "" ? posixPath : posixPath.slice(layer.dir.length + 1);
    if (relative.length === 0) continue;
    const result = layer.ig.test(relative);
    if (result.ignored) ignored = true;
    else if (result.unignored) ignored = false;
  }
  return ignored;
}

export function rulesFromGitignores(
  files: readonly { path: string; text: string }[],
): IgnoreLayer[] {
  const layers: IgnoreLayer[] = [{ dir: "", ig: noiseIgnore() }];
  const gitignores = files
    .filter((file) => file.path === ".gitignore" || file.path.endsWith("/.gitignore"))
    .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path));
  for (const file of gitignores) {
    const ig = compileIgnore(file.text);
    if (!ig) continue;
    const dir = file.path === ".gitignore" ? "" : file.path.slice(0, -"/.gitignore".length);
    layers.push({ dir, ig });
  }
  return layers;
}
