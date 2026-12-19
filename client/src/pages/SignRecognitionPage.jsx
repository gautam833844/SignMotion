import { useEffect, useRef } from 'react';
import ErrorMessage from '../components/ErrorMessage.jsx';
import {
  HandSignIcon,
  InfoIcon,
  ScissorsIcon,
} from '../components/Icons.jsx';
import RecognitionResultsPanel from '../components/RecognitionResultsPanel.jsx';
import VideoPreview from '../components/VideoPreview.jsx';
import VideoUpload from '../components/VideoUpload.jsx';
import { useRecognitionSession } from '../context/useRecognitionSession.js';
import { formatDuration, formatProcessingDuration } from '../utils/formatters.js';
import { MAX_VIDEO_DURATION_SECONDS } from '../utils/videoValidation.js';

const LANGUAGE_OPTIONS = [
  { value: 'ISL', label: 'Indian Sign Language (ISL) — 263 glosses' },
  { value: 'ASL', label: 'American Sign Language (ASL) — Unsupported' },
  { value: 'JSL', label: 'Japanese Sign Language (JSL) — Unsupported' },
];

const MODE_OPTIONS = [
  { value: 'isolated', label: 'Isolated Word Sign — Supported' },
  { value: 'continuous', label: 'Continuous Sentence — Unsupported' },
];

/**
 * Primary accessibility-focused Sign Language to Text workspace backed by
 * application-level RecognitionSessionContext so uploads, previews, trim bounds,
 * in-flight recognition, elapsed timers, and results survive internal navigation.
 *
 * @param {{
 *   engineStatus?: Record<string, any> | null;
 *   preferences?: Record<string, any>;
 *   onNavigate?: (pageId: string) => void;
 * }} props
 */
export default function SignRecognitionPage({ engineStatus, preferences, onNavigate }) {
  const {
    selectedFile,
    previewUrl,
    videoDuration,
    selectedAnalysisDuration,
    language,
    mode,
    trimEnabled,
    trimStart,
    trimEnd,
    maxTrimCeiling,
    trimError,
    trimSuggestion,
    isCheckingTrim,
    trimSuggestionDismissed,
    validationError,
    apiError,
    isRecognizing,
    elapsedMs,
    recognitionRecord,
    selectFile,
    handleDurationDetected,
    clearSelection,
    setLanguage,
    setMode,
    setTrimEnabled,
    setTrimStart,
    setTrimEnd,
    applySuggestedTrim,
    dismissTrimSuggestion,
    setValidationError,
    setApiError,
    startRecognition,
    cancelRecognition,
    clearCompletionNotice,
    handleRecordUpdated,
  } = useRecognitionSession();

  const videoElementRef = useRef(null);

  // Clear sidebar completion toast once the user returns to view the active result.
  useEffect(() => {
    if (!isRecognizing) {
      clearCompletionNotice();
    }
  }, [isRecognizing, clearCompletionNotice]);

  const handleCaptureTrimStart = () => {
    const current = videoElementRef.current?.currentTime;
    if (!Number.isFinite(current)) {
      return;
    }
    const clamped = Math.max(0, Math.min(Number(current.toFixed(1)), trimEnd - 0.2));
    setTrimStart(Number(clamped.toFixed(1)));
  };

  const handleCaptureTrimEnd = () => {
    const current = videoElementRef.current?.currentTime;
    if (!Number.isFinite(current)) {
      return;
    }
    const clamped = Math.min(maxTrimCeiling, Math.max(Number(current.toFixed(1)), trimStart + 0.2));
    setTrimEnd(Number(clamped.toFixed(1)));
  };

  const handlePreviewTrimSegment = () => {
    const videoEl = videoElementRef.current;
    if (!videoEl || !Number.isFinite(trimStart)) {
      return;
    }
    videoEl.currentTime = Math.max(0, trimStart);
    videoEl.play?.().catch(() => {});
  };

  const showSmartTrimSuggestion =
    Boolean(trimSuggestion?.shouldSuggest) && !trimSuggestionDismissed && !validationError;

  const unsupportedSelection = language !== 'ISL' || mode !== 'isolated';
  const queueBusyHint =
    engineStatus?.engineState === 'busy'
      ? `Worker is processing 1 active job (${engineStatus.queuedJobs ?? 0}/${engineStatus.maxQueueSize ?? 5} queued). Your request will wait in order.`
      : null;
  const canSubmit = Boolean(selectedFile) && !validationError && !trimError && !isRecognizing;

  const actionControls = (
    <div className="action-bar">
      <button
        type="button"
        className="btn btn-primary"
        disabled={!canSubmit}
        onClick={() => void startRecognition()}
      >
        <HandSignIcon size={15} />
        <span>
          {isRecognizing
            ? `Analyzing (${formatProcessingDuration(elapsedMs)})`
            : 'Analyze Sign'}
        </span>
      </button>

      {isRecognizing ? (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={cancelRecognition}
        >
          Cancel
        </button>
      ) : null}

      {onNavigate && recognitionRecord ? (
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => onNavigate('recognition-history')}
        >
          View History
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="page-stack">
      <section className="intro-strip no-print">
        <div className="intro-copy">
          <h2 className="page-hero-title">Sign Language to Text</h2>
          <p className="muted-text">
            Upload a short Indian Sign Language (ISL) video clip to convert isolated signs into
            readable text that you can confirm, copy, or speak aloud.
          </p>
        </div>

        <div className="scope-inline-selectors">
          <div className="form-field">
            <label htmlFor="recognition-language" className="field-label">
              Language
            </label>
            <select
              id="recognition-language"
              className="select-input"
              value={language}
              disabled={isRecognizing}
              onChange={(event) => setLanguage(event.target.value)}
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-field">
            <label htmlFor="recognition-mode" className="field-label">
              Mode
            </label>
            <select
              id="recognition-mode"
              className="select-input"
              value={mode}
              disabled={isRecognizing}
              onChange={(event) => setMode(event.target.value)}
            >
              {MODE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      {unsupportedSelection ? (
        <div className="scope-callout scope-callout--warn no-print" role="alert">
          <InfoIcon size={15} />
          <p>
            Only isolated Indian Sign Language (ISL) word clips are supported. ASL, JSL, anime, and
            continuous sentence modes are rejected without guessing.
          </p>
        </div>
      ) : null}

      <div className="workspace-grid workspace-grid--recognition">
        {/* Left column: Upload, Preview, Smart Trim, & Errors */}
        <div className="workspace-primary no-print">
          {!selectedFile ? (
            <section className="card upload-workspace">
              <VideoUpload
                disabled={isRecognizing}
                subtitle="or select an MP4 or WebM video clip (up to 30 seconds)"
                onFileSelected={selectFile}
              />
              <div className="scope-callout" style={{ marginTop: '12px' }} role="note" aria-label="Upload guidance">
                <InfoIcon size={15} />
                <ul className="compact-list" style={{ margin: 0 }}>
                  <li>Use one supported ISL sign per clip.</li>
                  <li>Keep hands and upper body clearly visible.</li>
                  <li>Avoid unnecessary inactive footage before or after signing.</li>
                  <li>Continuous sentences and AI-generated gestures are not reliably supported.</li>
                </ul>
              </div>
              {validationError ? (
                <ErrorMessage
                  title="Invalid Video File"
                  message={validationError}
                  onDismiss={() => setValidationError(null)}
                />
              ) : null}
            </section>
          ) : (
            <>
              <VideoPreview
                key={`${selectedFile.name}-${selectedFile.size}-${selectedFile.lastModified}`}
                file={selectedFile}
                previewUrl={previewUrl}
                initialDuration={videoDuration}
                videoElementRef={videoElementRef}
                disabled={isRecognizing}
                onDurationDetected={handleDurationDetected}
                onReplaceFile={selectFile}
                onRemove={clearSelection}
                footerSlot={actionControls}
              />

              {/* Smart Trim Suggestion & Optional User-Controlled Trim Range */}
              <section className="card trim-card" aria-label="Clip duration and trim controls">
                <div className="trim-header">
                  <label className="checkbox-row" htmlFor="enable-trim-toggle">
                    <input
                      id="enable-trim-toggle"
                      type="checkbox"
                      checked={trimEnabled}
                      disabled={isRecognizing}
                      onChange={(event) => setTrimEnabled(event.target.checked)}
                    />
                    <ScissorsIcon size={14} />
                    <span>Trim clip before recognizing (optional)</span>
                  </label>

                  <div className="duration-summary-pills tabular-nums">
                    {videoDuration ? (
                      <span className="badge badge--neutral">
                        Original: {formatDuration(videoDuration)}
                      </span>
                    ) : null}
                    {selectedAnalysisDuration !== null ? (
                      <span className={`badge ${trimEnabled ? 'badge--accent' : 'badge--neutral'}`}>
                        Selected: {formatDuration(selectedAnalysisDuration)}
                      </span>
                    ) : null}
                  </div>
                </div>

                {isCheckingTrim ? (
                  <p className="muted-text" role="status">
                    Inspecting clip activity for long inactive pauses...
                  </p>
                ) : null}

                {showSmartTrimSuggestion ? (
                  <div className="smart-trim-banner" role="region" aria-label="Smart trim suggestion">
                    <div className="smart-trim-copy">
                      <div className="smart-trim-title-row">
                        <InfoIcon size={15} />
                        <strong>{trimSuggestion.message}</strong>
                      </div>
                      <p className="muted-text tabular-nums">
                        Suggested active window:{' '}
                        <strong>
                          {formatDuration(trimSuggestion.suggestedStartSeconds)} →{' '}
                          {formatDuration(trimSuggestion.suggestedEndSeconds)}
                        </strong>{' '}
                        ({formatDuration(trimSuggestion.suggestedDurationSeconds)} analyzed out of{' '}
                        {formatDuration(trimSuggestion.originalDurationSeconds)} original)
                      </p>
                    </div>
                    <div className="smart-trim-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isRecognizing}
                        onClick={applySuggestedTrim}
                      >
                        <ScissorsIcon size={13} />
                        <span>Apply Suggested Trim</span>
                      </button>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        disabled={isRecognizing}
                        onClick={dismissTrimSuggestion}
                      >
                        Ignore
                      </button>
                    </div>
                  </div>
                ) : null}

                {trimEnabled ? (
                  <div className="trim-body">
                    <p className="muted-text">
                      Adjust start and end bounds below or ignore trimming to run on the full{' '}
                      {videoDuration ? formatDuration(videoDuration) : `${MAX_VIDEO_DURATION_SECONDS}s`} clip.
                      Full-clip validation limits ({MAX_VIDEO_DURATION_SECONDS}s max) still apply.
                    </p>
                    <div className="trim-inputs-grid tabular-nums">
                      <div className="form-field">
                        <label htmlFor="trim-start-input" className="field-label">
                          Start (seconds)
                        </label>
                        <div className="trim-input-row">
                          <input
                            id="trim-start-input"
                            type="number"
                            min={0}
                            max={maxTrimCeiling}
                            step={0.1}
                            className="text-input"
                            value={trimStart}
                            disabled={isRecognizing}
                            onChange={(event) => setTrimStart(Number(event.target.value))}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isRecognizing}
                            onClick={handleCaptureTrimStart}
                            title="Use current video playback position"
                          >
                            Set
                          </button>
                        </div>
                      </div>

                      <div className="form-field">
                        <label htmlFor="trim-end-input" className="field-label">
                          End (seconds)
                        </label>
                        <div className="trim-input-row">
                          <input
                            id="trim-end-input"
                            type="number"
                            min={0.2}
                            max={maxTrimCeiling}
                            step={0.1}
                            className="text-input"
                            value={trimEnd}
                            disabled={isRecognizing}
                            onChange={(event) => setTrimEnd(Number(event.target.value))}
                          />
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={isRecognizing}
                            onClick={handleCaptureTrimEnd}
                            title="Use current video playback position"
                          >
                            Set
                          </button>
                        </div>
                      </div>
                    </div>

                    {trimError ? (
                      <p className="field-error" role="alert">
                        {trimError}
                      </p>
                    ) : (
                      <div className="trim-footer-row">
                        <p className="muted-text tabular-nums">
                          Original: {videoDuration ? formatDuration(videoDuration) : '—'} · Selected
                          segment: {formatDuration(trimStart)} → {formatDuration(trimEnd)} (
                          {formatDuration(Math.max(0, trimEnd - trimStart))})
                        </p>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          disabled={isRecognizing}
                          onClick={handlePreviewTrimSegment}
                        >
                          Preview from {formatDuration(trimStart)}
                        </button>
                      </div>
                    )}
                  </div>
                ) : null}
              </section>

              {validationError ? (
                <ErrorMessage
                  title="Validation Issue"
                  message={validationError}
                  onDismiss={() => setValidationError(null)}
                />
              ) : null}

              {queueBusyHint && isRecognizing ? (
                <p className="muted-text" role="status">
                  {queueBusyHint}
                </p>
              ) : null}

              {apiError ? (
                <ErrorMessage
                  title="Recognition Error"
                  message={apiError}
                  onRetry={canSubmit ? () => void startRecognition() : undefined}
                  onDismiss={() => setApiError(null)}
                />
              ) : null}
            </>
          )}
        </div>

        {/* Right column: Standalone Recognized Text Box + Collapsible Technical Details */}
        <div className="workspace-secondary">
          <RecognitionResultsPanel
            record={recognitionRecord}
            isRecognizing={isRecognizing}
            elapsedMs={elapsedMs}
            errorMessage={apiError}
            preferences={preferences}
            collapsibleDetails
            onRecordUpdated={handleRecordUpdated}
          />
        </div>
      </div>
    </div>
  );
}
