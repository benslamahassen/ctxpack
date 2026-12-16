import { describe, expect, it } from "vitest";
import { packSources } from "@ctxpack/core";
import { parseSource } from "../src/parse/extract.js";
import { resolveImports } from "../src/parse/resolve.js";
import type { ParsedFile } from "../src/types.js";
import { ensureGrammars } from "./grammars.js";

describe("tree-sitter extraction", () => {
  it("extracts JavaScript, TypeScript, Python, Go, and Rust definitions", async () => {
    await ensureGrammars();
    const js = parseSource(
      "src/retry.js",
      "javascript",
      `import { HttpClient } from "./client.js";
export async function withRetry(client) {
  return client.get("/x");
}
export class HttpClient {
  get(path) { return path; }
}
const run = () => withRetry(null);
`,
    );
    expect(js.hasError).toBe(false);
    expect(names(js)).toEqual(["withRetry", "HttpClient", "get", "run"]);
    expect(js.symbols.find((symbol) => symbol.name === "withRetry")?.exported).toBe(true);
    expect(js.symbols.find((symbol) => symbol.name === "run")?.exported).toBe(false);
    expect(js.imports[0]?.specifier).toBe("./client.js");
    expect(js.imports[0]?.names).toEqual([{ local: "HttpClient", imported: "HttpClient" }]);

    const ts = parseSource(
      "src/client.ts",
      "typescript",
      `export interface RequestOptions { timeoutMs: number }
export class HttpClient {
  async get(path: string): Promise<string> { return path; }
}
export type Id = string;
export enum Mode { On, Off }
export const LIMIT = 3;
`,
    );
    expect(ts.hasError).toBe(false);
    expect(names(ts)).toEqual(["RequestOptions", "HttpClient", "get", "Id", "Mode", "LIMIT"]);

    const tsx = parseSource(
      "src/button.tsx",
      "tsx",
      `export function Button(label: string) { return label; }
`,
    );
    expect(names(tsx)).toContain("Button");

    const py = parseSource(
      "py/billing.py",
      "python",
      `from .invoice import charge

def charge_user(user_id: str) -> int:
    return charge(user_id)

class Invoice:
    def total(self) -> int:
        return 1
`,
    );
    expect(py.hasError).toBe(false);
    expect(names(py)).toEqual(["charge_user", "Invoice", "total"]);
    expect(py.symbols.find((symbol) => symbol.name === "total")?.kind).toBe("method");
    expect(py.imports[0]?.specifier).toBe(".invoice");
    expect(py.imports[0]?.names[0]?.imported).toBe("charge");

    const go = parseSource(
      "go/retry.go",
      "go",
      `package retry

import "example.com/shop/go"

func WithRetry(path string) error { return nil }

type Client struct { Base string }

func (c *Client) Get(path string) error { return nil }
`,
    );
    expect(go.hasError).toBe(false);
    expect(names(go)).toEqual(["WithRetry", "Client", "Get"]);
    expect(go.symbols.find((symbol) => symbol.name === "Client")?.kind).toBe("struct");
    expect(go.symbols.find((symbol) => symbol.name === "Get")?.exported).toBe(true);
    expect(go.imports[0]?.specifier).toBe("example.com/shop/go");

    const rust = parseSource(
      "rs/src/lib.rs",
      "rust",
      `use crate::http::Client;

pub struct Client { base: String }

pub fn with_retry(client: &Client) -> Result<(), ()> { Ok(()) }

impl Client {
    pub fn get(&self, path: &str) -> Result<(), ()> { Ok(()) }
}
`,
    );
    expect(rust.hasError).toBe(false);
    expect(names(rust)).toEqual(["Client", "with_retry", "Client", "get"]);
    expect(rust.imports[0]?.names).toEqual([{ local: "Client", imported: "Client" }]);
  });

  it("resolves a relative TypeScript import and a same-file reference", async () => {
    await ensureGrammars();
    const client = parseSource(
      "src/client.ts",
      "typescript",
      `export class HttpClient {
  get(path: string) { return path; }
}
`,
    );
    const retry = parseSource(
      "src/retry.ts",
      "typescript",
      `import { HttpClient } from "./client.js";
export function withRetry(client: HttpClient) {
  return client.get("ok");
}
`,
    );
    const files = [client, retry];
    resolveImports(files, {});
    expect(retry.imports[0]?.resolved).toEqual(["src/client.ts"]);
    const output = await packSources(
      [
        {
          path: "src/client.ts",
          text: "export class HttpClient {\n  get(path: string) { return path; }\n}\n",
        },
        {
          path: "src/retry.ts",
          text: 'import { HttpClient } from "./client.js";\nexport function withRetry(client: HttpClient) {\n  return client.get("ok");\n}\n',
        },
      ],
      { query: "retry http client", budget: 4000 },
    );
    const packed = output.result.files.flatMap((file) => file.symbols.map((symbol) => symbol.name));
    expect(packed).toContain("withRetry");
    expect(packed).toContain("HttpClient");
    expect(output.result.used).toBeLessThanOrEqual(4000);
  });

  it("resolves Python, Go, and Rust imports onto files in the corpus", async () => {
    await ensureGrammars();
    const invoice = parseSource("py/invoice.py", "python", `def charge(user_id):\n    return 1\n`);
    const billing = parseSource(
      "py/billing.py",
      "python",
      `from .invoice import charge\n\ndef charge_user(user_id):\n    return charge(user_id)\n`,
    );
    const client = parseSource(
      "api/client.go",
      "go",
      `package api\n\nfunc Get(path string) error { return nil }\n`,
    );
    const main = parseSource(
      "cmd/main.go",
      "go",
      `package main\n\nimport "example.com/shop/api"\n\nfunc main() { api.Get("/") }\n`,
    );
    const http = parseSource("src/http.rs", "rust", `pub struct Client { base: String }\n`);
    const lib = parseSource(
      "src/lib.rs",
      "rust",
      `use crate::http::Client;\n\npub fn with_retry(client: &Client) {}\n`,
    );
    const files = [invoice, billing, client, main, http, lib];
    resolveImports(files, { goModule: "example.com/shop", rustPackage: "shop" });
    expect(billing.imports[0]?.resolved).toEqual(["py/invoice.py"]);
    expect(main.imports[0]?.resolved).toEqual(["api/client.go"]);
    expect(lib.imports[0]?.resolved).toEqual(["src/http.rs"]);
  });
});

function names(file: ParsedFile): string[] {
  return file.symbols.map((symbol) => symbol.name);
}
