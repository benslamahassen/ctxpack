# CPU time

These numbers are Node process CPU time (`process.cpuUsage()`, user + system). They are not Cloudflare's isolate CPU timer. A Workers Free request is cancelled at 10ms of CPU (error 1102). A Paid plan can raise that with `limits.cpu_ms` (the deploy notes use 30000).

## Method

- When: 2026-12-17T08:16:01.748Z
- Machine: Intel(R) Xeon(R) Processor, x64
- Runtime: Node v22.24.0
- Repository: sindresorhus/ky @ 1feef4d0774c3704a5bf1e36f3c9f4e10367b72a
- Query: `add retry to the http client`. Budget: 8000 `estimate-v1`. Embeddings off. Download time is excluded.
- Init: `initGrammars` of the six tree-sitter modules, measured once.
- Cold pack: `packSources` with an empty parse cache, after init. Includes parse, rank, fit, and Markdown render.
- Warm pack: the same call after one untimed pack filled an in-memory parse cache. Rank and render still run. The parser does not reparse cached files.

## Results

| Step         | CPU ms | Free 10ms | Paid 30000ms |
| ------------ | -----: | --------- | ------------ |
| Grammar init |   30.5 | exceeds   | fits         |
| Cold pack    | 2395.9 | exceeds   | fits         |
| Warm pack    |  811.7 | exceeds   | fits         |

Cold pack parsed 99 files and 1017 symbols. `parseMs` on that result (wall clock, not CPU) was 1479. Warm `parseMs` was 147.5.

The hosted demo does not run these steps. It returns a precomputed sample and does not initialize the parser.
