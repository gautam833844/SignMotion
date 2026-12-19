import {
  formatDuration,
  formatProcessingDuration,
  formatRatioPercent,
  formatRecognitionStatusLabel,
  formatTimestamp,
} from '../utils/formatters.js';
import { EyeIcon, TrashIcon } from './Icons.jsx';

/**
 * Clean, aligned, paginated recognition history table with responsive mobile cards.
 * @param {{
 *   items: Array<Record<string, any>>;
 *   pagination: {
 *     page: number;
 *     totalItems: number;
 *     totalPages: number;
 *     hasNextPage: boolean;
 *     hasPrevPage: boolean;
 *   };
 *   selectedId?: string | null;
 *   onSelectRecord: (id: string) => void;
 *   onRequestDelete: (record: Record<string, any>) => void;
 *   onPageChange: (nextPage: number) => void;
 * }} props
 */
export default function RecognitionHistoryTable({
  items,
  pagination,
  selectedId,
  onSelectRecord,
  onRequestDelete,
  onPageChange,
}) {
  return (
    <div className="card table-card">
      <div className="table-wrap">
        <table className="data-table history-table">
          <thead>
            <tr>
              <th scope="col">Predicted Sign</th>
              <th scope="col">Confirmed Text</th>
              <th scope="col" title="Uncalibrated softmax model score, not accuracy">
                Model Score (Uncalibrated)
              </th>
              <th scope="col">Status</th>
              <th scope="col">Clip / Time</th>
              <th scope="col">Date</th>
              <th scope="col" className="text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const isSelected = selectedId === item.id;
              const statusTone =
                item.recognitionStatus === 'recognized'
                  ? 'badge--ok'
                  : item.recognitionStatus === 'uncertain'
                    ? 'badge--warn'
                    : 'badge--error';

              return (
                <tr key={item.id} className={isSelected ? 'row-selected' : undefined}>
                  <td data-label="Predicted Sign">
                    <span className={item.predictedSign ? 'cell-strong' : 'muted-text'}>
                      {item.predictedSign || 'No prediction'}
                    </span>
                  </td>
                  <td data-label="Confirmed Text">
                    {item.confirmedText ? (
                      <span className="badge badge--accent" title={item.confirmedText}>
                        {item.confirmedText}
                      </span>
                    ) : (
                      <span className="muted-text">Unconfirmed</span>
                    )}
                  </td>
                  <td data-label="Model Score" className="tabular-nums">
                    {Number.isFinite(item.predictionScore) ? (
                      <span className="score-badge">
                        {formatRatioPercent(item.predictionScore)}
                      </span>
                    ) : (
                      <span className="muted-text">—</span>
                    )}
                  </td>
                  <td data-label="Status">
                    <span className={`badge ${statusTone}`}>
                      {formatRecognitionStatusLabel(item.recognitionStatus)}
                    </span>
                  </td>
                  <td data-label="Clip / Time" className="tabular-nums">
                    <span className="muted-text">
                      {item.trimApplied && Number.isFinite(item.analyzedDurationSeconds)
                        ? `${formatDuration(item.analyzedDurationSeconds)} (trim)`
                        : formatDuration(item.durationSeconds)}{' '}
                      · {formatProcessingDuration(item.processingTimeMs)}
                    </span>
                  </td>
                  <td data-label="Date" className="muted-text">
                    {formatTimestamp(item.createdAt)}
                  </td>
                  <td data-label="Actions" className="text-right">
                    <div className="table-actions">
                      <button
                        type="button"
                        className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => onSelectRecord(item.id)}
                      >
                        <EyeIcon size={14} />
                        <span>{isSelected ? 'Viewing' : 'View Report'}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onRequestDelete(item)}
                        aria-label={`Delete recognition record ${item.confirmedText || item.predictedSign || item.id}`}
                      >
                        <TrashIcon size={14} />
                        <span>Delete</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="pagination-bar">
        <p className="muted-text tabular-nums">
          Page {pagination.page} of {Math.max(pagination.totalPages, 1)} · {pagination.totalItems}{' '}
          {pagination.totalItems === 1 ? 'matching record' : 'matching records'}
        </p>
        <div className="pagination-controls">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!pagination.hasPrevPage}
            onClick={() => onPageChange(pagination.page - 1)}
          >
            Previous
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!pagination.hasNextPage}
            onClick={() => onPageChange(pagination.page + 1)}
          >
            Next
          </button>
        </div>
      </div>
    </div>
  );
}
