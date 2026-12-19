import { useState } from 'react';
import { confirmRecognitionText } from '../services/api.js';
import {
  formatProcessingDuration,
  formatRatioPercent,
  formatRecognitionStatusLabel,
  formatTimestamp,
} from '../utils/formatters.js';
import { getQualityAdvisoryWarnings } from '../utils/qualityWarnings.js';
import CommunicationDisplayModal from './CommunicationDisplayModal.jsx';
import {
  AlertCircleIcon,
  CheckCircleIcon,
  CopyIcon,
  EditIcon,
  ExpandIcon,
  HandSignIcon,
  VolumeIcon,
} from './Icons.jsx';

/**
 * Prominent standalone Recognized Text output card with clear separation between
 * unconfirmed model prediction and confirmed user text, plus accessible controls.
 *
 * @param {{
 *   record: Record<string, any> | null;
 *   isRecognizing?: boolean;
 *   elapsedMs?: number;
 *   errorMessage?: string | null;
 *   preferences?: { speechRate?: number; speechVoiceURI?: string };
 *   onRecordUpdated?: (updated: Record<string, any>) => void;
 * }} props
 */
export default function RecognizedTextBox({
  record,
  isRecognizing = false,
  elapsedMs = 0,
  errorMessage = null,
  preferences = {},
  onRecordUpdated,
}) {
  const [draftText, setDraftText] = useState(
    () => record?.confirmedText || record?.predictedSign || ''
  );
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [feedback, setFeedback] = useState('');
  const [displayOpen, setDisplayOpen] = useState(false);

  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function';

  const confirmedText = record?.confirmedText || '';
  const hasConfirmedText = Boolean(confirmedText);
  const isRecognized =
    record?.recognitionStatus === 'recognized' && Boolean(record?.predictedSign);
  const topPredictions = Array.isArray(record?.topPredictions) ? record.topPredictions : [];
  const advisory = getQualityAdvisoryWarnings(record);

  const handleConfirmSave = async (text, source) => {
    if (!record?.id) {
      return;
    }
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      setConfirmError('Enter or select non-empty text before confirming.');
      return;
    }
    if (trimmed.length > 120) {
      setConfirmError('Confirmed text must be 120 characters or fewer.');
      return;
    }

    setConfirming(true);
    setConfirmError('');
    setFeedback('');

    try {
      const updated = await confirmRecognitionText(record.id, {
        confirmedText: trimmed,
        confirmationSource: source,
      });
      setDraftText(updated.confirmedText || trimmed);
      setFeedback('Confirmed text saved.');
      onRecordUpdated?.(updated);
    } catch (err) {
      setConfirmError(err?.message || 'Unable to save confirmed text.');
    } finally {
      setConfirming(false);
    }
  };

  const handleCopyConfirmed = async () => {
    if (!hasConfirmedText) {
      return;
    }
    setFeedback('');
    try {
      if (!navigator?.clipboard?.writeText) {
        throw new Error('Unavailable');
      }
      await navigator.clipboard.writeText(confirmedText);
      setFeedback('Confirmed text copied to clipboard.');
    } catch {
      setFeedback('Clipboard access unavailable. Select and copy the confirmed text manually.');
    }
  };

  const handleSpeakConfirmed = () => {
    if (!hasConfirmedText) {
      return;
    }
    if (!speechSupported) {
      setFeedback('Browser speech playback is unavailable on this device.');
      return;
    }
    try {
      window.speechSynthesis.cancel();
      const utterance = new window.SpeechSynthesisUtterance(confirmedText);
      utterance.lang = 'en-IN';
      if (Number.isFinite(preferences.speechRate)) {
        utterance.rate = preferences.speechRate;
      }
      if (preferences.speechVoiceURI) {
        const match = window.speechSynthesis
          .getVoices?.()
          ?.find((v) => v.voiceURI === preferences.speechVoiceURI);
        if (match) {
          utterance.voice = match;
        }
      }
      window.speechSynthesis.speak(utterance);
      setFeedback('Speaking confirmed text.');
    } catch {
      setFeedback('Unable to play browser speech output.');
    }
  };

  return (
    <section
      className="card recognized-box"
      aria-labelledby="recognized-text-heading"
    >
      <div className="recognized-box-header">
        <div>
          <h2 id="recognized-text-heading" className="recognized-box-heading">
            Recognized Text
          </h2>
          <p className="muted-text">
            {record
              ? 'Experimental model suggestion — review and confirm the text you want to share or speak.'
              : 'Your isolated ISL model prediction will appear here after analysis.'}
          </p>
        </div>

        {record ? (
          <div className="recognition-badge-row">
            <span
              className={`badge ${
                isRecognized
                  ? 'badge--ok'
                  : record.recognitionStatus === 'uncertain'
                    ? 'badge--warn'
                    : 'badge--error'
              }`}
            >
              {formatRecognitionStatusLabel(record.recognitionStatus)}
            </span>
            {hasConfirmedText ? (
              <span className="badge badge--accent">Confirmed</span>
            ) : isRecognized ? (
              <span className="badge badge--neutral">Unconfirmed Prediction</span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* State 1: Loading */}
      {isRecognizing ? (
        <div className="recognized-state-surface" role="status" aria-live="polite">
          <span className="spinner" aria-hidden="true" />
          <div className="recognized-state-copy">
            <strong className="recognized-state-title">Recognizing sign...</strong>
            <p className="muted-text tabular-nums">
              Elapsed time: {formatProcessingDuration(elapsedMs)} · Isolated signs usually finish
              in 9–66s (longer clips take proportionally longer).
            </p>
          </div>
        </div>
      ) : null}

      {/* State 2: Error (when no result shown or latest failed) */}
      {!isRecognizing && errorMessage && !record ? (
        <div className="recognized-state-surface recognized-state-surface--error" role="alert">
          <div className="recognized-state-copy">
            <strong className="recognized-state-title">Recognition could not run</strong>
            <p className="muted-text">{errorMessage}</p>
          </div>
        </div>
      ) : null}

      {/* State 3: Empty */}
      {!isRecognizing && !record && !errorMessage ? (
        <div className="recognized-empty">
          <span className="recognized-empty-icon" aria-hidden="true">
            <HandSignIcon size={20} />
          </span>
          <p className="muted-text">
            Upload a short Indian Sign Language clip and select <strong>Analyze Sign</strong> to
            generate text.
          </p>
        </div>
      ) : null}

      {/* State 4: Result Present */}
      {!isRecognizing && record ? (
        <div className="recognized-content-stack">
          {/* Primary High-Contrast Readout */}
          <div className="recognized-word-surface">
            <div className="recognized-word-meta">
              <span className="metric-label">
                {isRecognized ? 'Model Prediction (Unconfirmed)' : 'No Reliable Sign Predicted'}
              </span>
              {Number.isFinite(record.predictionScore) ? (
                <span
                  className="muted-text tabular-nums"
                  title="Model softmax probability among 263 ISL glosses, not calibrated accuracy"
                >
                  Model Prediction Score: {formatRatioPercent(record.predictionScore)} (uncalibrated)
                </span>
              ) : null}
            </div>

            {isRecognized ? (
              <p className="recognized-word-display">{record.predictedSign}</p>
            ) : (
              <p className="recognized-word-display recognized-word-display--none">
                Unable to identify sign clearly
              </p>
            )}

            {!isRecognized ? (
              <p className="muted-text">
                {record.warnings?.[0] ||
                  'Please ensure clear framing of torso and signing hands, or enter your intended text below.'}
              </p>
            ) : null}
          </div>

          {/* Non-blocking advisory quality indicators (below 50% hands or < 15 pp top-2 margin) */}
          {advisory.warnings.length > 0 ? (
            <div
              className="scope-callout scope-callout--warn"
              role="status"
              aria-label="Advisory recognition quality indicators"
            >
              <AlertCircleIcon size={16} />
              <div>
                <ul className="compact-list" style={{ margin: '0 0 6px 0' }}>
                  {advisory.warnings.map((item) => (
                    <li key={item.code}>{item.message}</li>
                  ))}
                </ul>
                <p className="muted-text">{advisory.advisoryNote}</p>
              </div>
            </div>
          ) : null}

          {/* Alternatives quick selection */}
          {topPredictions.length > 0 ? (
            <div className="alt-chips-block no-print">
              <span className="metric-label">Alternative Candidates (select to confirm):</span>
              <div className="alt-chips-row">
                {topPredictions.map((item) => (
                  <button
                    key={`${item.rank}-${item.classId}`}
                    type="button"
                    className={`alt-chip${confirmedText === item.label ? ' alt-chip--selected' : ''}`}
                    disabled={confirming}
                    onClick={() => void handleConfirmSave(item.label, 'alternative')}
                  >
                    <span>{item.label}</span>
                    <span className="alt-chip-score tabular-nums">
                      {formatRatioPercent(item.score)}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Confirm & Edit Section */}
          <div className="confirmed-output-surface">
            <div className="recognized-word-meta">
              <span className="metric-label">User-Confirmed or Corrected Text</span>
              {hasConfirmedText && record.confirmedAt ? (
                <span className="muted-text">
                  Saved ({record.confirmationSource}) · {formatTimestamp(record.confirmedAt)}
                </span>
              ) : null}
            </div>

            <p
              className={`confirmed-text-display${
                hasConfirmedText ? '' : ' confirmed-text-display--pending'
              }`}
            >
              {hasConfirmedText ? confirmedText : 'Not confirmed yet'}
            </p>

            <div className="confirm-controls-stack no-print">
              {isRecognized && confirmedText !== record.predictedSign ? (
                <div>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={confirming}
                    onClick={() => void handleConfirmSave(record.predictedSign, 'predicted')}
                  >
                    <CheckCircleIcon size={14} />
                    <span>Confirm &ldquo;{record.predictedSign}&rdquo;</span>
                  </button>
                </div>
              ) : null}

              <form
                className="manual-confirm-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleConfirmSave(draftText, 'manual');
                }}
              >
                <label htmlFor={`recognized-edit-${record.id}`} className="sr-only">
                  Edit or enter confirmed text
                </label>
                <input
                  id={`recognized-edit-${record.id}`}
                  type="text"
                  className="text-input"
                  maxLength={120}
                  placeholder="Edit or type the text you want to share..."
                  value={draftText}
                  disabled={confirming}
                  onChange={(event) => setDraftText(event.target.value)}
                />
                <button
                  type="submit"
                  className="btn btn-secondary"
                  disabled={confirming || !draftText.trim()}
                >
                  <EditIcon size={14} />
                  <span>{confirming ? 'Saving...' : 'Confirm Text'}</span>
                </button>
              </form>

              {confirmError ? (
                <p className="field-error" role="alert">
                  {confirmError}
                </p>
              ) : null}

              {/* Copy, Speak and Large Display immediately below confirmed output */}
              <div className="communication-actions-row">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!hasConfirmedText}
                  onClick={() => void handleCopyConfirmed()}
                >
                  <CopyIcon size={14} />
                  <span>Copy</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!hasConfirmedText || !speechSupported}
                  onClick={handleSpeakConfirmed}
                  title={
                    !hasConfirmedText
                      ? 'Confirm communication text before speaking aloud'
                      : speechSupported
                        ? 'Speak confirmed text aloud'
                        : 'Browser speech synthesis is unsupported'
                  }
                >
                  <VolumeIcon size={14} />
                  <span>{speechSupported ? 'Speak' : 'Speech Unavailable'}</span>
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!hasConfirmedText}
                  onClick={() => setDisplayOpen(true)}
                >
                  <ExpandIcon size={14} />
                  <span>Large Display</span>
                </button>
              </div>

              {feedback ? (
                <p className="action-feedback" role="status">
                  {feedback}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <CommunicationDisplayModal
        open={displayOpen}
        confirmedText={confirmedText}
        predictedSign={record?.predictedSign}
        speechSupported={speechSupported}
        onCopy={() => void handleCopyConfirmed()}
        onSpeak={handleSpeakConfirmed}
        onClose={() => setDisplayOpen(false)}
      />
    </section>
  );
}
