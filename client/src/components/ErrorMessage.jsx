import { AlertCircleIcon, RefreshIcon, XIcon } from './Icons.jsx';

/**
 * Accessible alert banner for validation and API errors.
 * @param {{ title?: string; message: string; onDismiss?: () => void; onRetry?: () => void }} props
 */
export default function ErrorMessage({
  title = 'Request Error',
  message,
  onDismiss,
  onRetry,
}) {
  if (!message) {
    return null;
  }

  return (
    <div className="alert-banner alert-banner--error" role="alert">
      <div className="alert-content">
        <span className="alert-icon alert-icon--error">
          <AlertCircleIcon size={17} />
        </span>
        <div>
          <strong className="alert-title">{title}</strong>
          <p className="alert-message">{message}</p>
        </div>
      </div>
      <div className="alert-actions">
        {onRetry ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>
            <RefreshIcon size={13} />
            <span>Retry</span>
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            className="icon-btn"
            onClick={onDismiss}
            aria-label="Dismiss error message"
          >
            <XIcon size={15} />
          </button>
        ) : null}
      </div>
    </div>
  );
}
