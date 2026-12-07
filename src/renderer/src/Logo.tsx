/** Notidian mark: folded page with a one-stroke N (same drawing as build/icon.svg). */
export function Logo({ size = 36 }: { size?: number }) {
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} role="img" aria-label="Notidian">
      <rect width="64" height="64" rx="15" fill="var(--accent)" />
      <path d="M17 11h21l11 11v31H17z" fill="var(--bg)" stroke="var(--bg)" strokeWidth="2" strokeLinejoin="round" />
      <path d="M38 11v11h11z" fill="#C9BDF0" />
      <path d="M24 46V31l16 15V31" fill="none" stroke="var(--accent)" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
