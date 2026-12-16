export function sanitizeText(text: string): string {
  let normalized = text.startsWith("\uFEFF") ? text.slice(1) : text;
  normalized = normalized.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  let out = "";
  for (const char of normalized) {
    const code = char.charCodeAt(0);
    if (code < 9 || code === 11 || code === 12 || (code >= 14 && code < 32)) continue;
    out += char;
  }
  return out;
}

export function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

export function stripQuotes(text: string): string {
  const trimmed = text.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

export function isSafeRelativePath(path: string): boolean {
  if (path.length === 0 || path.length > 500) return false;
  if (path.includes("\\") || path.includes("\0")) return false;
  if (path.startsWith("/") || path.startsWith("./")) return false;
  const parts = path.split("/");
  return parts.every((part) => part.length > 0 && part !== "." && part !== "..");
}

export function xmlEscape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}
