# Benchmark results

These numbers were measured by `pnpm bench` (`benchmarks/run.ts`). They are wall-clock times on one machine, not a claim about other hardware.

## Method

- When: 2026-12-16T21:57:39.137Z
- Machine: Intel(R) Xeon(R) Processor, x64, 16 GiB RAM
- Runtime: Node v22.24.0
- ctxpack git HEAD at measurement time: c59c761f8a382d328f8621b29f211ea9eb65f1af. The sources measured are the working tree. If HEAD is older than this file, the run happened before the results were committed.
- Grammar init (WASM load, once): 30.1 ms. Init is not included in the pack times below.
- Download: GitHub tarball via `downloadGithubRepo` (codeload.github.com). Download time is excluded from pack time.
- Cold pack: `packSources` with no parse cache. Includes tree-sitter parse, import resolution, BM25, graph proximity, budget fitting, and Markdown render.
- Warm pack: the same call after one untimed pack filled an in-memory parse cache. Rank and render still run.
- Query and budget are listed per row. Embeddings were off.
- Token counter: `estimate-v1`. `cl100k` is `js-tiktoken` `cl100k_base` on the rendered Markdown. Relative error is `(estimate - cl100k) / cl100k`.
- `worker eligible` means the decoded file bytes and tar entry count are within the public API caps. The benchmark itself uses the CLI caps. The compressed-size cap is enforced on download by the playground and is not re-measured here.

## Results

| Repo                 | Commit     | Budget | Cold ms | Warm ms | Files parsed | Symbols | Packed files | Full | Signatures | estimate-v1 | cl100k |  Error |
| -------------------- | ---------- | -----: | ------: | ------: | -----------: | ------: | -----------: | ---: | ---------: | ----------: | -----: | -----: |
| sindresorhus/ky      | 1feef4d077 |   8000 |  2051.3 |   657.3 |           99 |    1017 |           18 |    1 |         91 |        7997 |   5692 | +40.5% |
| sindresorhus/ky      | 1feef4d077 |  32000 |  2021.2 |   720.7 |           99 |    1017 |           34 |    1 |        414 |       31786 |  22166 | +43.4% |
| go-chi/chi           | 7a71d40988 |   8000 |   826.1 |   374.5 |           91 |     507 |           27 |    1 |         68 |        7969 |   5457 | +46.0% |
| go-chi/chi           | 7a71d40988 |  32000 |   990.5 |   606.5 |           91 |     507 |           78 |    1 |        311 |       31986 |  21780 | +46.9% |
| dtolnay/anyhow       | d31ea48146 |   8000 |   474.7 |   222.6 |           37 |     403 |            8 |    2 |         86 |        7968 |   5480 | +45.4% |
| dtolnay/anyhow       | d31ea48146 |  32000 |   266.6 |    69.4 |           37 |     403 |           33 |   12 |        389 |       31894 |  21696 | +47.0% |
| pallets/itsdangerous | 672971d66a |   8000 |   156.9 |    75.5 |           15 |     144 |           11 |    1 |         95 |        7988 |   5503 | +45.2% |
| pallets/itsdangerous | 672971d66a |  32000 |    70.1 |    25.3 |           15 |     144 |           12 |    5 |        139 |       15847 |  10675 | +48.4% |

## Notes

- sindresorhus/ky @ 1feef4d0774c3704a5bf1e36f3c9f4e10367b72a: decoded file bytes 1397990, tar entries 116, 99 source files by extension, worker eligible: yes.
- go-chi/chi @ 7a71d40988a63728d8a700c0667325ed29fd3933: decoded file bytes 510829, tar entries 113, 91 source files by extension, worker eligible: yes.
- dtolnay/anyhow @ d31ea48146d747359f550c4df79914b9c75aeefe: decoded file bytes 224247, tar entries 54, 37 source files by extension, worker eligible: yes.
- pallets/itsdangerous @ 672971d66a2ef9f85151e53283113f33d642dabd: decoded file bytes 282547, tar entries 50, 15 source files by extension, worker eligible: yes.
