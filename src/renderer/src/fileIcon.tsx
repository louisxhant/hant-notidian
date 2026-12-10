/** Kinds of file told apart in the sidebar, each with its colour (a theme colour, so it suits light and dark). */
export type FileGroup = 'sheet' | 'doc' | 'slide' | 'pdf' | 'image' | 'video' | 'audio' | 'archive' | 'text' | 'other'

const GROUPS: [FileGroup, RegExp][] = [
  ['sheet', /^(xlsx?|xlsm|xlsb|xltx?|ods|csv|tsv|numbers)$/],
  ['doc', /^(docx?|docm|dotx?|odt|rtf|pages)$/],
  ['slide', /^(pptx?|pptm|potx?|ppsx?|odp|key)$/],
  ['pdf', /^pdf$/],
  ['image', /^(png|jpe?g|gif|webp|svg|bmp|ico|heic|avif|tiff?|psd|ai|dwg|dxf)$/],
  ['video', /^(mp4|m4v|webm|mov|mkv|avi|wmv)$/],
  ['audio', /^(mp3|wav|ogg|oga|m4a|flac|aac|opus|wma)$/],
  ['archive', /^(zip|7z|rar|gz|tgz|tar|bz2|xz)$/],
  ['text', /^(txt|md|log|json|ya?ml|xml|html?|css|js|ts|tsx|jsx|py|java|cs|cpp|c|h|go|rs|sql|sh|ps1|bat|ini|toml|cfg|conf|eml|msg)$/]
]

/** A file's group and the label its icon shows: the extension, upper case, at most 4 letters. */
export function fileType(name: string): { group: FileGroup; label: string } {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  const group = GROUPS.find(([, re]) => re.test(ext))?.[0] ?? 'other'
  return { group, label: ext.slice(0, 4).toUpperCase() }
}

/** A sheet of paper with its extension on a coloured band: the icon of a file in the sidebar. */
export function FileIcon({ name }: { name: string }) {
  const { group, label } = fileType(name)
  return (
    <svg className={`fileicon ft-${group}`} viewBox="0 0 20 24" width="1.15em" height="1.4em" aria-hidden="true" focusable="false">
      <path d="M4 1.5h9l5 5V21a1.5 1.5 0 0 1-1.5 1.5h-12A1.5 1.5 0 0 1 3 21V3a1.5 1.5 0 0 1 1-1.5z" className="ft-sheet-bg" strokeWidth="1.2" />
      <path d="M13 1.5V6.5h5" fill="none" strokeWidth="1.2" />
      {label ? (
        <>
          <rect x="0.5" y="11" width="17" height="8" rx="1.5" className="ft-band" />
          <text x="9" y="17.2" textAnchor="middle" fontSize={label.length > 3 ? 5.6 : 6.4} fontWeight="700"
            {...(label.length > 3 ? { textLength: 15.4, lengthAdjust: 'spacingAndGlyphs' } : {})}>{label}</text>
        </>
      ) : null}
    </svg>
  )
}
