/** The Fuyplex mark ("f" and a cursor). Mirrors build/icon.svg, which scripts/make-icons.mjs renders into the app icons. */
export default function Logo({ size = 16 }: { size?: number }): React.JSX.Element {
  return (
    <svg
      className="logo"
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="fuyplex-logo-bg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2A303A" />
          <stop offset="1" stopColor="#0F1217" />
        </linearGradient>
        <linearGradient id="fuyplex-logo-ac" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#B4C8E2" />
          <stop offset="1" stopColor="#7C9CC4" />
        </linearGradient>
      </defs>
      <rect
        x="40"
        y="40"
        width="944"
        height="944"
        rx="212"
        fill="url(#fuyplex-logo-bg)"
        stroke="#FFFFFF"
        strokeOpacity="0.14"
        strokeWidth="24"
      />
      <g transform="translate(14 0)">
        <path
          d="M392 790 V384 C392 280 452 228 556 228 H616"
          fill="none"
          stroke="#EDF1F6"
          strokeWidth="104"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M282 446 H520"
          fill="none"
          stroke="#EDF1F6"
          strokeWidth="96"
          strokeLinecap="round"
        />
        <rect x="584" y="712" width="214" height="84" rx="22" fill="url(#fuyplex-logo-ac)" />
      </g>
    </svg>
  )
}
