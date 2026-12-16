import type { TOKEN_COUNTER } from "./limits.js";

export type LanguageId = "javascript" | "typescript" | "tsx" | "python" | "go" | "rust";

export type SymbolKind =
  | "function"
  | "method"
  | "class"
  | "interface"
  | "type"
  | "enum"
  | "struct"
  | "trait"
  | "impl"
  | "module"
  | "const";

export type PackFormat = "markdown" | "xml" | "json";

export type Inclusion = "full" | "signature";

export interface SourceFile {
  path: string;
  text: string;
}

export interface ImportName {
  local: string;
  imported: string;
}

export interface ImportRecord {
  specifier: string;
  resolved: string[];
  names: ImportName[];
  line: number;
}

export interface ReferenceRecord {
  name: string;
  line: number;
  startIndex: number;
}

export interface SymbolRecord {
  id: string;
  file: string;
  name: string;
  kind: SymbolKind;
  signature: string;
  body: string;
  doc: string;
  startLine: number;
  endLine: number;
  startIndex: number;
  endIndex: number;
  nameStart: number;
  nameEnd: number;
  exported: boolean;
}

export interface ParsedFile {
  path: string;
  language: LanguageId;
  symbols: SymbolRecord[];
  imports: ImportRecord[];
  references: ReferenceRecord[];
  hasError: boolean;
}

export interface GraphEdge {
  to: string;
  relation: "defines" | "imports" | "references";
}

export interface ScoreFactor {
  name: "bm25" | "graph" | "embedding" | "export";
  score: number;
  detail: string;
}

export interface PackedSymbol {
  name: string;
  kind: SymbolKind;
  inclusion: Inclusion;
  tokens: number;
  score: number;
  reason: string;
  factors: ScoreFactor[];
  text: string;
  truncated: boolean;
  startLine: number;
  endLine: number;
  anchor: boolean;
}

export interface PackedFile {
  path: string;
  language: LanguageId;
  score: number;
  reason: string;
  symbols: PackedSymbol[];
}

export interface PackStats {
  filesDiscovered: number;
  filesParsed: number;
  symbols: number;
  includedFull: number;
  includedSignature: number;
  skippedIgnored: number;
}

export interface PackTimings {
  parseMs: number;
  rankMs: number;
  totalMs: number;
}

export interface PackResult {
  version: 1;
  query: string;
  budget: number;
  used: number;
  tokenCounter: typeof TOKEN_COUNTER;
  truncated: boolean;
  warnings: string[];
  stats: PackStats;
  files: PackedFile[];
  timings?: PackTimings;
}

export interface PackOutput {
  result: PackResult;
  rendered: string;
}
