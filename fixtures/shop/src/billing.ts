export function invoiceTotal(lines: number[]): number {
  let total = 0;
  for (const line of lines) total += line;
  return total;
}

export function applyTax(total: number, rate: number): number {
  return Math.round(total * (1 + rate));
}

export function formatInvoice(id: string, total: number): string {
  return `invoice ${id} ${total}`;
}

export function nextInvoiceId(current: number): number {
  return current + 1;
}

export function dueDate(issued: string, days: number): string {
  return `${issued}+${days}`;
}

export function lineItem(sku: string, qty: number, price: number): string {
  return `${sku}:${qty}*${price}`;
}

export function sumQuantities(qty: number[]): number {
  return qty.reduce((sum, value) => sum + value, 0);
}

export function discount(total: number, percent: number): number {
  return Math.round(total * (1 - percent));
}

export function currency(amount: number): string {
  return `USD ${amount.toFixed(2)}`;
}

export function reminder(id: string): string {
  return `pay ${id}`;
}
