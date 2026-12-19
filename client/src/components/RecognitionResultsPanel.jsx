import { useState } from 'react';
import {
  buildPlainTextReport,
  buildSafeRecognitionReport,
  formatDuration,
  formatFileSize,
  formatProcessingDuration,
  formatRatioPercent,
  formatResolution,
  formatTimestamp,
  ratioToPercentNumber,
} from '../utils/formatters.js';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  DownloadIcon,
  FileTextIcon,
  PrinterIcon,
} from './Icons.jsx';
import RecognizedTextBox from './RecognizedTextBox.jsx';

/**
 * Coverage meter bar using 0-100% scale.
 * @param {{ label: string; ratio: number | null | undefined }} props
 */
function CoverageMeter({ label, ratio }) {
  const pct = ratioToPercentNumber(ratio);
  return (
    <div className="coverage-row">
      <div className="coverage-head">
        <span className="coverage-label">{label}</span>
        <span className="coverage-value tabular-nums">{formatRatioPercent(ratio)}</span>
      </div>
      <div
        className="coverage-track"
        role="progressbar"
        aria-label={label}
        aria-valuenow={Math.round(pct)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div className="coverage-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/**
 * Renders the standalone RecognizedTextBox alongside export/print report actions and
 * technical details (collapsible on the live Sign Language to Text page, expanded in reports).
 *
 * @param {{
 *   record: Record<string, any> | null;
 *   isRecognizing?: boolean;
 *   elapsedMs?: number;
 *   errorMessage?: string | null;
 *   preferences?: Record<string, any>;
 *   collapsibleDetails?: boolean;
 *   onRecordUpdated?: (updatedRecord: Record<string, any>) => void;
 * }} props
 */
export default function RecognitionResultsPanel({
  record,
  isRecognizing = false,
  elapsedMs = 0,
  errorMessage = null,
  preferences = {},
  collapsibleDetails = false,
  onRecordUpdated,
}) {
  const [detailsOpen, setDetailsOpen] = useState(!collapsibleDetails);

  const cov = record?.detectionCoverage || {};
  const meta = record?.videoMetadata || {};
  const timings = record?.stageTimingsMs || {};
  const warnings = Array.isArray(record?.warnings) ? record.warnings : [];

  const handleDownloadBlob = (content, mimeType, filename) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const safeReport = buildSafeRecognitionReport(record);
    if (!safeReport) {
      return;
    }
    handleDownloadBlob(
      JSON.stringify(safeReport, null, 2),
      'application/json',
      `signmotion-report-${safeReport.id || 'record'}.json`
    );
  };

  const handleExportText = () => {
    const txt = buildPlainTextReport(record);
    if (!txt) {
      return;
    }
    handleDownloadBlob(
      txt,
      'text/plain;charset=utf-8',
      `signmotion-report-${record?.id || 'record'}.txt`
    );
  };

  const handlePrintReport = () => {
    setDetailsOpen(true);
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      requestAnimationFrame(() => window.print());
    }
  };

  const showTechnicalSection = Boolean(record && !isRecognizing);

  return (
    <div className="recognition-results-stack">
      <RecognizedTextBox
        key={record?.id || 'empty'}
        record={record}
        isRecognizing={isRecognizing}
        elapsedMs={elapsedMs}
        errorMessage={errorMessage}
        preferences={preferences}
        onRecordUpdated={onRecordUpdated}
      />

      {showTechnicalSection ? (
        <div className="report-toolbar-card card no-print">
          <div className="report-toolbar-row">
            <div className="report-export-actions">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleExportText}
              >
                <FileTextIcon size={14} />
                <span>Download Text (.txt)</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handleExportJson}
              >
                <DownloadIcon size={14} />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={handlePrintReport}
              >
                <PrinterIcon size={14} />
                <span>Print / Save PDF</span>
              </button>
            </div>

            {collapsibleDetails ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-expanded={detailsOpen}
                onClick={() => setDetailsOpen((prev) => !prev)}
              >
                <span>{detailsOpen ? 'Hide Technical Details' : 'Technical Details'}</span>
                <ChevronDownIcon size={14} />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {showTechnicalSection && detailsOpen ? (
        <div className="technical-details-stack">
          <div className="two-col-grid">
            <section className="card" aria-label="Detection coverage">
              <div className="card-header-row">
                <h3 className="card-title">Landmark Detection Coverage</h3>
                <span className="muted-text tabular-nums">
                  {cov.usableFrames ?? 0} usable frames
                </span>
              </div>
              <div className="coverage-stack">
                <CoverageMeter label="Body Pose Coverage" ratio={cov.poseCoverage} />
                <CoverageMeter label="Any Hand Coverage" ratio={cov.anyHandCoverage} />
                <CoverageMeter label="Left Hand Coverage" ratio={cov.leftHandCoverage} />
                <CoverageMeter label="Right Hand Coverage" ratio={cov.rightHandCoverage} />
                <CoverageMeter label="Usable Frame Ratio" ratio={cov.usableFrameRatio} />
              </div>
            </section>

            <section className="card" aria-label="Video and model metadata">
              <h3 className="card-title">Video & Model Metadata</h3>
              <dl className="spec-list tabular-nums">
                <div className="spec-row">
                  <dt>Model Identifier</dt>
                  <dd>{record.model?.identifier || 'AI4Bharat/OpenHands-SL-GCN-INCLUDE-263'}</dd>
                </div>
                <div className="spec-row">
                  <dt>Language & Mode</dt>
                  <dd>
                    {record.model?.numClasses ?? 263} {record.languageScope || 'ISL'} glosses ·{' '}
                    {record.recognitionMode || 'isolated'}
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Original Duration / Size</dt>
                  <dd>
                    {formatDuration(meta.durationSeconds)} · {formatFileSize(meta.fileSizeBytes)}
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Analyzed Span</dt>
                  <dd>
                    {formatDuration(meta.analyzedDurationSeconds ?? meta.durationSeconds)}
                    {meta.trimApplied && meta.trimRange
                      ? ` (Trim ${meta.trimRange.startSeconds}s–${meta.trimRange.endSeconds}s)`
                      : ''}
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Frames Processed</dt>
                  <dd>
                    {record.framesProcessed ?? 0} / {meta.totalFramesDecoded ?? 0} @{' '}
                    {meta.fps ?? '—'} fps
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Resolution</dt>
                  <dd>
                    {formatResolution(meta.originalResolution)} →{' '}
                    {formatResolution(meta.processedResolution)}
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Processing Time</dt>
                  <dd>
                    {formatProcessingDuration(record.processingTimeMs)} (Landmarks{' '}
                    {formatProcessingDuration(timings.landmarkExtractionMs)})
                  </dd>
                </div>
                <div className="spec-row">
                  <dt>Recorded At</dt>
                  <dd>{formatTimestamp(record.createdAt)}</dd>
                </div>
              </dl>
            </section>
          </div>

          <section className="card" aria-label="Model warnings and limitations">
            <div className="card-header-row">
              <h3 className="card-title">Scope & Limitations</h3>
              <AlertCircleIcon size={16} />
            </div>
            <ul className="compact-list">
              {warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </div>
  );
}
