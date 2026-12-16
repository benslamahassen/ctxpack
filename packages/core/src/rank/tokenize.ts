const STOP = new Set(["the", "a", "an", "of", "to", "and", "or", "in", "on", "for", "with"]);

export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const part of text.split(/[^A-Za-z0-9_]+/)) {
    if (!part) continue;
    for (const snake of part.split("_")) {
      if (!snake) continue;
      for (const piece of splitCamel(snake)) {
        const token = piece.toLowerCase();
        if (token.length < 2 || STOP.has(token) || /^\d+$/.test(token)) continue;
        tokens.push(token);
      }
    }
  }
  return tokens;
}

function splitCamel(text: string): string[] {
  return text.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/).filter(Boolean);
}

export function repeatTokens(tokens: readonly string[], times: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < times; i++) out.push(...tokens);
  return out;
}
