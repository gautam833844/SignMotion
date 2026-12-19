import { useEffect, useRef } from 'react';
import { formatPercentage, formatTimestamp } from '../utils/formatters.js';
import { AlertCircleIcon } from './Icons.jsx';

/**
 * Accessible confirmation dialog for deleting a persisted analysis record.
 * @param {{
 *   record: { id: string; createdAt?: string; motionScore?: number } | null;
 *   deleting?: boolean;
 *   onCancel: () => void;
 *   onConfirm: () => void;
 * }} props
 */
export default function DeleteConfirmModal({
  record,
  title = 'Delete Analysis Record',
  subtitle = 'This action permanently removes the stored metadata.',
  deleting = false,
  onCancel,
  onConfirm,
}) {
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!record) {
      return undefined;
    }

    cancelBtnRef.current?.focus();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !deleting) {
        onCancel();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [record, deleting, onCancel]);

  if (!record) {
    return null;
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!deleting) {
          onCancel();
        }
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-dialog-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <span className="modal-icon-danger" aria-hidden="true">
            <AlertCircleIcon size={18} />
          </span>
          <div>
            <h3 id="delete-dialog-title" className="card-title">
              {title}
            </h3>
            <p className="muted-text">{subtitle}</p>
          </div>
        </div>

        <div className="modal-summary">
          {record.createdAt ? (
            <div className="modal-summary-row">
              <span className="muted-text">Created</span>
              <span>{formatTimestamp(record.createdAt)}</span>
            </div>
          ) : null}
          {Number.isFinite(record.motionScore) ? (
            <div className="modal-summary-row">
              <span className="muted-text">Motion Score</span>
              <span className="tabular-nums">{formatPercentage(record.motionScore)}</span>
            </div>
          ) : null}
          {record.predictedSign || record.recognitionStatus ? (
            <div className="modal-summary-row">
              <span className="muted-text">Prediction</span>
              <span>{record.confirmedText || record.predictedSign || record.recognitionStatus}</span>
            </div>
          ) : null}
        </div>

        <div className="modal-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn-secondary"
            disabled={deleting}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-danger-solid"
            disabled={deleting}
            onClick={onConfirm}
          >
            {deleting ? 'Deleting...' : 'Delete Record'}
          </button>
        </div>
      </div>
    </div>
  );
}
