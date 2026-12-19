import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchHealthStatus,
  fetchReadinessStatus,
  fetchRecognitionStatus,
} from '../services/api.js';
import { RefreshIcon } from './Icons.jsx';

/**
 * Compact sidebar indicator reporting Express backend, MongoDB, and ISL recognition worker status.
 * @param {{ onStatusChange?: (status: Record<string, any>) => void }} [props]
 */
export default function BackendStatusIndicator({ onStatusChange }) {
  const [status, setStatus] = useState({
    loading: true,
    apiOnline: false,
    dbReady: false,
    dbState: 'unknown',
    engineReady: false,
    engineState: 'unknown',
    activeJobs: 0,
    queuedJobs: 0,
    maxQueueSize: 5,
    timeoutMs: 120_000,
    enabled: true,
  });
  const controllerRef = useRef(null);

  const runStatusCheck = useCallback(
    async ({ showLoading = true } = {}) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      if (showLoading) {
        setStatus((prev) => ({ ...prev, loading: true }));
      }

      try {
        const [health, readiness, recognition] = await Promise.all([
          fetchHealthStatus({ signal: controller.signal }),
          fetchReadinessStatus({ signal: controller.signal }),
          fetchRecognitionStatus({ signal: controller.signal }).catch(() => null),
        ]);

        if (controller.signal.aborted) {
          return;
        }

        const nextStatus = {
          loading: false,
          apiOnline: health?.status === 'success',
          dbReady: readiness?.httpStatus === 200 && readiness?.database === 'connected',
          dbState: readiness?.database || 'unknown',
          engineReady: Boolean(recognition?.ready),
          engineState: recognition?.state || 'unavailable',
          activeJobs: recognition?.activeJobs ?? 0,
          queuedJobs: recognition?.queuedJobs ?? 0,
          maxQueueSize: recognition?.maxQueueSize ?? 5,
          timeoutMs: recognition?.timeoutMs ?? 120_000,
          enabled: recognition?.enabled ?? false,
        };

        setStatus(nextStatus);
        onStatusChange?.(nextStatus);
      } catch (err) {
        if (err?.isAborted || controller.signal.aborted) {
          return;
        }
        const offlineStatus = {
          loading: false,
          apiOnline: false,
          dbReady: false,
          dbState: 'unreachable',
          engineReady: false,
          engineState: 'offline',
          activeJobs: 0,
          queuedJobs: 0,
          maxQueueSize: 5,
          timeoutMs: 120_000,
          enabled: false,
        };
        setStatus(offlineStatus);
        onStatusChange?.(offlineStatus);
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
        }
      }
    },
    [onStatusChange]
  );

  useEffect(() => {
    const initialTimer = setTimeout(() => {
      void runStatusCheck({ showLoading: false });
    }, 0);

    const intervalId = setInterval(() => {
      void runStatusCheck({ showLoading: false });
    }, 20_000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(intervalId);
      controllerRef.current?.abort();
    };
  }, [runStatusCheck]);

  const allReady = status.apiOnline && status.dbReady && status.engineReady;

  const dotVariant = status.loading
    ? 'status-dot--pending'
    : allReady
      ? 'status-dot--ok'
      : status.apiOnline
        ? 'status-dot--warn'
        : 'status-dot--error';

  const headline = status.loading
    ? 'Checking services...'
    : allReady
      ? 'All Services Ready'
      : status.apiOnline
        ? 'Partial Readiness'
        : 'Backend Offline';

  const engineLabel =
    status.engineState === 'busy'
      ? `Busy (queue ${status.queuedJobs}/${status.maxQueueSize})`
      : status.engineState === 'ready'
        ? 'Ready (ISL)'
        : status.engineState;

  return (
    <div className="status-widget status-widget--expanded" aria-live="polite">
      <div className="status-widget-top">
        <div className="status-widget-info">
          <span className={`status-dot ${dotVariant}`} aria-hidden="true" />
          <span className="status-widget-label">{headline}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          onClick={() => void runStatusCheck({ showLoading: true })}
          disabled={status.loading}
          aria-label="Refresh backend, recognition engine, and database status"
          title="Refresh status"
        >
          <RefreshIcon size={13} />
        </button>
      </div>

      <dl className="status-meta-list tabular-nums">
        <div className="status-meta-row">
          <dt>API</dt>
          <dd>{status.apiOnline ? 'Online' : 'Offline'}</dd>
        </div>
        <div className="status-meta-row">
          <dt>Database</dt>
          <dd>{status.dbReady ? 'Connected' : status.dbState}</dd>
        </div>
        <div className="status-meta-row">
          <dt>SL-GCN</dt>
          <dd>{engineLabel}</dd>
        </div>
      </dl>
    </div>
  );
}
