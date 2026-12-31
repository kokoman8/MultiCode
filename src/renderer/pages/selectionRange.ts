export function selectionRange(rows: readonly { id: string }[], index: number, anchor?: string): string[] {
  const start = anchor === undefined ? -1 : rows.findIndex((row) => row.id === anchor)
  if (start < 0) return [rows[index]!.id]
  return rows.slice(Math.min(start, index), Math.max(start, index) + 1).map((row) => row.id)
}
