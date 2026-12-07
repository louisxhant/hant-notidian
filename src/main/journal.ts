/** Page for a day's journal, e.g. "Nhật ký/2026-12-07.md" (local date, not UTC). */
export function journalPath(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `Nhật ký/${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.md`
}
