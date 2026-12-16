import { CtxpackError } from "../errors.js";
import { isSafeRelativePath } from "../text.js";

export interface TarEntry {
  path: string;
  bytes: Uint8Array;
}

const BLOCK = 512;

export async function gunzipCapped(data: Uint8Array, maxOut: number): Promise<Uint8Array> {
  let stream: ReadableStream<Uint8Array>;
  try {
    const blob = new Blob([toArrayBuffer(data)]);
    stream = blob.stream().pipeThrough(new DecompressionStream("gzip"));
  } catch (error) {
    throw new CtxpackError("GITHUB", "Archive is not valid gzip", { cause: error });
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const step = await reader.read();
      if (step.done) break;
      const value = step.value;
      total += value.byteLength;
      if (total > maxOut) {
        await reader.cancel();
        throw new CtxpackError("LIMIT", "Uncompressed archive exceeds the size cap");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof CtxpackError) throw error;
    throw new CtxpackError("GITHUB", "Failed to decompress archive", { cause: error });
  }
  return concat(chunks, total);
}

export function untar(
  data: Uint8Array,
  limits: { maxFiles: number; maxFileBytes: number; maxTotalBytes: number },
): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let total = 0;
  let pendingName: string | undefined;
  let zeroBlocks = 0;

  while (offset + BLOCK <= data.byteLength) {
    const header = data.subarray(offset, offset + BLOCK);
    offset += BLOCK;
    if (isZero(header)) {
      zeroBlocks += 1;
      if (zeroBlocks >= 2) break;
      continue;
    }
    zeroBlocks = 0;
    if (!checksumOk(header)) {
      throw new CtxpackError("GITHUB", "Tar header checksum mismatch");
    }
    const typeflag = header[156] ?? 0;
    const size = parseOctal(header.subarray(124, 136));
    if (size < 0 || size > limits.maxTotalBytes) {
      throw new CtxpackError("LIMIT", "Tar entry declares an unsafe size");
    }
    const dataEnd = offset + size;
    if (dataEnd > data.byteLength) {
      throw new CtxpackError("GITHUB", "Tar entry extends past the end of the archive");
    }
    const bytes = data.subarray(offset, dataEnd);
    offset += pad512(size);

    const headerName = readName(header);
    if (typeflag === 76) {
      pendingName = sanitizeTarName(bytesToString(bytes).replace(/\0+$/g, ""));
      continue;
    }
    if (typeflag === 120 || typeflag === 103) {
      const paxName = paxPath(bytes);
      if (paxName && typeflag === 120) pendingName = paxName;
      continue;
    }
    const name = pendingName ?? headerName;
    pendingName = undefined;
    if (typeflag === 53 || (typeflag === 0 && name.endsWith("/"))) continue;
    if (typeflag !== 0 && typeflag !== 48) {
      if (typeflag === 50 || typeflag === 49) continue;
      continue;
    }
    if (!name) continue;
    assertSafeName(name);
    if (size > limits.maxFileBytes) {
      throw new CtxpackError("LIMIT", `File ${name} exceeds the per-file size cap`);
    }
    total += size;
    if (total > limits.maxTotalBytes) {
      throw new CtxpackError("LIMIT", "Unpacked files exceed the total size cap");
    }
    entries.push({ path: name, bytes: Uint8Array.from(bytes) });
    if (entries.length > limits.maxFiles) {
      throw new CtxpackError("LIMIT", `Archive has more than ${limits.maxFiles} files`);
    }
  }
  return entries;
}

export function stripTopDirectory(entries: readonly TarEntry[]): TarEntry[] {
  const tops = new Set(
    entries.map((entry) => entry.path.split("/")[0]).filter((part) => part && part.length > 0),
  );
  if (tops.size !== 1) return entries.map((entry) => ({ ...entry }));
  const top = [...tops][0];
  if (!top) return entries.map((entry) => ({ ...entry }));
  const prefix = `${top}/`;
  const stripped: TarEntry[] = [];
  for (const entry of entries) {
    if (!entry.path.startsWith(prefix)) continue;
    const path = entry.path.slice(prefix.length);
    if (!path || path.endsWith("/")) continue;
    stripped.push({ path, bytes: entry.bytes });
  }
  return stripped;
}

function readName(header: Uint8Array): string {
  const name = cString(header.subarray(0, 100));
  const prefix = cString(header.subarray(345, 500));
  if (prefix.length > 0) return sanitizeTarName(`${prefix}/${name}`);
  return sanitizeTarName(name);
}

function sanitizeTarName(name: string): string {
  return name.replace(/^\.\/+/, "").replace(/\/+/g, "/");
}

function assertSafeName(name: string): void {
  if (!isSafeRelativePath(name) || name.includes("//")) {
    throw new CtxpackError("GITHUB", "Archive contains an unsafe path");
  }
}

function paxPath(bytes: Uint8Array): string | undefined {
  const text = bytesToString(bytes);
  let offset = 0;
  while (offset < text.length) {
    const space = text.indexOf(" ", offset);
    if (space <= offset) break;
    const length = Number.parseInt(text.slice(offset, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = text.slice(offset, offset + length);
    const eq = record.indexOf("=");
    if (eq > 0) {
      const key = record.slice(record.indexOf(" ") + 1, eq);
      const value = record.slice(eq + 1).replace(/\n$/, "");
      if (key === "path") return sanitizeTarName(value);
    }
    offset += length;
  }
  return undefined;
}

function checksumOk(header: Uint8Array): boolean {
  const stored = parseOctal(header.subarray(148, 156));
  let sum = 0;
  for (let i = 0; i < BLOCK; i++) {
    if (i >= 148 && i < 156) sum += 32;
    else sum += header[i] ?? 0;
  }
  return sum === stored;
}

function parseOctal(field: Uint8Array): number {
  const text = cString(field).trim();
  if (text.length === 0) return 0;
  if (!/^[0-7]+$/.test(text)) return -1;
  return Number.parseInt(text, 8);
}

function cString(bytes: Uint8Array): string {
  let end = bytes.length;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      end = i;
      break;
    }
  }
  return bytesToString(bytes.subarray(0, end));
}

function bytesToString(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

function isZero(bytes: Uint8Array): boolean {
  for (const byte of bytes) if (byte !== 0) return false;
  return true;
}

function pad512(size: number): number {
  return size + ((BLOCK - (size % BLOCK)) % BLOCK);
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}
