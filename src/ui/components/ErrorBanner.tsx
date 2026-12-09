interface ErrorBannerProps {
  message: string | null | undefined;
  onDismiss?: () => void;
}

export function ErrorBanner({ message, onDismiss }: ErrorBannerProps) {
  if (!message) return null;
  return (
    <div className="kg-error-banner">
      <span>{message}</span>
      {onDismiss && (
        <button type="button" className="kg-btn kg-btn-sm" onClick={onDismiss}>
          Dismiss
        </button>
      )}
    </div>
  );
}
