/**
 * Clean loading state indicator without fabricated progress percentages.
 * @param {{ message?: string; detail?: string }} props
 */
export default function LoadingIndicator({
  message = 'Processing request...',
  detail = '',
}) {
  return (
    <div className="loading-panel" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <div className="loading-copy">
        <p className="loading-title">{message}</p>
        {detail ? <p className="muted-text">{detail}</p> : null}
      </div>
    </div>
  );
}
