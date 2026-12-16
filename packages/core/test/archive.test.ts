import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { gunzipCapped, stripTopDirectory, untar } from "@ctxpack/core";

const LIMITS = { maxFiles: 20, maxFileBytes: 1000, maxTotalBytes: 5000 };

describe("tar archives", () => {
  it("round-trips a ustar entry and strips the GitHub top directory", () => {
    const archive = tar([{ name: "repo-sha/src/app.ts", body: "export const n = 1;\n" }]);
    const entries = stripTopDirectory(untar(archive, LIMITS));
    expect(entries.map((entry) => entry.path)).toEqual(["src/app.ts"]);
    expect(new TextDecoder().decode(entries[0]?.bytes)).toBe("export const n = 1;\n");
  });

  it("rejects path traversal, absolute paths, and oversized entries", () => {
    expect(() => untar(tar([{ name: "../secrets.env", body: "x" }]), LIMITS)).toThrow(
      /unsafe path/,
    );
    expect(() => untar(tar([{ name: "/etc/passwd", body: "x" }]), LIMITS)).toThrow(/unsafe path/);
    expect(() =>
      untar(tar([{ name: "ok.txt", body: "x".repeat(50) }]), { ...LIMITS, maxFileBytes: 10 }),
    ).toThrow(/per-file size cap/);
  });

  it("stops a gzip bomb at the uncompressed cap", async () => {
    const gzip = gzipSync(Buffer.alloc(200_000, 1));
    await expect(gunzipCapped(gzip, 1000)).rejects.toThrow(/size cap/);
  });

  it("reads a GNU long name", () => {
    const longName = `dir/${"nested-".repeat(20)}file.ts`;
    const archive = tar([{ name: longName, body: "export const longName = true;\n" }]);
    const entries = untar(archive, { ...LIMITS, maxFileBytes: 10_000, maxTotalBytes: 20_000 });
    expect(entries[0]?.path).toBe(longName);
  });
});

function tar(files: { name: string; body: string }[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  for (const file of files) {
    const body = new TextEncoder().encode(file.body);
    if (file.name.length > 100) {
      const nameBytes = new TextEncoder().encode(file.name);
      chunks.push(header("././@LongLink", nameBytes.length, "L"));
      chunks.push(pad(nameBytes));
    }
    chunks.push(header(file.name.length > 100 ? "long-name" : file.name, body.length, "0"));
    chunks.push(pad(body));
  }
  chunks.push(new Uint8Array(1024));
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function header(name: string, size: number, typeflag: string): Uint8Array {
  const bytes = new Uint8Array(512);
  write(bytes, 0, 100, name);
  write(bytes, 100, 8, "0000644");
  write(bytes, 108, 8, "0000000");
  write(bytes, 116, 8, "0000000");
  write(bytes, 124, 12, size.toString(8).padStart(11, "0"));
  write(bytes, 136, 12, "00000000000");
  for (let i = 148; i < 156; i++) bytes[i] = 32;
  bytes[156] = typeflag.charCodeAt(0);
  write(bytes, 257, 6, "ustar");
  bytes[262] = 0;
  write(bytes, 263, 2, "00");
  let sum = 0;
  for (const byte of bytes) sum += byte;
  const checksum = `${sum.toString(8).padStart(6, "0")}\0 `;
  write(bytes, 148, 8, checksum);
  return bytes;
}

function write(target: Uint8Array, offset: number, length: number, text: string): void {
  const encoded = new TextEncoder().encode(text);
  target.set(encoded.subarray(0, length), offset);
}

function pad(bytes: Uint8Array): Uint8Array {
  const padded = bytes.length + ((512 - (bytes.length % 512)) % 512);
  const out = new Uint8Array(padded);
  out.set(bytes);
  return out;
}
