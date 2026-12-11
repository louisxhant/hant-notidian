/** Image width written in the alt text, Obsidian style, shared by the editor and the exporter. */

/**
 * `|300` (or `|300x200`) written right after the alt text, with no space before the bar, as Obsidian writes it.
 * Alt text that ends in a space then `|2024` ("Doanh thu |2024") is just text.
 */
const WIDTH_SUFFIX = /^(|.*\S)\|(\d{1,5})(?:x\d{1,5})?$/

/**
 * Alt text and display width of an image written Obsidian style: `![alt|300](src)` is 300px wide
 * (`|300x200` also reads as 300px wide; the height follows the image's own proportions).
 */
export function splitAlt(raw: string | null | undefined): { alt: string; width: number | null } {
  const s = String(raw ?? '')
  const m = WIDTH_SUFFIX.exec(s)
  if (!m) return { alt: s, width: null }
  const w = Number(m[2])
  return w > 0 ? { alt: m[1], width: w } : { alt: s, width: null }
}

/**
 * Alt text and width as written in Markdown. Alt text that would itself read as a width (`a|5` with no width set)
 * gets a space before its last bar, so it reads back as text, not as a 5px wide image.
 */
export function joinAlt(alt: string, width: number | null): string {
  if (width && width > 0) return `${alt.trimEnd()}|${Math.round(width)}`
  return WIDTH_SUFFIX.test(alt) ? alt.replace(/\|(?=[^|]*$)/, ' |') : alt
}
