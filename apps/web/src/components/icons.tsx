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

export function ChevronIcon({ className }: IconProps) {
  return base(<path d="M7.6 5.4L12.6 10l-5 4.6" />, className);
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
