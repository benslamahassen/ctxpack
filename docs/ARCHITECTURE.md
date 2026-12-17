# Architecture

ctxpack turns a set of source files and a task into a document that fits a token budget. The core is pure TypeScript. Node-only file walking lives in `@ctxpack/core/node`. The Worker, CLI, and MCP server call the same `packSources`.

## Pipeline

```mermaid
flowchart TD
  Files[Source files] --> Ignore[gitignore + secret denylist]
  Ignore --> Parse[tree-sitter parse]
  Parse --> Resolve[import resolution]
  Resolve --> Graph[symbol graph]
  Graph --> Score[BM25 + proximity]
  Score --> Fit[fit to budget]
  Fit --> Render[Markdown, XML, or JSON]
```

`packDirectory` discovers files under a root, honoring the same ignore rules, and caches parse results and the finished pack under `.ctxpack/cache`. The public API never reads the local disk. It downloads a GitHub tarball, stores the file list in R2, and stores the pack in R2.

## Parsing

Grammars: JavaScript, TypeScript, TSX, Python, Go, Rust. `web-tree-sitter` 0.27 loads one runtime WASM and one grammar WASM per language. Queries are compiled once per process. Each parse creates a `Parser` and deletes it, so two requests do not share a parser.

Node passes file bytes to `Parser.init({ wasmBinary })` and `Language.load`. Workers reject `WebAssembly.instantiate` and `new WebAssembly.Module(bytes)`. The Worker imports each grammar with a `CompiledWasm` rule. When `initGrammars` receives a `WebAssembly.Module`, it uses `instantiateWasm` and `Language.loadSync`, both of which call `new WebAssembly.Instance` on that module.

A symbol is a top-level definition: function, class, method, interface, type, enum, struct, trait, impl, module, or const. Nested functions inside a method are not separate symbols. Imports are a tree walk, not a query, because the shapes differ by language. References are identifiers outside import nodes and outside the definition's own name span.

Import resolution is textual:

- JS/TS relative specifiers try the path, the extension-stripped path, and `index.*`.
- Python resolves relative dots and dotted module names onto `.py` or `__init__.py`.
- Go uses the `module` line in `go.mod` when that file is in the corpus. Otherwise a unique directory suffix can match.
- Rust resolves `crate::`, `self::`, `super::`, and the package name from `Cargo.toml`. `std`, `core`, and `alloc` are external.

If several symbols share a name, the graph does not guess. A reference links only when one candidate remains.

## Graph

Nodes are `file:<path>` and `sym:<path>#<kind>:<name>:<line>:<startIndex>`. Edges are `defines`, `imports`, and `references`, stored undirected so proximity can walk either way. Neighbors are sorted so traversal order does not depend on insertion.

## Ranking

Constants live in `RANK_PARAMS`.

BM25 is Lucene-style, k1 = 1.2, b = 0.75. A symbol's document repeats its name 4 times, its path, signature, and doc comment twice, and its body once. Field boosts are repetition, not a separate weighted field. A file-level BM25 score is mixed in at 0.35.

Scores are divided by the max in the corpus, so each factor is in `[0, 1]` for that pack. With embeddings off:

```
score = 0.75 * bm25 + 0.25 * graph + 0.02 * exported
```

With an embedder:

```
score = 0.60 * bm25 + 0.25 * graph + 0.15 * cosine + 0.02 * exported
```

Graph proximity seeds the 8 highest BM25 symbols and walks to depth 3. A step multiplies the seed weight by 0.65. The seed itself is not given a graph score. The reason string records which seed the walk came from.

`HashingEmbedder` (`hash-v1`) hashes tokens into 256 buckets with FNV-1a and L2-normalizes the vector. Cosine is clamped at 0. It is a lexical smoother, not a substitute for a model.

Ties break by file path, start line, name, then kind.

## Budget

`estimate-v1` walks the rendered text. A word costs `ceil(length / 4)`, a number costs `ceil(length / 3)`, any other non-space rune costs 1, and a newline group costs 1. The same function runs in the CLI and the Worker. Benchmarks compare it with `cl100k_base`. On the four repositories in `benchmarks/RESULTS.md` the estimate is about 40–48% higher than cl100k, so the budget is conservative relative to that tokenizer.

The fitter:

1. Keeps symbols with a positive score. The first 5, and any symbol within 0.55 of the top score, are full bodies, capped at 12. The rest are signatures.
2. Adds signature outlines for other symbols in those files, capped at 40 per file.
3. Renders. If the estimate exceeds the budget, it drops outlines, demotes full bodies to signatures, chops a body that is still too large, then keeps a smaller prefix of the ranked list.
4. Stops when `estimateTokens(rendered) <= budget`. `used` is that count, including the header. A budget that cannot hold the header throws `LIMIT`.

Timings are attached to the result object and omitted from the JSON document, so a clock does not change the bytes the budget is counted on.

Versions that participate in cache keys: `EXTRACT_VERSION`, `RANK_VERSION`, `PACK_VERSION`, and `TOKEN_COUNTER`.

## Ignore rules

Forced, and not reversible by a negation: `.git`, `node_modules`, `.ctxpack`, `__pycache__`, `target`, `vendor`.

Soft noise, reversible: `dist`, `build`, `coverage`, lockfiles, and the rest of the list in `ignore-rules.ts`.

Always excluded, even if a gitignore negation matches: `.env`, `.env.*` except `.env.example`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`.

`discoverFiles` also refuses a symlink that resolves outside the root.

## Formats

Markdown is the default. Fences grow past any backtick run inside a symbol so the body cannot close the fence. XML escapes text nodes and attributes. JSON is the pack result without timings. Every symbol carries `inclusion` (`full` or `signature`), `tokens`, `score`, `reason`, and the factor list (`bm25`, `graph`, `embedding`, `export`).

## Caches

Parse cache key: extract version, language, path, and file text, SHA-256. The in-memory cache is an LRU of clones. The directory cache writes the same payload under `.ctxpack/cache`.

The Worker stores `repo:<owner>/<repo>/<ref>` in KV, pointing at `sources/<sha256>.json` in R2. Packs are `packs/<sha256>.json`. The pack hash is version 2. It covers the packer versions, the token counter, the archive hash, the normalized subpath, the query, the budget, and the format. A corrupt JSON body is treated as a miss. Grammar initialization runs only after that lookup misses. A cache hit does not construct a parser.

KV and R2 expire differently. The KV pointer uses `expirationTtl`: 600 seconds for a branch, 7 days for a 40-character commit SHA. R2 `put` sets no expiration. Source and pack objects stay until something deletes them. This repository does not configure an R2 lifecycle rule. Add one on the bucket if those objects should expire on their own.

## Worker

`apps/worker` imports the grammar WASM as compiled modules and does not instantiate them for the precomputed sample or a pack-cache hit. `CTXPACK_LIVE_PACK` defaults to `false`, so any other repository gets 403 and the playground says to run locally via CLI. Set it to `true` only together with a Paid `limits.cpu_ms`. The committed config does not set `cpu_ms`. Measured Node CPU time for sindresorhus/ky is in [benchmarks/CPU.md](../benchmarks/CPU.md): grammar init 30.5ms, cold pack 2395.9ms, warm pack 811.7ms. All three exceed the Free plan's 10ms. All three fit in 30000ms. `handle` is the HTTP surface:

- `GET /` playground
- `GET /api/health`
- `POST /api/pack` with `{ repo, query, budget?, format?, ref? }`

Rate limits use KV counters. The increment is get-then-put, so two parallel requests can both pass. That is documented in SECURITY.md. The per-IP counter is checked first. A rejected client does not consume the global counter.

Each response includes `timing.handlerMs` (this request, including cache and I/O) and `timing.parseMs` (parser wall clock). A sample and a cache hit report `parseMs: 0`. Logs use the same two fields. They do not include the query or file text.
