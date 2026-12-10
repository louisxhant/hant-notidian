const PATHS: Record<string, string> = {
  table: 'M3 5h18v14H3z M3 10h18 M9 5v14',
  kanban: 'M4 5h5v14H4z M10 5h5v9h-5z M16 5h4v12h-4z',
  calendar: 'M4 6h16v14H4z M4 10h16 M8 3v4 M16 3v4',
  filter: 'M4 5h16l-6 8v6l-4-2v-4z',
  sort: 'M8 5v14 M4 15l4 4 4-4 M16 19V5 M12 9l4-4 4 4',
  group: 'M4 6h16 M4 12h10 M4 18h16',
  columns: 'M4 5h16v14H4z M9 5v14 M15 5v14',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4',
  download: 'M12 4v11 M7 11l5 5 5-5 M5 20h14',
  folder: 'M3 6h6l2 2h10v11H3z',
  plus: 'M12 5v14 M5 12h14',
  chevron: 'M6 9l6 6 6-6',
  settings: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M4 12h2 M18 12h2 M12 4v2 M12 18v2 M6.3 6.3l1.4 1.4 M16.3 16.3l1.4 1.4 M6.3 17.7l1.4-1.4 M16.3 7.7l1.4-1.4',
  x: 'M6 6l12 12 M18 6L6 18',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  open: 'M14 4h6v6 M20 4l-9 9 M18 14v6H4V6h6'
}

/** 2px stroke on a 24px grid with round caps, like the rest of the design. */
export function Icon({ name, size = 16 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={PATHS[name] ?? ''} />
    </svg>
  )
}
