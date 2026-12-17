# Security

ctxpack reads source code and prints it. Treat a pack as untrusted input if you send it to a model or render it in a browser. The playground inserts pack text with `textContent`. It does not interpret the repository as HTML.

## Reporting

Report a vulnerability through [GitHub security advisories](https://github.com/benslamahassen/ctxpack/security/advisories/new) on this repository. Please include a request that shows the problem and the version you ran. There is no private email address for reports.

## What the public API will fetch

`POST /api/pack` accepts only `https://github.com/owner/repo`, with an optional `/tree/<ref>` or `/commit/<sha>` and an optional `ref` field. The owner, name, and ref are checked against a character allowlist. `..`, credentials, and non-GitHub hosts are rejected.

The download starts at `https://codeload.github.com/<owner>/<repo>/tar.gz/<ref>`. Redirects are manual, at most three, and only to `https://github.com`, `https://www.github.com`, or `https://codeload.github.com`. A redirect that includes a username or password is refused. The client does not call other hosts.

Private repositories are not fetched. GitHub responds 404, and the API returns that as "not found".

## Limits

| Limit                |       Public API |       CLI default |
| -------------------- | ---------------: | ----------------: |
| Compressed archive   |            8 MiB |               n/a |
| Uncompressed archive |           16 MiB |               n/a |
| Files                |  800 tar entries | 8000 source files |
| One file             |          200 KiB |           512 KiB |
| Total text           |            6 MiB |            64 MiB |
| Request body         |           16 KiB |               n/a |
| Budget               |           64,000 |           200,000 |
| Query                | 2,000 characters |  2,000 characters |
| Download time        |       20 seconds |               n/a |

Tar entries are ustar, with GNU long names and pax paths. Checksums are verified. Absolute paths, `..`, symlinks, and hard links are skipped. Gzip output is capped. A path that fails the relative-path check never reaches the parser.

## Secrets

These names are excluded even when a gitignore negation would bring them back: `.env`, `.env.*` (except `.env.example`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`. `node_modules`, `.git`, and the cache directory are forced ignores.

This is a name denylist, not a secret scanner. A token in a `.ts` file is packed if the ranker selects that file.

`discoverFiles` resolves the root and each directory and skips a symlink whose real path is outside the root.

## Rate limit

The Worker allows 8 packs per 10 minutes for each `CF-Connecting-IP`, and 40 packs per 10 minutes across every client. A missing or malformed IP shares the bucket `local`.

Counters live in KV. The update reads the count and writes `count + 1`. Two overlapping requests can both observe the same count and both be allowed. The limit is a backstop, not a hard atomic quota.

A client who is already over the per-IP limit does not increment the global counter.

## Cache

Source snapshots and packs are keyed by SHA-256. A KV value is accepted only when `archiveHash` is 64 hex characters. A stored file list is rejected when a path or body has the wrong type, a file exceeds the per-file cap, or the list exceeds the file cap. Invalid JSON is a cache miss.

The KV pointer expires: 600 seconds for a branch, 7 days for a 40-character commit SHA. R2 objects are written with no expiration, and this repository does not attach a lifecycle rule. They remain until deleted. The pack key includes the query and the subpath. Logs record the repository, token counts, `handlerMs`, and `parseMs`. They do not record the query or the file text.

`CTXPACK_LIVE_PACK` is `false` in the committed config. The hosted demo returns one precomputed sample and refuses every other repository, so a Free-plan request does not parse. Turn the flag on only on a Paid plan that sets `limits.cpu_ms`.

## Headers

API responses set `x-content-type-options: nosniff`, `referrer-policy: no-referrer`, and a content security policy of `default-src 'none'` with inline style and script, and `connect-src 'self'` so the playground can call `/api/pack`. CORS on `/api/*` is `*`. The playground is a public demo. Do not send it a token.

## Dependencies

Tree-sitter grammars are the published WASM builds. The Worker does not run repository code. It only parses it.
