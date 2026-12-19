import {
  formatDuration,
  formatPercentage,
  formatResolution,
  formatTimestamp,
} from '../utils/formatters.js';
import { EyeIcon, TrashIcon } from './Icons.jsx';

/**
 * SaaS-style paginated history data table with right-aligned actions.
 * @param {{
 *   items: Array<{
 *     id: string;
 *     createdAt: string;
 *     motionScore: number;
 *     duration: number;
 *     framesAnalyzed: number;
 *     resolution: { width: number; height: number };
 *   }>;
 *   pagination: {
 *     page: number;
 *     limit: number;
 *     totalItems: number;
 *     totalPages: number;
 *     hasNextPage: boolean;
 *     hasPrevPage: boolean;
 *   };
 *   selectedId?: string | null;
 *   onSelectRecord: (id: string) => void;
 *   onRequestDelete: (record: { id: string; createdAt: string; motionScore: number }) => void;
 *   onPageChange: (nextPage: number) => void;
 * }} props
 */
export default function HistoryTable({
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
              <th scope="col">Created Date</th>
              <th scope="col">Motion Score</th>
              <th scope="col">Duration</th>
              <th scope="col">Frames</th>
              <th scope="col">Resolution</th>
              <th scope="col" className="text-right">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {items.map((item) => {
              const isSelected = selectedId === item.id;
              return (
                <tr key={item.id} className={isSelected ? 'row-selected' : undefined}>
                  <td data-label="Created Date">{formatTimestamp(item.createdAt)}</td>
                  <td data-label="Motion Score">
                    <span className="score-badge">{formatPercentage(item.motionScore)}</span>
                  </td>
                  <td data-label="Duration">{formatDuration(item.duration)}</td>
                  <td data-label="Frames">{item.framesAnalyzed}</td>
                  <td data-label="Resolution">{formatResolution(item.resolution)}</td>
                  <td data-label="Actions" className="text-right">
                    <div className="table-actions">
                      <button
                        type="button"
                        className={`btn btn-sm ${isSelected ? 'btn-primary' : 'btn-secondary'}`}
                        onClick={() => onSelectRecord(item.id)}
                      >
                        <EyeIcon size={14} />
                        <span>{isSelected ? 'Viewing' : 'View Details'}</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => onRequestDelete(item)}
                        aria-label={`Delete analysis from ${formatTimestamp(item.createdAt)}`}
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
          {pagination.totalItems === 1 ? 'total record' : 'total records'}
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
