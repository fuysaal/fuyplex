/** Inline SVG icons (no icon fonts or remote assets). All draw with currentColor. */

interface IconProps {
  size?: number
  className?: string
}

function Svg({
  size = 16,
  className,
  children
}: IconProps & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg
      className={'icon' + (className ? ` ${className}` : '')}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.4}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  )
}

export const TerminalIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <rect x="1.5" y="2.5" width="13" height="11" rx="2" />
    <path d="M4.5 6l2 2-2 2M8.5 10.5h3" />
  </Svg>
)

export const ServerIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <rect x="2" y="2.5" width="12" height="4.5" rx="1.2" />
    <rect x="2" y="9" width="12" height="4.5" rx="1.2" />
    <path d="M4.5 4.75h.01M4.5 11.25h.01" strokeWidth={2} />
  </Svg>
)

export const ContainerIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.8 13.8 4.6v6.8L8 14.2 2.2 11.4V4.6z" />
    <path d="M2.4 4.7 8 7.4l5.6-2.7M8 7.4v6.6" />
  </Svg>
)

export const WarningIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 2.2l6.2 11H1.8z" />
    <path d="M8 6.5v3M8 11.4h.01" />
  </Svg>
)

export const PlusIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 3.5v9M3.5 8h9" />
  </Svg>
)

export const CloseIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />
  </Svg>
)

export const ChevronIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M6 4l4 4-4 4" />
  </Svg>
)

export const ZoomIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
  </Svg>
)

export const SlidersIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M2 4.5h2.4M7.6 4.5H14M2 11.5h6.9M12.1 11.5H14" />
    <circle cx="6" cy="4.5" r="1.6" />
    <circle cx="10.5" cy="11.5" r="1.6" />
  </Svg>
)

export const PaletteIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.8a6.2 6.2 0 100 12.4c1 0 1.4-.6 1.4-1.3 0-.9-.8-1.2-.8-2 0-.7.6-1.2 1.3-1.2h1.6a2.7 2.7 0 002.7-2.7C14.2 4.1 11.5 1.8 8 1.8z" />
    <path d="M4.8 7.2h.01M6.6 4.6h.01M9.6 4.6h.01" strokeWidth={2} />
  </Svg>
)

export const KeyboardIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <rect x="1.5" y="3.5" width="13" height="9" rx="1.6" />
    <path d="M4 6.3h.01M6.7 6.3h.01M9.3 6.3h.01M12 6.3h.01M4.8 9.6h6.4" strokeWidth={1.6} />
  </Svg>
)

export const InfoIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="6.2" />
    <path d="M8 7.2v3.8M8 5h.01" strokeWidth={1.6} />
  </Svg>
)

/** Window controls follow the Windows 11 caption glyph shapes at 10px. */
export const GearIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <circle cx="8" cy="8" r="2.2" />
    <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.15 1.15M11.45 11.45l1.15 1.15M3.4 12.6l1.15-1.15M11.45 4.55l1.15-1.15" />
    <circle cx="8" cy="8" r="4.6" />
  </Svg>
)

export const FolderPlusIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M1.8 4.2a1 1 0 011-1h3.1l1.4 1.5h5.9a1 1 0 011 1v6.6a1 1 0 01-1 1H2.8a1 1 0 01-1-1z" />
    <path d="M8 7.2v3.6M6.2 9h3.6" />
  </Svg>
)

export const MonitorIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="2.5" width="12.4" height="8.5" rx="1.2" />
    <path d="M5.5 13.8h5M8 11v2.8" />
  </Svg>
)

export const SidebarIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <rect x="1.8" y="2.5" width="12.4" height="11" rx="1.4" />
    <path d="M6 2.5v11" />
  </Svg>
)

export const FolderIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M1.8 4.2a1 1 0 011-1h3.1l1.4 1.5h5.9a1 1 0 011 1v6.6a1 1 0 01-1 1H2.8a1 1 0 01-1-1z" />
  </Svg>
)

export const FileIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M4 1.8h5l3 3v9.4H4z" />
    <path d="M9 1.8v3h3" />
  </Svg>
)

export const ArrowUpIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 13V3M4 7l4-4 4 4" />
  </Svg>
)

export const ArrowDownIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 3v10M4 9l4 4 4-4" />
  </Svg>
)

export const ArrowRightIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M3 8h10M9 4l4 4-4 4" />
  </Svg>
)

export const KeyIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <circle cx="5.5" cy="10.5" r="3" />
    <path d="M7.6 8.4 13 3M11 5l1.8 1.8M9.5 6.5l1.5 1.5" />
  </Svg>
)

export const RefreshIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M13 4.5V2M13 4.5h-2.5M12.6 4.4A5.5 5.5 0 102.6 9" />
  </Svg>
)

export const MinimizeGlyph = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <path d="M0 5.5h10" stroke="currentColor" strokeWidth="1" />
  </svg>
)

export const MaximizeGlyph = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <rect x="0.5" y="0.5" width="9" height="9" rx="1" fill="none" stroke="currentColor" />
  </svg>
)

export const RestoreGlyph = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <rect x="0.5" y="2.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" />
    <path
      d="M2.5 2.5V1.5a1 1 0 011-1h5a1 1 0 011 1v5a1 1 0 01-1 1h-1"
      fill="none"
      stroke="currentColor"
    />
  </svg>
)

export const CloseGlyph = (): React.JSX.Element => (
  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true" focusable="false">
    <path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor" strokeWidth="1" />
  </svg>
)

export const SearchIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="M10.4 10.4 14 14" />
  </Svg>
)

export const PlayIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M5 3.2v9.6L12.6 8z" />
  </Svg>
)

export const MoreIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M3.5 8h.01M8 8h.01M12.5 8h.01" strokeWidth={2.4} />
  </Svg>
)

export const CollapseIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M4 6l4-3 4 3M4 10l4 3 4-3" />
  </Svg>
)

export const ShieldIcon = (p: IconProps): React.JSX.Element => (
  <Svg {...p}>
    <path d="M8 1.75l5 1.9v3.9c0 3.1-2.1 5.6-5 6.7-2.9-1.1-5-3.6-5-6.7v-3.9z" />
  </Svg>
)
