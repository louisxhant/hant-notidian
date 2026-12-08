/** Colours a select option can have. Names map to the theme variables --c-<name> (readable in light and dark). */
export const OPTION_COLORS = ['gray', 'red', 'orange', 'green', 'blue', 'purple'] as const
export type OptionColor = (typeof OPTION_COLORS)[number]

export const COLOR_LABELS: Record<OptionColor, string> = { gray: 'Xám', red: 'Đỏ', orange: 'Cam', green: 'Xanh lá', blue: 'Xanh dương', purple: 'Tím' }

/** Keep only colours for options that still exist, and only known colour names. */
export function cleanOptionColors(colors: Record<string, string> | undefined, options: string[] | undefined): Record<string, OptionColor> | undefined {
  const out: Record<string, OptionColor> = {}
  for (const o of options ?? []) {
    const c = colors?.[o]
    if (c && (OPTION_COLORS as readonly string[]).includes(c) && c !== 'gray') out[o] = c as OptionColor
  }
  return Object.keys(out).length ? out : undefined
}
