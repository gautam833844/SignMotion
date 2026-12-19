import { useCallback, useEffect, useRef, useState } from 'react';
import AnalysisStats from '../components/AnalysisStats.jsx';
import DeleteConfirmModal from '../components/DeleteConfirmModal.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import HistoryTable from '../components/HistoryTable.jsx';
import {
  CheckCircleIcon,
  FilmIcon,
  PlusIcon,
  RefreshIcon,
  XIcon,
} from '../components/Icons.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import MotionTimelineChart from '../components/MotionTimelineChart.jsx';
import {
  deleteAnalysisById,
  fetchAnalyses,
  fetchAnalysisById,
} from '../services/api.js';

const PAGE_SIZE = 10;

/**
 * Paginated saved analyses view with record details and confirmation-protected deletion.
 * @param {{ onNavigate?: (pageId: string) => void }} props
 */
export default function HistoryPage({ onNavigate }) {
  const [page, setPage] = useState(1);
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

  const loadHistory = useCallback(async (targetPage, { showLoading = true } = {}) => {
    listAbortRef.current?.abort();
    const controller = new AbortController();
    listAbortRef.current = controller;

    if (showLoading) {
      setListLoading(true);
    }
    setListError(null);

    try {
      const response = await fetchAnalyses({
        page: targetPage,
        limit: PAGE_SIZE,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setItems(response.items);
        setPagination(response.pagination);
      }
    } catch (err) {
      if (!err?.isAborted && !controller.signal.aborted) {
        setListError(err?.message || 'Unable to load analysis history.');
      }
    } finally {
      if (listAbortRef.current === controller) {
        listAbortRef.current = null;
        setListLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory(page, { showLoading: false });
    }, 0);

    return () => {
      clearTimeout(timer);
      listAbortRef.current?.abort();
      detailAbortRef.current?.abort();
    };
  }, [page, loadHistory]);

  const handleSelectRecord = async (id) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setDetailLoading(true);
    setDetailError(null);

    try {
      const detail = await fetchAnalysisById(id, { signal: controller.signal });
      if (!controller.signal.aborted) {
        setSelectedDetail(detail);
      }
    } catch (err) {
      if (!err?.isAborted && !controller.signal.aborted) {
        setDetailError(err?.message || 'Unable to load analysis details.');
      }
    } finally {
      if (detailAbortRef.current === controller) {
        detailAbortRef.current = null;
        setDetailLoading(false);
      }
    }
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
      await deleteAnalysisById(targetId);

      if (selectedDetail?.id === targetId) {
        setSelectedDetail(null);
        setDetailError(null);
      }

      setPendingDelete(null);
      setDeleteFeedback('Analysis record deleted.');

      if (items.length === 1 && page > 1) {
        setListLoading(true);
        setPage((prev) => prev - 1);
      } else {
        await loadHistory(page);
      }
    } catch (err) {
      setListError(err?.message || 'Failed to delete analysis record.');
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="page-stack">
      <div className="history-toolbar">
        <div>
          <h2 className="section-title">Saved Analyses</h2>
          <p className="muted-text tabular-nums">
            {listLoading
              ? 'Loading stored records from MongoDB...'
              : `${pagination.totalItems} ${
                  pagination.totalItems === 1 ? 'record' : 'records'
                } stored · Ordered newest first`}
          </p>
        </div>

        <div className="toolbar-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={listLoading}
            onClick={() => loadHistory(page)}
          >
            <RefreshIcon size={14} />
            <span>Refresh</span>
          </button>
          {onNavigate ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onNavigate('new-analysis')}
            >
              <PlusIcon size={14} />
              <span>New Analysis</span>
            </button>
          ) : null}
        </div>
      </div>

      {deleteFeedback ? (
        <div className="alert-banner alert-banner--success" role="status">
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
          title="History Load Error"
          message={listError}
          onRetry={() => loadHistory(page)}
          onDismiss={() => setListError(null)}
        />
      ) : null}

      {listLoading ? (
        <LoadingIndicator message="Loading saved analysis records..." />
      ) : items.length === 0 ? (
        <div className="card empty-state">
          <div className="empty-icon-tile" aria-hidden="true">
            <FilmIcon size={22} />
          </div>
          <h3 className="card-title">No motion analyses saved yet</h3>
          <p className="muted-text empty-copy">
            Upload a short MP4 or WebM video clip to compute motion statistics and save your first
            record.
          </p>
          {onNavigate ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate('new-analysis')}
            >
              <PlusIcon size={15} />
              <span>New Analysis</span>
            </button>
          ) : null}
        </div>
      ) : (
        <HistoryTable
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

      {detailLoading ? <LoadingIndicator message="Loading full analysis timeline..." /> : null}

      {detailError ? (
        <ErrorMessage
          title="Detail Load Error"
          message={detailError}
          onDismiss={() => setDetailError(null)}
        />
      ) : null}

      {selectedDetail && !detailLoading ? (
        <section className="card detail-panel" aria-label="Selected analysis details">
          <div className="detail-panel-header">
            <div>
              <h3 className="section-title">Analysis Details</h3>
              <p className="muted-text tabular-nums">Record ID: {selectedDetail.id}</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setSelectedDetail(null)}
            >
              <XIcon size={14} />
              <span>Close</span>
            </button>
          </div>

          <div className="detail-panel-body">
            <AnalysisStats analysis={selectedDetail} />
            <MotionTimelineChart timeline={selectedDetail.motionTimeline} />
          </div>
        </section>
      ) : null}

      <DeleteConfirmModal
        record={pendingDelete}
        deleting={deleting}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
