import { CloseIcon } from "./icons";

interface BannerProps {
  message: string | null;
  onDismiss?: () => void;
}

export function ErrorBar({ message, onDismiss }: BannerProps) {
  if (!message) {
    return null;
  }
  return (
    <div className="banner is-error" role="alert">
      <span className="banner-text">{message}</span>
      {onDismiss && (
        <button type="button" className="banner-close" onClick={onDismiss} aria-label="关闭提示">
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

export function NoticeBar({ message, onDismiss }: BannerProps) {
  if (!message) {
    return null;
  }
  return (
    <div className="banner is-notice" role="status">
      <span className="banner-text">{message}</span>
      {onDismiss && (
        <button type="button" className="banner-close" onClick={onDismiss} aria-label="关闭提示">
          <CloseIcon />
        </button>
      )}
    </div>
  );
}
