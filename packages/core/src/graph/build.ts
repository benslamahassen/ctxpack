import type { GraphEdge, ParsedFile, SymbolRecord } from "../types.js";

export interface SymbolGraph {
  neighbors: Map<string, GraphEdge[]>;
}

export function fileNode(path: string): string {
  return `file:${path}`;
}

export function buildGraph(files: readonly ParsedFile[]): SymbolGraph {
  const graph: SymbolGraph = { neighbors: new Map() };
  const byName = new Map<string, SymbolRecord[]>();
  const byFile = new Map<string, ParsedFile>();
  for (const file of files) {
    byFile.set(file.path, file);
    for (const symbol of file.symbols) {
      link(graph, fileNode(file.path), symbol.id, "defines");
      const list = byName.get(symbol.name) ?? [];
      list.push(symbol);
      byName.set(symbol.name, list);
    }
  }

  for (const file of files) {
    const importedNames = new Map<string, SymbolRecord[]>();
    for (const imported of file.imports) {
      for (const target of imported.resolved)
        link(graph, fileNode(file.path), fileNode(target), "imports");
      for (const name of imported.names) {
        if (name.imported === "*") continue;
        const targets: SymbolRecord[] = [];
        for (const path of imported.resolved) {
          const symbols = byFile.get(path)?.symbols ?? [];
          if (name.imported === "default") {
            const exported = symbols.filter((symbol) => symbol.exported);
            if (exported.length === 1 && exported[0]) targets.push(exported[0]);
            continue;
          }
          const exact = symbols.filter((symbol) => symbol.name === name.imported);
          targets.push(
            ...(exact.some((symbol) => symbol.exported)
              ? exact.filter((symbol) => symbol.exported)
              : exact),
          );
        }
        if (targets.length > 0) {
          importedNames.set(name.local, targets);
          if (targets.length === 1 && targets[0])
            link(graph, fileNode(file.path), targets[0].id, "imports");
        }
      }
    }

    for (const reference of file.references) {
      const from = ownerId(file, reference.startIndex);
      const imported = importedNames.get(reference.name);
      if (imported) {
        if (imported.length === 1 && imported[0] && imported[0].id !== from) {
          link(graph, from, imported[0].id, "references");
        }
        continue;
      }
      const sameFile = (byName.get(reference.name) ?? []).filter(
        (symbol) => symbol.file === file.path,
      );
      if (sameFile.length === 1 && sameFile[0] && sameFile[0].id !== from) {
        link(graph, from, sameFile[0].id, "references");
        continue;
      }
      const all = byName.get(reference.name) ?? [];
      if (all.length === 1 && all[0] && all[0].file !== file.path && all[0].id !== from) {
        link(graph, from, all[0].id, "references");
      }
    }
  }

  for (const edges of graph.neighbors.values()) {
    edges.sort((a, b) => a.to.localeCompare(b.to) || a.relation.localeCompare(b.relation));
  }
  return graph;
}

function ownerId(file: ParsedFile, index: number): string {
  const owners = file.symbols.filter(
    (symbol) => index >= symbol.startIndex && index < symbol.endIndex,
  );
  owners.sort((a, b) => a.endIndex - a.startIndex - (b.endIndex - b.startIndex));
  return owners[0]?.id ?? fileNode(file.path);
}

function link(graph: SymbolGraph, from: string, to: string, relation: GraphEdge["relation"]): void {
  if (from === to) return;
  add(graph, from, to, relation);
  add(graph, to, from, relation);
}

function add(graph: SymbolGraph, from: string, to: string, relation: GraphEdge["relation"]): void {
  const list = graph.neighbors.get(from) ?? [];
  if (!list.some((edge) => edge.to === to && edge.relation === relation)) {
    list.push({ to, relation });
    graph.neighbors.set(from, list);
  }
}
