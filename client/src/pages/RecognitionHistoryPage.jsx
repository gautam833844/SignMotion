import { useCallback, useEffect, useRef, useState } from 'react';
import DeleteConfirmModal from '../components/DeleteConfirmModal.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import { useRecognitionSession } from '../context/useRecognitionSession.js';
import {
  CheckCircleIcon,
  HandSignIcon,
  PlusIcon,
  RefreshIcon,
  SearchIcon,
  XIcon,
} from '../components/Icons.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import RecognitionHistoryTable from '../components/RecognitionHistoryTable.jsx';
import RecognitionResultsPanel from '../components/RecognitionResultsPanel.jsx';
import {
  deleteRecognitionById,
  fetchRecognitionById,
  fetchRecognitionRecords,
} from '../services/api.js';

const PAGE_SIZE = 10;

const STATUS_FILTER_OPTIONS = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'recognized', label: 'Predicted' },
  { value: 'uncertain', label: 'Uncertain' },
  { value: 'no_person_detected', label: 'No Person Detected' },
  { value: 'insufficient_hand_coverage', label: 'Insufficient Hands' },
  { value: 'insufficient_pose_coverage', label: 'Insufficient Pose' },
  { value: 'insufficient_usable_frames', label: 'Insufficient Frames' },
  { value: 'degenerate_skeleton', label: 'Unusable Skeleton' },
];

/**
 * Paginated saved recognition history with complete-collection MongoDB search/status filtering,
 * printable/text/JSON reports, and accessible deletion confirmation.
 *
 * @param {{
 *   preferences?: Record<string, any>;
 *   onNavigate?: (pageId: string) => void;
 * }} props
 */
export default function RecognitionHistoryPage({ preferences, onNavigate }) {
  const { historyRefreshToken } = useRecognitionSession();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState({
    page: 1,
    limit: PAGE_SIZE,
    totalItems: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPrevPage: false,
  });
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState(null);

  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState(null);

  const [pendingDelete, setPendingDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteFeedback, setDeleteFeedback] = useState('');

  const listAbortRef = useRef(null);
  const detailAbortRef = useRef(null);

  // Debounce live search across the full backend database.
  useEffect(() => {
    const timer = setTimeout(() => {
      setAppliedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadHistory = useCallback(
    async (targetPage, targetSearch, targetStatus, { showLoading = true } = {}) => {
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;

      if (showLoading) {
        setListLoading(true);
      }
      setListError(null);

      try {
        const response = await fetchRecognitionRecords({
          page: targetPage,
          limit: PAGE_SIZE,
          search: targetSearch,
          status: targetStatus,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setItems(response.items);
          setPagination(response.pagination);
        }
      } catch (err) {
        if (!err?.isAborted && !controller.signal.aborted) {
          setListError(err?.message || 'Unable to load recognition history.');
        }
      } finally {
        if (listAbortRef.current === controller) {
          listAbortRef.current = null;
          setListLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory(page, appliedSearch, statusFilter, { showLoading: false });
    }, 0);

    return () => {
      clearTimeout(timer);
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [page, appliedSearch, statusFilter, historyRefreshToken, loadHistory]);

  const handleSelectRecord = async (id) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setDetailLoading(true);
    setDetailError(null);

    try {
      const detail = await fetchRecognitionById(id, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setSelectedDetail(detail);
      }
    } catch (err) {
      if (!err?.isAborted && !controller.signal.aborted) {
        setDetailError(err?.message || 'Unable to load recognition report.');
      }
    } finally {
      if (detailAbortRef.current === controller) {
        detailAbortRef.current = null;
        setDetailLoading(false);
      }
    }
  };

  const handleDetailUpdated = (updatedRecord) => {
    setSelectedDetail(updatedRecord);
    setItems((prev) =>
      prev.map((row) =>
        row.id === updatedRecord.id
          ? {
              ...row,
              confirmedText: updatedRecord.confirmedText,
              confirmationSource: updatedRecord.confirmationSource,
              confirmedAt: updatedRecord.confirmedAt,
            }
          : row
      )
    );
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deleting) {
      return;
    }

    setDeleting(true);
    setDeleteFeedback('');
    setListError(null);

    try {
      const targetId = pendingDelete.id;
      await deleteRecognitionById(targetId);

      if (selectedDetail?.id === targetId) {
        setSelectedDetail(null);
        setDetailError(null);
      }

      setPendingDelete(null);
      setDeleteFeedback('Recognition record deleted.');

      if (items.length === 1 && page > 1) {
        setListLoading(true);
        setPage((prev) => prev - 1);
      } else {
        await loadHistory(page, appliedSearch, statusFilter);
      }
    } catch (err) {
      setListError(err?.message || 'Failed to delete recognition record.');
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  const hasActiveFilters = Boolean(appliedSearch) || statusFilter !== 'ALL';

  return (
    <div className="page-stack">
      <div className="history-toolbar no-print">
        <div>
          <h2 className="section-title">Saved Recognition History</h2>
          <p className="muted-text tabular-nums">
            {listLoading
              ? 'Searching stored recognition records...'
              : `${pagination.totalItems} ${
                  pagination.totalItems === 1 ? 'record' : 'records'
                } · Model scores reflect uncalibrated rank, not verified accuracy`}
          </p>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={listLoading}
            onClick={() => void loadHistory(page, appliedSearch, statusFilter)}
          >
            <RefreshIcon size={14} />
            <span>Refresh</span>
          </button>
          {onNavigate ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate('recognition')}
            >
              <PlusIcon size={14} />
              <span>Recognize Sign</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Complete-history server-side filter bar */}
      <section className="card history-filter-card no-print" aria-label="Filter recognition history">
        <div className="history-filter-grid">
          <div className="search-input-wrap">
            <SearchIcon size={15} />
            <label htmlFor="history-search-input" className="sr-only">
              Search by predicted or confirmed text
            </label>
            <input
              id="history-search-input"
              type="search"
              className="text-input text-input--search"
              placeholder="Search predicted or confirmed text across all history..."
              maxLength={100}
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
            />
          </div>

          <div className="form-field">
            <label htmlFor="history-status-filter" className="sr-only">
              Filter by recognition status
            </label>
            <select
              id="history-status-filter"
              className="select-input"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value);
                setPage(1);
              }}
            >
              {STATUS_FILTER_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {hasActiveFilters ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setSearchInput('');
                setAppliedSearch('');
                setStatusFilter('ALL');
                setPage(1);
              }}
            >
              Clear Filters
            </button>
          ) : null}
        </div>
      </section>

      {deleteFeedback ? (
        <div className="alert-banner alert-banner--success no-print" role="status">
          <div className="alert-content">
            <span className="alert-icon alert-icon--success">
              <CheckCircleIcon size={17} />
            </span>
            <p className="alert-message">{deleteFeedback}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setDeleteFeedback('')}
            aria-label="Dismiss notification"
          >
            <XIcon size={15} />
          </button>
        </div>
      ) : null}

      {listError ? (
        <ErrorMessage
          title="Recognition History Error"
          message={listError}
          onRetry={() => void loadHistory(page, appliedSearch, statusFilter)}
          onDismiss={() => setListError(null)}
        />
      ) : null}

      <div className="no-print">
        {listLoading ? (
          <LoadingIndicator message="Loading recognition history from MongoDB..." />
        ) : items.length === 0 ? (
          <div className="card empty-state">
            <div className="empty-icon-tile" aria-hidden="true">
              <HandSignIcon size={22} />
            </div>
            <h3 className="card-title">
              {hasActiveFilters ? 'No matching recognition records' : 'No sign recognition reports yet'}
            </h3>
            <p className="muted-text empty-copy">
              {hasActiveFilters
                ? 'Try clearing or adjusting your search query and status filter.'
                : 'Upload an Indian Sign Language clip on the Sign Language to Text page to create your first report.'}
            </p>
            {hasActiveFilters ? (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  setSearchInput('');
                  setAppliedSearch('');
                  setStatusFilter('ALL');
                  setPage(1);
                }}
              >
                Reset Filters
              </button>
            ) : onNavigate ? (
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onNavigate('recognition')}
              >
                <PlusIcon size={15} />
                <span>Recognize Sign</span>
              </button>
            ) : null}
          </div>
        ) : (
          <RecognitionHistoryTable
            items={items}
            pagination={pagination}
            selectedId={selectedDetail?.id}
            onSelectRecord={handleSelectRecord}
            onRequestDelete={(record) => setPendingDelete(record)}
            onPageChange={(nextPage) => {
              setListLoading(true);
              setPage(nextPage);
            }}
          />
        )}
      </div>

      {detailLoading ? (
        <LoadingIndicator message="Loading complete recognition report..." />
      ) : null}

      {detailError ? (
        <ErrorMessage
          title="Report Load Error"
          message={detailError}
          onDismiss={() => setDetailError(null)}
        />
      ) : null}

      {selectedDetail && !detailLoading ? (
        <section className="report-detail-section" aria-label="Selected recognition report">
          <div className="detail-panel-header no-print">
            <div>
              <h3 className="card-title">Recognition Report</h3>
              <p className="muted-text">
                Record ID: <span className="mono-id">{selectedDetail.id}</span>
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSelectedDetail(null)}
            >
              <XIcon size={14} />
              <span>Close Report</span>
            </button>
          </div>

          <RecognitionResultsPanel
            record={selectedDetail}
            preferences={preferences}
            collapsibleDetails={false}
            onRecordUpdated={handleDetailUpdated}
          />
        </section>
      ) : null}

      <DeleteConfirmModal
        record={pendingDelete}
        title="Delete Recognition Report"
        subtitle="This permanently removes the stored recognition report and confirmed text."
        deleting={deleting}
        onCancel={() => {
          if (!deleting) {
            setPendingDelete(null);
          }
        }}
        onConfirm={() => void handleConfirmDelete()}
      />
    </div>
  );
}
