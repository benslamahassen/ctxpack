# Contributing

ctxpack is TypeScript, strict, formatted with Prettier, and tested with Vitest.

## Setup

Node 22 or newer, pnpm 10. `pnpm install` copies the tree-sitter WASM files into `packages/core/wasm`. Those files are gitignored. Do not commit them, and do not commit `apps/worker/wrangler.deploy.jsonc`.

```bash
pnpm install
pnpm build
pnpm test
pnpm lint
pnpm format:check
pnpm typecheck
```

`pnpm test:coverage` enforces coverage on `packages/core/src` except `node.ts`: 80% lines and statements, 75% functions, 70% branches.

`pnpm --filter @ctxpack/worker dry-run` bundles the Worker. `pnpm bench` downloads four public repositories and rewrites `benchmarks/RESULTS.md`. Commit that file only when you have actually run the script, and leave the method section intact.

## Layout

- `packages/core` — packer. The public entry must not import `node:fs`.
- `packages/cli` — `ctxpack` binary.
- `packages/mcp` — `ctxpack-mcp` and the `pack_context` tool.
- `apps/worker` — Cloudflare Worker and the playground.
- `benchmarks/run.ts` — the measurement script.

## Commits

[Conventional Commits](https://www.conventionalcommits.org/), two phrases at most. Example: `fix: keep packs inside the token budget`.

CI on pull requests and on `main` runs `pnpm install --frozen-lockfile`, `pnpm check:ids`, lint, format, typecheck, test, and the Worker dry run. `check:ids` fails if `wrangler.jsonc` contains a KV `"id"` or a 32-hex string. Create namespaces with `pnpm setup:cf` instead of pasting ids into the committed config.

## Design notes

Ranking weights belong in `RANK_PARAMS`. If you change them, update `docs/ARCHITECTURE.md` and re-run `pnpm bench` when the change affects pack output. Cache keys include `EXTRACT_VERSION`, `RANK_VERSION`, `PACK_VERSION`, and `TOKEN_COUNTER`. Bump the version you changed.

The Worker and the CLI must keep using `estimate-v1` (or a new named counter). Do not call tiktoken from the packer. A comparison belongs in the benchmark script.
