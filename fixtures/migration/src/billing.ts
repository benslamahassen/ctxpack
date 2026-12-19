export function invoiceTotal(lines: number[]): number {
  return lines.reduce((sum, line) => sum + line, 0);
}
