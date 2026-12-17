# Retrieval comparison

Fixture only. No repository was downloaded.

## Method

- Corpus: `fixtures/shop` (3 files).
- Query: `add retry to the http client`.
- Budget: 400 `estimate-v1` tokens for both systems. The budget counts the text each system emits.
- ctxpack: `packSources`, embeddings off.
- Naive baseline: files in path order. Whole files are appended until the next one would pass the budget, then the last file is clipped by line so the emitted text still fits. No ranking and no parser.
- A target counts as found when its name appears in the emitted text.

## Results

| System           | Tokens used | withRetry | HttpClient |
| ---------------- | ----------: | --------- | ---------- |
| ctxpack          |         366 | yes       | yes        |
| naive path order |         399 | no        | no         |

ctxpack files: src/http/retry.ts, src/http/client.ts.
Naive files: src/billing.ts.
