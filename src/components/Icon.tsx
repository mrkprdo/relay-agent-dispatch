import type { SVGProps } from "react"

export type IconName =
  | "plus"
  | "play"
  | "pause"
  | "settings"
  | "folder"
  | "chevron-right"
  | "chevron-down"
  | "chevron-up"
  | "chevron-left"
  | "arrow-left"
  | "arrow-right"
  | "x"
  | "external"
  | "retry"
  | "trash"
  | "check"
  | "check-circle"
  | "alert"
  | "alert-circle"
  | "clock"
  | "terminal"
  | "queue"
  | "inbox"
  | "layers"
  | "git"
  | "cpu"
  | "shield"
  | "stop"
  | "question"
  | "edit"
  | "scan"
  | "arrow-up"
  | "arrow-down"
  | "spark"
  | "bolt"
  | "link"
  | "loader"
  | "dot"
  | "sun"
  | "moon"
  | "palette"
  | "filter"
  | "more-vert"
  | "menu"
  | "message"
  | "fork"
  | "paperclip"
  | "minimize"
  | "maximize"
  | "restore"
  | "download"
  | "book"
  | "chart"
  | "search"

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName
  size?: number
}

const paths: Record<IconName, React.ReactNode> = {
  plus: <path d="M12 5v14M5 12h14" />,
  play: <path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth={2.4} />,
  settings: (
    <path
      fill="currentColor"
      fillRule="evenodd"
      stroke="none"
      d="M19.4 13a7.6 7.6 0 0 0 .1-1 7.6 7.6 0 0 0-.1-1l2-1.6-2-3.4-2.4 1a7.6 7.6 0 0 0-1.7-1L15 3H9l-.3 2.6a7.6 7.6 0 0 0-1.7 1l-2.4-1-2 3.4L4.6 11a7.6 7.6 0 0 0-.1 1 7.6 7.6 0 0 0 .1 1l-2 1.6 2 3.4 2.4-1a7.6 7.6 0 0 0 1.7 1L9 21h6l.3-2.6a7.6 7.6 0 0 0 1.7-1l2.4 1 2-3.4zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
    />
  ),
  folder: (
    <path d="M3.5 6.5h6l2 2h9v10.5a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />
  ),
  "chevron-right": <path d="M9 5l7 7-7 7" />,
  "chevron-down": <path d="M5 9l7 7 7-7" />,
  "chevron-up": <path d="M5 15l7-7 7 7" />,
  "chevron-left": <path d="M15 5l-7 7 7 7" />,
  "arrow-left": <path d="M19 12H5M11 6l-6 6 6 6" />,
  "arrow-right": <path d="M5 12h14M13 6l6 6-6 6" />,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  external: <path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5" />,
  retry: <path d="M4 4v6h6M20 20v-6h-6M19 9a8 8 0 0 0-13.5-3L4 8M5 15a8 8 0 0 0 13.5 3L20 16" />,
  trash: <path d="M4 7h16M9 7V4h6v3M6.5 7l.8 13h9.4l.8-13M10 11v5M14 11v5" />,
  check: <path d="M4 12.5l5 5L20 6.5" />,
  "check-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12.2l2.7 2.7L16.2 9" />
    </>
  ),
  alert: <path d="M12 3.5L22 21H2zM12 9v5M12 17.5v.5" />,
  "alert-circle": (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7.5v5.2M12 16.5v.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5.2l3.4 2" />
    </>
  ),
  terminal: <path d="M3 5.5h18v13H3zM7 10l2.5 2L7 14M12.5 14H17" />,
  queue: <path d="M4 6h16M4 12h16M4 18h10M2 6h.01M2 12h.01M2 18h.01" />,
  inbox: <path d="M4 5h16v14H4zM4 13h4l2 2h4l2-2h4" />,
  layers: <path d="M12 3l9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5" />,
  git: (
    <>
      <circle cx="6.5" cy="5.5" r="2.5" />
      <circle cx="6.5" cy="18.5" r="2.5" />
      <circle cx="17.5" cy="8.5" r="2.5" />
      <path d="M6.5 8v8M17.5 11v1.5a3.5 3.5 0 0 1-3.5 3.5h-3" />
    </>
  ),
  cpu: (
    <>
      <rect x="6" y="6" width="12" height="12" rx="2" />
      <path d="M9.5 9.5h5v5h-5zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" />
    </>
  ),
  shield: <path d="M12 3l8 3v6c0 4.5-3.2 7.7-8 9-4.8-1.3-8-4.5-8-9V6zM8.5 12l2.5 2.5 4.5-5" />,
  stop: <rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor" stroke="none" />,
  question: (
    <>
      <circle cx="12" cy="12" r="9" strokeWidth={1.8} />
      <path d="M9.3 9.3a3 3 0 0 1 5.7 1.2c0 2-3 2-3 3.7" strokeWidth={1.8} />
      <path d="M12 17.3v.01" strokeWidth={2.4} />
    </>
  ),
  edit: <path d="M4 20h4l10-10-4-4L4 16zM14 6l4 4" />,
  scan: <path d="M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4M8 12h8" />,
  "arrow-up": <path d="M12 20V4M6 10l6-6 6 6" />,
  "arrow-down": <path d="M12 4v16M6 14l6 6 6-6" />,
  spark: <path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2zM19 3v3M17.5 4.5h3" />,
  bolt: <path d="M13 2L4 14h6l-1 8 9-12h-6z" />,
  link: <path d="M10 13a5 5 0 0 0 7.5.5l2-2a5 5 0 0 0-7-7l-1.2 1.2M14 11a5 5 0 0 0-7.5-.5l-2 2a5 5 0 0 0 7 7l1.2-1.2" />,
  loader: <path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3" />,
  dot: <circle cx="12" cy="12" r="4" fill="currentColor" stroke="none" />,
  sun: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4" />
    </>
  ),
  moon: <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5 8.5 8.5 0 1 0 20.5 14.5z" />,
  palette: (
    <>
      <path d="M12 3a9 9 0 0 0 0 18h1.2a2.2 2.2 0 0 0 0-4.4H12a2 2 0 0 1 0-4h2.5A5.5 5.5 0 0 0 20 7.1 5.8 5.8 0 0 0 14.5 3z" />
      <circle cx="8" cy="9" r="1" fill="currentColor" stroke="none" />
      <circle cx="12" cy="7" r="1" fill="currentColor" stroke="none" />
      <circle cx="16" cy="9" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  filter: <path d="M4 6h16l-6 7v5l-4 2v-7z" />,
  "more-vert": (
    <>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none" />
    </>
  ),
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  message: <path d="M4 5h16v11H9l-5 4zM8 9h8M8 12h5" />,
  fork: (
    <>
      <circle cx="6.5" cy="5.5" r="2.5" />
      <circle cx="17.5" cy="5.5" r="2.5" />
      <circle cx="12" cy="18.5" r="2.5" />
      <path d="M6.5 8v2a4 4 0 0 0 4 4h1M17.5 8v2a4 4 0 0 1-4 4h-1" />
    </>
  ),
  paperclip: (
    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.2a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  ),
  minimize: <path d="M5 12h14" strokeWidth={1.8} />,
  maximize: <rect x="6.5" y="6.5" width="11" height="11" strokeWidth={1.3} />,
  restore: (
    <>
      <rect x="9" y="9" width="9" height="9" strokeWidth={1.3} />
      <path d="M6 15V6h9" strokeWidth={1.3} />
    </>
  ),
  download: <path d="M12 3v11M7.5 9.5L12 14l4.5-4.5M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />,
  book: (
    <path d="M4 5h5a3 3 0 0 1 3 3v11a2.5 2.5 0 0 0-2.5-2.5H4zM20 5h-5a3 3 0 0 0-3 3v11a2.5 2.5 0 0 1 2.5-2.5H20z" />
  ),
  chart: <path d="M4 4v16h16M8.5 16v-4M12.5 16V8M16.5 16v-6" />,
  search: (
    <>
      <circle cx="11" cy="11" r="8" />
      <path d="M21 21l-4.35-4.35" />
    </>
  ),
}

export function Icon({ name, size = 16, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {paths[name]}
    </svg>
  )
}
