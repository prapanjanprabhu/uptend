/** Page numbers to render, with `null` standing in for an ellipsis gap —
 * always shows the first/last page and a window around the current one,
 * the same shape DataTables.net's own pagination uses.
 */
export function pageWindow(current: number, totalPages: number, around = 2): (number | null)[] {
  if (totalPages <= 1) return [1];
  const pages = new Set<number>([1, totalPages]);
  for (let p = current - around; p <= current + around; p++) {
    if (p >= 1 && p <= totalPages) pages.add(p);
  }
  const sorted = [...pages].sort((a, b) => a - b);
  const result: (number | null)[] = [];
  let previous: number | null = null;
  for (const page of sorted) {
    if (previous !== null && page - previous > 1) result.push(null);
    result.push(page);
    previous = page;
  }
  return result;
}
