import type { ReactNode } from "react";

interface IconProps {
  className?: string;
}

/** 20px 线性图标，统一 stroke 1.6，避免图标风格不齐。 */
function base(path: ReactNode, className?: string) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className ? `icon ${className}` : "icon"}
    >
      {path}
    </svg>
  );
}

export function VideoIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="2.5" y="4.5" width="15" height="11" rx="2.5" />
      <path d="M8.2 8.4v3.2l3-1.6z" fill="currentColor" stroke="none" />
    </>,
    className,
  );
}

export function LibraryIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M4 3.5v13M8 3.5v13" />
      <path d="M11.4 4.2l4.6 1.2-3.4 12.2-4.6-1.2z" />
    </>,
    className,
  );
}

export function SettingsIcon({ className }: IconProps) {
  return base(
    <>
      <circle cx="10" cy="10" r="2.6" />
      <path d="M10 2.8v2M10 15.2v2M2.8 10h2M15.2 10h2M4.9 4.9l1.4 1.4M13.7 13.7l1.4 1.4M15.1 4.9l-1.4 1.4M6.3 13.7L4.9 15.1" />
    </>,
    className,
  );
}

export function SearchIcon({ className }: IconProps) {
  return base(
    <>
      <circle cx="8.6" cy="8.6" r="5.1" />
      <path d="M12.4 12.4l3.4 3.4" />
    </>,
    className,
  );
}

export function LogoutIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M8 3.6H4.6a1.4 1.4 0 00-1.4 1.4v10a1.4 1.4 0 001.4 1.4H8" />
      <path d="M12.4 6.6L16 10l-3.6 3.4M16 10H7.6" />
    </>,
    className,
  );
}

export function CloseIcon({ className }: IconProps) {
  return base(<path d="M5 5l10 10M15 5l-10 10" />, className);
}

export function PlusIcon({ className }: IconProps) {
  return base(<path d="M10 4v12M4 10h12" />, className);
}

export function ArrowIcon({ className }: IconProps) {
  return base(<path d="M4 10h12M11.6 5.6L16 10l-4.4 4.4" />, className);
}

export function PlayIcon({ className }: IconProps) {
  return base(<path d="M7.6 5.2v9.6l7.8-4.8z" fill="currentColor" stroke="none" />, className);
}

export function TimelineIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M3.2 6.4h8.2M3.2 10h5.6M3.2 13.6h10.4" />
      <circle cx="15.6" cy="6.4" r="1.4" />
    </>,
    className,
  );
}

export function CardIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="3" y="4.4" width="14" height="11.2" rx="2" />
      <path d="M6.2 8h5.2M6.2 11.4h7.6" />
    </>,
    className,
  );
}

export function GraphIcon({ className }: IconProps) {
  return base(
    <>
      <circle cx="10" cy="4.6" r="1.7" />
      <circle cx="4.6" cy="14.6" r="1.7" />
      <circle cx="15.4" cy="14.6" r="1.7" />
      <path d="M8.8 6.1L5.8 12.9M11.2 6.1l3 6.8M6.3 14.6h7.4" />
    </>,
    className,
  );
}

export function ChatIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M3.2 9.4c0-2.9 2.6-5.2 6-5.2s6 2.3 6 5.2-2.6 5.2-6 5.2c-.7 0-1.3-.1-1.9-.3l-3.3 1.3 1-2.6a5 5 0 01-1.8-3.6z" />
      <path d="M7.4 9.6h.1M10 9.6h.1M12.6 9.6h.1" />
    </>,
    className,
  );
}

export function ChevronIcon({ className }: IconProps) {
  return base(<path d="M7.6 5.4L12.6 10l-5 4.6" />, className);
}

export function ToolIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M12.6 3.4a4.6 4.6 0 00-4 6.5L3.6 14.9a1.9 1.9 0 002.7 2.7l5-5a4.6 4.6 0 006.5-4l-2.6 2.6-2.7-.7-.7-2.7z" />
    </>,
    className,
  );
}

export function LightIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M10 2.8a5 5 0 00-3 9v1.6h6V11.8a5 5 0 00-3-9z" />
      <path d="M8 16.4h4M8.8 18h2.4" />
    </>,
    className,
  );
}

export function EyeIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M2.2 10S5 5.2 10 5.2 17.8 10 17.8 10 15 14.8 10 14.8 2.2 10 2.2 10z" />
      <circle cx="10" cy="10" r="2.3" />
    </>,
    className,
  );
}

export function EyeOffIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M2.2 10S5 5.2 10 5.2 17.8 10 17.8 10 15 14.8 10 14.8 2.2 10 2.2 10z" />
      <circle cx="10" cy="10" r="2.3" />
      <path d="M3.2 3.2l13.6 13.6" />
    </>,
    className,
  );
}

export function CheckIcon({ className }: IconProps) {
  return base(<path d="M4.4 10.6l3.6 3.6 7.6-8" />, className);
}

export function SparkIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M10 2.6l1.7 4.5 4.5 1.7-4.5 1.7L10 15l-1.7-4.5-4.5-1.7 4.5-1.7z" />
      <path d="M15.6 13.4l.7 1.9 1.9.7-1.9.7-.7 1.9-.7-1.9-1.9-.7 1.9-.7z" />
    </>,
    className,
  );
}

export function DownloadIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M10 3.4v8.4M6.6 8.6L10 12l3.4-3.4" />
      <path d="M4 14.6v1a1.4 1.4 0 001.4 1.4h9.2a1.4 1.4 0 001.4-1.4v-1" />
    </>,
    className,
  );
}

export function ExternalIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M11.4 3.6h5v5" />
      <path d="M16.4 3.6L9.2 10.8" />
      <path d="M14.6 11.4v4a1.4 1.4 0 01-1.4 1.4H4.6a1.4 1.4 0 01-1.4-1.4V6.8a1.4 1.4 0 011.4-1.4h4" />
    </>,
    className,
  );
}

export function RefreshIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M16.2 10a6.2 6.2 0 11-1.9-4.5" />
      <path d="M16.4 3.4v3.4H13" />
    </>,
    className,
  );
}

export function TrashIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M4.4 5.6h11.2M8.2 5.6V4.2a.8.8 0 01.8-.8h2a.8.8 0 01.8.8v1.4" />
      <path d="M5.8 5.6l.7 9.6a1.2 1.2 0 001.2 1.1h4.6a1.2 1.2 0 001.2-1.1l.7-9.6" />
    </>,
    className,
  );
}

export function EditIcon({ className }: IconProps) {
  return base(
    <>
      <path d="M13.2 3.8l3 3-8 8-3.6.6.6-3.6z" />
      <path d="M11.6 5.4l3 3" />
    </>,
    className,
  );
}

export function StarIcon({ filled, className }: IconProps & { filled: boolean }) {
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden="true"
      fill={filled ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
      className={className ? `icon ${className}` : "icon"}
    >
      <path d="M10 2.9l2.1 4.4 4.8.6-3.5 3.4.9 4.8L10 13.8l-4.3 2.3.9-4.8L3.1 7.9l4.8-.6z" />
    </svg>
  );
}

/** 证据栏开关：右侧一栏的示意图。 */
export function PanelIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" />
      <path d="M12.6 4v12" />
    </>,
    className,
  );
}

/** 阅读宽度：正文行的示意，用于舒适/宽屏切换。 */
export function ReadingIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" />
      <path d="M5.6 8h8.8M5.6 11h8.8M5.6 13.6h5.2" />
    </>,
    className,
  );
}

/** 侧栏展开/收起：左侧一栏的示意。 */
export function SidebarIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" />
      <path d="M7.6 4v12" />
    </>,
    className,
  );
}

/** 上下文栏开关：左侧一栏里带列表条目，和侧栏图标区分开。 */
export function ContextIcon({ className }: IconProps) {
  return base(
    <>
      <rect x="2.5" y="4" width="15" height="12" rx="2.5" />
      <path d="M8.4 4v12" />
      <path d="M4.6 7.6h1.8M4.6 10h1.8M4.6 12.4h1.8" />
    </>,
    className,
  );
}

/** 首页：工作台入口。 */
export function HomeIcon({ className }: IconProps) {
  return base(
    <path d="M3.4 9.6L10 4l6.6 5.6M5.2 8.6V16a.8.8 0 00.8.8h2.4v-4.2h3.2v4.2H14a.8.8 0 00.8-.8V8.6" />,
    className,
  );
}
