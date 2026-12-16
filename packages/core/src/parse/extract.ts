import { Query, type Node as TsNode } from "web-tree-sitter";
import { LIMITS } from "../limits.js";
import { clip, stripQuotes } from "../text.js";
import type {
  ImportRecord,
  LanguageId,
  ParsedFile,
  ReferenceRecord,
  SymbolKind,
  SymbolRecord,
} from "../types.js";
import { createParser, languageHandle } from "../runtime.js";

const PATTERNS: Record<LanguageId, readonly string[]> = {
  javascript: [
    "(function_declaration name: (identifier) @name) @def",
    "(generator_function_declaration name: (identifier) @name) @def",
    "(class_declaration name: (identifier) @name) @def",
    "(method_definition name: (property_identifier) @name) @def",
    "(variable_declarator name: (identifier) @name) @def",
  ],
  typescript: [
    "(function_declaration name: (identifier) @name) @def",
    "(generator_function_declaration name: (identifier) @name) @def",
    "(class_declaration name: [(type_identifier) (identifier)] @name) @def",
    "(abstract_class_declaration name: [(type_identifier) (identifier)] @name) @def",
    "(method_definition name: (property_identifier) @name) @def",
    "(interface_declaration name: (type_identifier) @name) @def",
    "(type_alias_declaration name: (type_identifier) @name) @def",
    "(enum_declaration name: (identifier) @name) @def",
    "(variable_declarator name: (identifier) @name) @def",
  ],
  tsx: [
    "(function_declaration name: (identifier) @name) @def",
    "(class_declaration name: [(type_identifier) (identifier)] @name) @def",
    "(method_definition name: (property_identifier) @name) @def",
    "(interface_declaration name: (type_identifier) @name) @def",
    "(type_alias_declaration name: (type_identifier) @name) @def",
    "(enum_declaration name: (identifier) @name) @def",
    "(variable_declarator name: (identifier) @name) @def",
  ],
  python: [
    "(function_definition name: (identifier) @name) @def",
    "(class_definition name: (identifier) @name) @def",
  ],
  go: [
    "(function_declaration name: (identifier) @name) @def",
    "(method_declaration name: (field_identifier) @name) @def",
    "(type_spec name: (type_identifier) @name) @def",
  ],
  rust: [
    "(function_item name: (identifier) @name) @def",
    "(struct_item name: (type_identifier) @name) @def",
    "(enum_item name: (type_identifier) @name) @def",
    "(trait_item name: (type_identifier) @name) @def",
    "(impl_item type: (type_identifier) @name) @def",
    "(mod_item name: (identifier) @name) @def",
    "(const_item name: (identifier) @name) @def",
    "(type_item name: (type_identifier) @name) @def",
  ],
};

const IMPORT_ANCESTORS = new Set([
  "import_statement",
  "import_clause",
  "import_specifier",
  "namespace_import",
  "import_from_statement",
  "import_declaration",
  "import_spec",
  "use_declaration",
  "export_clause",
  "export_specifier",
]);

const REF_TYPES = new Set([
  "identifier",
  "type_identifier",
  "field_identifier",
  "property_identifier",
]);

const queryCache = new Map<LanguageId, Query[]>();

export function parseSource(path: string, language: LanguageId, text: string): ParsedFile {
  const parser = createParser(language);
  try {
    const tree = parser.parse(text);
    if (!tree) return { path, language, symbols: [], imports: [], references: [], hasError: true };
    try {
      const symbols = extractSymbols(path, language, tree.rootNode);
      const imports = extractImports(language, tree.rootNode);
      const references = extractReferences(tree.rootNode, symbols);
      return { path, language, symbols, imports, references, hasError: tree.rootNode.hasError };
    } finally {
      tree.delete();
    }
  } finally {
    parser.delete();
  }
}

function queriesFor(language: LanguageId): Query[] {
  const cached = queryCache.get(language);
  if (cached) return cached;
  const lang = languageHandle(language);
  const compiled = PATTERNS[language].map((pattern) => {
    try {
      return new Query(lang, pattern);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Invalid ${language} query (${pattern}): ${message}`, { cause: error });
    }
  });
  queryCache.set(language, compiled);
  return compiled;
}

function extractSymbols(path: string, language: LanguageId, root: TsNode): SymbolRecord[] {
  const found = new Map<string, SymbolRecord>();
  for (const query of queriesFor(language)) {
    for (const match of query.matches(root)) {
      const def = match.captures.find((capture) => capture.name === "def");
      const nameNode = match.captures.find((capture) => capture.name === "name");
      if (!def || !nameNode) continue;
      if (!keepDefinition(def.node)) continue;
      const record = toSymbol(path, language, def.node, nameNode.node);
      if (!record) continue;
      found.set(`${record.startIndex}:${record.name}`, record);
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      a.startLine - b.startLine || a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind),
  );
}

function keepDefinition(node: TsNode): boolean {
  if (node.type !== "variable_declarator") return true;
  const declaration = node.parent;
  const container = declaration?.parent;
  return container?.type === "program" || container?.type === "export_statement";
}

function toSymbol(
  path: string,
  language: LanguageId,
  node: TsNode,
  nameNode: TsNode,
): SymbolRecord | undefined {
  const name = nameNode.text;
  if (!name || name.length > 200) return undefined;
  const bodyNode = enclosingBody(node);
  const body = clip(bodyNode.text, LIMITS.maxBodyChars);
  const kind = kindFor(node, language);
  const startLine = bodyNode.startPosition.row + 1;
  const endLine = bodyNode.endPosition.row + 1;
  return {
    id: `sym:${path}#${kind}:${name}:${startLine}:${node.startIndex}`,
    file: path,
    name,
    kind,
    signature: signatureOf(bodyNode, language),
    body,
    doc: docBefore(bodyNode),
    startLine,
    endLine,
    startIndex: bodyNode.startIndex,
    endIndex: bodyNode.endIndex,
    nameStart: nameNode.startIndex,
    nameEnd: nameNode.endIndex,
    exported: isExported(node, language, name),
  };
}

function enclosingBody(node: TsNode): TsNode {
  let current = node;
  if (current.parent?.type === "decorated_definition") current = current.parent;
  if (current.type === "variable_declarator" && current.parent) current = current.parent;
  if (current.parent?.type === "export_statement") current = current.parent;
  return current;
}

function kindFor(node: TsNode, language: LanguageId): SymbolKind {
  if (node.type === "variable_declarator") {
    const value = node.childForFieldName("value");
    if (
      value &&
      (value.type === "arrow_function" ||
        value.type === "function_expression" ||
        value.type === "function" ||
        value.type === "generator_function" ||
        value.type === "class")
    ) {
      return value.type === "class" ? "class" : "function";
    }
    return "const";
  }
  if (node.type === "method_definition" || node.type === "method_declaration") return "method";
  if (node.type === "function_item") return hasAncestor(node, "impl_item") ? "method" : "function";
  if (node.type === "function_definition") return pythonMethod(node) ? "method" : "function";
  if (node.type === "function_declaration" || node.type === "generator_function_declaration") {
    return "function";
  }
  if (
    node.type === "class_declaration" ||
    node.type === "abstract_class_declaration" ||
    node.type === "class_definition"
  ) {
    return "class";
  }
  if (node.type === "interface_declaration") return "interface";
  if (node.type === "type_alias_declaration" || node.type === "type_item") return "type";
  if (node.type === "enum_declaration" || node.type === "enum_item") return "enum";
  if (node.type === "struct_item") return "struct";
  if (node.type === "trait_item") return "trait";
  if (node.type === "impl_item") return "impl";
  if (node.type === "mod_item") return "module";
  if (node.type === "const_item") return "const";
  if (node.type === "type_spec") return goTypeKind(node);
  return language === "go" ? "type" : "const";
}

function goTypeKind(node: TsNode): SymbolKind {
  const typeNode = node.childForFieldName("type");
  if (typeNode?.type === "struct_type") return "struct";
  if (typeNode?.type === "interface_type") return "interface";
  return "type";
}

function pythonMethod(node: TsNode): boolean {
  const parent = node.parent;
  if (parent?.type === "decorated_definition") return parent.parent?.type === "block";
  return parent?.type === "block" && parent.parent?.type === "class_definition";
}

function isExported(node: TsNode, language: LanguageId, name: string): boolean {
  if (language === "go") return /^[A-Z]/.test(name);
  if (language === "rust") return hasChildType(node, "visibility_modifier");
  if (language === "python") {
    const current = node.parent?.type === "decorated_definition" ? node.parent : node;
    return current.parent?.type === "module";
  }
  return hasAncestor(node, "export_statement");
}

function signatureOf(node: TsNode, language: LanguageId): string {
  const text = node.text;
  if (language === "python")
    return clip((text.split("\n", 1)[0] ?? text).trim(), LIMITS.maxSignatureChars);
  const brace = text.indexOf("{");
  if (brace >= 0)
    return clip(
      `${text.slice(0, brace).replace(/\s+/g, " ").trim()} { … }`,
      LIMITS.maxSignatureChars,
    );
  return clip(text.replace(/\s+/g, " ").trim(), LIMITS.maxSignatureChars);
}

function docBefore(node: TsNode): string {
  const chunks: string[] = [];
  let prev = node.previousSibling;
  while (prev && prev.type.includes("comment")) {
    chunks.push(prev.text);
    prev = prev.previousSibling;
  }
  return clip(chunks.reverse().join("\n"), LIMITS.maxDocChars);
}

function extractImports(language: LanguageId, root: TsNode): ImportRecord[] {
  const imports: ImportRecord[] = [];
  walk(root, (node) => {
    if (language === "javascript" || language === "typescript" || language === "tsx") {
      if (node.type === "import_statement") imports.push(jsImport(node));
      else if (node.type === "export_statement" && node.childForFieldName("source"))
        imports.push(jsImport(node));
    } else if (language === "python") {
      if (node.type === "import_statement" || node.type === "import_from_statement")
        imports.push(pyImport(node));
    } else if (language === "go" && node.type === "import_spec") imports.push(goImport(node));
    else if (language === "rust" && node.type === "use_declaration") imports.push(rustImport(node));
  });
  return imports;
}

function jsImport(node: TsNode): ImportRecord {
  const source = node.childForFieldName("source");
  const specifier = source ? stripQuotes(source.text) : "";
  const names: ImportRecord["names"] = [];
  walk(node, (child) => {
    if (child.type === "import_specifier" || child.type === "export_specifier") {
      const imported = child.childForFieldName("name")?.text ?? "";
      const local = child.childForFieldName("alias")?.text ?? imported;
      if (imported) names.push({ local, imported });
    }
  });
  const clause = namedChildren(node).find((child) => child.type === "import_clause");
  if (clause) {
    for (const child of namedChildren(clause)) {
      if (child.type === "identifier") names.push({ local: child.text, imported: "default" });
      if (child.type === "namespace_import") {
        const local = namedChildren(child).find((item) => item.type === "identifier")?.text;
        if (local) names.push({ local, imported: "*" });
      }
    }
  }
  return { specifier, resolved: [], names, line: node.startPosition.row + 1 };
}

function pyImport(node: TsNode): ImportRecord {
  if (node.type === "import_statement") {
    const dotted = node.childForFieldName("name")?.text ?? "";
    const local = dotted.split(".").pop() ?? dotted;
    return {
      specifier: dotted,
      resolved: [],
      names: local ? [{ local, imported: local }] : [],
      line: node.startPosition.row + 1,
    };
  }
  const moduleNode = node.childForFieldName("module_name");
  let specifier = "";
  if (moduleNode?.type === "relative_import") {
    const prefix =
      namedChildren(moduleNode).find((child) => child.type === "import_prefix")?.text ?? "";
    const dotted =
      namedChildren(moduleNode).find((child) => child.type === "dotted_name")?.text ?? "";
    specifier = `${prefix}${dotted}`;
  } else if (moduleNode) specifier = moduleNode.text;
  const names: ImportRecord["names"] = [];
  for (const child of namedChildren(node)) {
    if (moduleNode && (child.id === moduleNode.id || hasAncestorNode(child, moduleNode))) continue;
    if (child.type === "dotted_name") {
      const imported = child.text.split(".").pop() ?? child.text;
      names.push({ local: imported, imported });
    } else if (child.type === "aliased_import") {
      const imported = child.childForFieldName("name")?.text ?? "";
      const local = child.childForFieldName("alias")?.text ?? imported;
      const base = imported.split(".").pop() ?? imported;
      if (base) names.push({ local, imported: base });
    }
  }
  return { specifier, resolved: [], names, line: node.startPosition.row + 1 };
}

function goImport(node: TsNode): ImportRecord {
  const specifier = stripQuotes(node.childForFieldName("path")?.text ?? "");
  const alias = node.childForFieldName("name")?.text;
  const base = specifier.split("/").filter(Boolean).pop() ?? specifier;
  const local = alias && alias !== "_" && alias !== "." ? alias : base;
  return {
    specifier,
    resolved: [],
    names: local ? [{ local, imported: "*" }] : [],
    line: node.startPosition.row + 1,
  };
}

function rustImport(node: TsNode): ImportRecord {
  const specifier = (node.childForFieldName("argument")?.text ?? "").trim();
  return {
    specifier,
    resolved: [],
    names: rustUseNames(specifier),
    line: node.startPosition.row + 1,
  };
}

export function rustUseNames(specifier: string): ImportRecord["names"] {
  const brace = specifier.indexOf("{");
  if (brace >= 0) {
    const end = specifier.lastIndexOf("}");
    const inner = specifier.slice(brace + 1, end < 0 ? undefined : end);
    return inner
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .flatMap((part) => {
        const [importedRaw, alias] = part.split(/\s+as\s+/);
        const imported = (importedRaw ?? "").split("::").pop()?.trim() ?? "";
        if (!imported || imported === "*" || imported === "self") return [];
        return [{ local: alias?.trim() || imported, imported }];
      });
  }
  const last = specifier.split("::").pop()?.trim() ?? "";
  if (!last || last === "*" || last === "crate" || last === "super" || last === "self") return [];
  const [importedRaw, alias] = last.split(/\s+as\s+/);
  const imported = importedRaw?.trim() ?? "";
  if (!imported) return [];
  return [{ local: alias?.trim() || imported, imported }];
}

function extractReferences(root: TsNode, symbols: readonly SymbolRecord[]): ReferenceRecord[] {
  const nameRanges = new Set(symbols.map((symbol) => `${symbol.nameStart}:${symbol.nameEnd}`));
  const refs: ReferenceRecord[] = [];
  walkAll(root, (node) => {
    if (!REF_TYPES.has(node.type)) return;
    if (refs.length >= LIMITS.maxReferencesPerFile) return;
    const text = node.text;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(text) || text.length < 2) return;
    if (hasAncestor(node, ...IMPORT_ANCESTORS)) return;
    if (nameRanges.has(`${node.startIndex}:${node.endIndex}`)) return;
    refs.push({ name: text, line: node.startPosition.row + 1, startIndex: node.startIndex });
  });
  return refs;
}

function walk(node: TsNode, visit: (node: TsNode) => void): void {
  visit(node);
  for (const child of namedChildren(node)) walk(child, visit);
}

function walkAll(node: TsNode, visit: (node: TsNode) => void): void {
  visit(node);
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child) walkAll(child, visit);
  }
}

function namedChildren(node: TsNode): TsNode[] {
  const children: TsNode[] = [];
  for (let i = 0; i < node.namedChildCount; i++) {
    const child = node.namedChild(i);
    if (child) children.push(child);
  }
  return children;
}

function hasAncestor(node: TsNode, ...types: string[]): boolean {
  const wanted = new Set(types);
  let current = node.parent;
  while (current) {
    if (wanted.has(current.type)) return true;
    current = current.parent;
  }
  return false;
}

function hasAncestorNode(node: TsNode, ancestor: TsNode): boolean {
  let current = node.parent;
  while (current) {
    if (current.id === ancestor.id) return true;
    current = current.parent;
  }
  return false;
}

function hasChildType(node: TsNode, type: string): boolean {
  for (let i = 0; i < node.childCount; i++) {
    if (node.child(i)?.type === type) return true;
  }
  return false;
}
