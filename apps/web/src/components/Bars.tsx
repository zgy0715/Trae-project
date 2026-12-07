interface ErrorBarProps {
  message: string | null;
  onDismiss?: () => void;
}

export function ErrorBar({ message, onDismiss }: ErrorBarProps) {
  if (!message) {
    return null;
  }
  return (
    <div className="error-bar" role="alert">
      <span>{message}</span>
      {onDismiss && (
        <button
          type="button"
          className="error-bar-close"
          onClick={onDismiss}
          aria-label="关闭提示"
        >
          ×
        </button>
      )}
    </div>
  );
}

interface NoticeBarProps {
  message: string | null;
}

export function NoticeBar({ message }: NoticeBarProps) {
  if (!message) {
    return null;
  }
  return (
    <div className="notice-bar" role="status">
      {message}
    </div>
  );
}
