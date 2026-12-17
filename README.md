# ctxpack

ctxpack packs a codebase into a token budget for a coding agent. It parses the code, ranks the symbols that matter for a task, and spends the budget on those symbols.

Full source for the symbols that rank highest. Signatures for the rest. Markdown, XML, or JSON. The same packer runs as a CLI, a library, an MCP tool, and a Cloudflare Worker.

Playground: [ctxpack.codebyben.dev](https://ctxpack.codebyben.dev)

## Why

Pasting a repository into an agent prompt wastes the window on files the task does not touch, and it is not repeatable. ctxpack makes the selection explicit: a query, a budget, a symbol graph, and a reason on every included symbol. The output is deterministic for the same sources, query, budget, and packer version.

The graph is lexical. It is definitions, imports, and references from tree-sitter, not a typechecker. Ambiguous names are left unlinked. That is weaker than a compiler, and it is fast enough to run on a Worker.

## Architecture

```mermaid
flowchart LR
  subgraph surfaces
    CLI[CLI]
    MCP[MCP pack_context]
    UI[Playground]
  end
  CLI --> Core[ctxpack core]
  MCP --> Core
  UI --> Worker[Worker]
  Worker --> Core
  Worker --> GitHub[github.com tarball]
  Worker --> KV[KV meta]
  Worker --> R2[R2 blobs]
  Core --> Parse[tree-sitter]
  Core --> Rank[BM25 + graph]
  Rank --> Fit[budget fit]
  Fit --> Out[Markdown / XML / JSON]
```

Details, ranking weights, and cache keys are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Quickstart

Requires Node 22 and pnpm 10.

```bash
pnpm install
pnpm build
pnpm exec ctxpack . --query "add retry to http client" --budget 32k
```

The CLI writes the pack to stdout and a one-line summary to stderr. `--format xml` or `--format json` changes the document. `--out pack.md` writes a file. `--embed hash` adds the local hashing embedder. `--no-cache` parses every file again.

```bash
pnpm exec ctxpack ./src --query "where is the budget enforced" --budget 8k --format json
```

The npm package name is `ctxpack`. This repository is not published to npm. `npx ctxpack` works after a publish; until then use `pnpm exec ctxpack` from a checkout.

### Library

```typescript
import { initGrammars, packSources } from "@ctxpack/core";
import { loadGrammarBytes } from "@ctxpack/core/node";

await initGrammars(await loadGrammarBytes());
const output = await packSources([{ path: "src/client.ts", text }], {
  query: "add retry to the http client",
  budget: 8000,
});
```

`@ctxpack/core` does not import `node:fs`. The Worker uses that entry. Directory walking and the on-disk cache are `@ctxpack/core/node`.

### MCP

`ctxpack-mcp` speaks MCP over stdio and exposes one tool, `pack_context`.

```bash
pnpm exec ctxpack-mcp
```

Arguments: `path`, `query`, optional `budget` (`32000` or `32k`), optional `format` (`markdown`, `xml`, `json`), optional `embed` (`none` or `hash`).

### Playground

The Worker accepts a public GitHub URL, downloads the tarball from `codeload.github.com`, and returns the pack with token counts and the reason each symbol was kept.

```bash
curl -s https://ctxpack.codebyben.dev/api/health
curl -s https://ctxpack.codebyben.dev/api/pack \
  -H 'content-type: application/json' \
  -d '{"repo":"https://github.com/sindresorhus/ky","query":"add retry to the http client","budget":"8k"}'
```

Caps for the public API: 8 MiB compressed, 16 MiB uncompressed, 800 tar entries, 200 KiB per file, 6 MiB of text, budget at most 64k. Per client, 8 packs per 10 minutes. Across all clients, 40 packs per 10 minutes. A branch ref is cached for 10 minutes. A 40-character commit SHA is cached for 7 days.

## Design decisions

- **One parser, two WASM loaders.** `web-tree-sitter` parses JavaScript, TypeScript, TSX, Python, Go, and Rust. Node reads the `.wasm` files and compiles them with `WebAssembly.instantiate`. Workers disallow that. The Worker imports each file as a `WebAssembly.Module` (`CompiledWasm`) and instantiates those modules with `Parser.init({ instantiateWasm })` and `Language.loadSync`.
- **The budget counts the rendered document.** `estimate-v1` is a deterministic counter, not tiktoken. On the packs in [benchmarks/RESULTS.md](benchmarks/RESULTS.md) it sits about 40–48% above `cl100k_base`, so a budget is a ceiling in `estimate-v1` units. Asking for 8k does not mean 8k OpenAI tokens.
- **Rank, then fit.** BM25 (k1 1.2, b 0.75) on names, paths, signatures, docs, and bodies, mixed with a file-level score. Graph proximity is a seeded walk with decay 0.65. The top symbols get full bodies (at most 12). Everything else in those files starts as a signature or an outline. The fitter drops outlines, then symbols, until the rendered document fits.
- **Embeddings are off unless you ask.** `HashingEmbedder` is a 256-d FNV bag-of-tokens. It is local and deterministic. It is not a semantic model. A real model can implement the same `Embedder` interface later.
- **Ignore rules match git, with a denylist on top.** Nested `.gitignore` files apply. `dist` can be re-included with a negation. `.env`, private keys, and `node_modules` cannot.
- **The public fetcher has one origin.** URLs must be `https://github.com/owner/repo`. Downloads follow redirects only to `github.com`, `www.github.com`, and `codeload.github.com`, and they reject credentials. See [SECURITY.md](SECURITY.md).

## Benchmarks

Measured by `pnpm bench` on 2026-12-16. Node v22.24.0, Intel Xeon, x64, 16 GiB RAM. Grammar init was 30.1 ms and is not included. Download time is not included. Cold is a full parse. Warm is a second pack with the parse cache filled. Embeddings were off. Method, commits, and the `cl100k_base` comparison are in [benchmarks/RESULTS.md](benchmarks/RESULTS.md).

| Repo                                | Budget |      Cold |     Warm | estimate-v1 | cl100k |
| ----------------------------------- | -----: | --------: | -------: | ----------: | -----: |
| sindresorhus/ky @ `1feef4d077`      |   8000 | 2051.3 ms | 657.3 ms |        7997 |   5692 |
| sindresorhus/ky @ `1feef4d077`      |  32000 | 2021.2 ms | 720.7 ms |       31786 |  22166 |
| go-chi/chi @ `7a71d40988`           |   8000 |  826.1 ms | 374.5 ms |        7969 |   5457 |
| go-chi/chi @ `7a71d40988`           |  32000 |  990.5 ms | 606.5 ms |       31986 |  21780 |
| dtolnay/anyhow @ `d31ea48146`       |   8000 |  474.7 ms | 222.6 ms |        7968 |   5480 |
| dtolnay/anyhow @ `d31ea48146`       |  32000 |  266.6 ms |  69.4 ms |       31894 |  21696 |
| pallets/itsdangerous @ `672971d66a` |   8000 |  156.9 ms |  75.5 ms |        7988 |   5503 |
| pallets/itsdangerous @ `672971d66a` |  32000 |   70.1 ms |  25.3 ms |       15847 |  10675 |

`itsdangerous` at 32k is under budget because the repository fit. The other rows sit on the budget. All four repositories were inside the public size caps at measurement time.

## Deploy

The Worker name is `ctxpack`. The route is `ctxpack.codebyben.dev` with `custom_domain: true`. `wrangler.jsonc` does not contain a KV id. `pnpm setup:cf` creates the `ctxpack-meta` namespace and the `ctxpack-blobs` bucket, then writes `apps/worker/wrangler.deploy.jsonc`. That file is gitignored.

GitHub Actions deploys on push to `main` with `cloudflare/wrangler-action`. The job skips when `CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_ACCOUNT_ID` is missing.

1. Create a Cloudflare API token that can edit Workers, KV, and R2, and add both secrets to the repository.
2. Put the `codebyben.dev` zone on that account so the custom domain route can attach. Until it does, deploy fails on the route even when the Worker script is valid.
3. `wrangler.jsonc` does not set `limits.cpu_ms`, so the Worker uses the Free plan's default CPU time. On a Paid plan, add `"limits": { "cpu_ms": 30000 }` to `wrangler.deploy.jsonc` if a cold pack is cancelled for CPU. Cached packs stay cheaper.
4. Push to `main`, or run `pnpm setup:cf` and `pnpm --filter @ctxpack/worker exec wrangler deploy --config wrangler.deploy.jsonc` from `apps/worker`.

`pnpm --filter @ctxpack/worker dry-run` bundles the Worker without an account. The last local dry run uploaded about 5.4 MiB, 705 KiB gzipped.

## Roadmap

- Publish `ctxpack` to npm so `npx ctxpack` works outside a checkout.
- More grammars. Java, Ruby, and C# are the next ones worth the WASM size.
- An embedding provider behind the existing `Embedder` interface, still optional.
- A watch mode that reuses the parse cache as files change.
- Ranking that survives a rename better than a fresh BM25 pass.

## Development

```bash
pnpm test
pnpm test:coverage
pnpm lint
pnpm format:check
pnpm typecheck
pnpm bench
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers commits and the checks CI runs. [SECURITY.md](SECURITY.md) covers the limits and how to report a vulnerability.

MIT. Copyright 2026 Hassen.
