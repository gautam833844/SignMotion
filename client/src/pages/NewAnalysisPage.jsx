import { useEffect, useRef, useState } from 'react';
import AnalysisStats from '../components/AnalysisStats.jsx';
import ErrorMessage from '../components/ErrorMessage.jsx';
import { ActivityIcon, CheckCircleIcon } from '../components/Icons.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import MotionTimelineChart from '../components/MotionTimelineChart.jsx';
import VideoPreview from '../components/VideoPreview.jsx';
import VideoUpload from '../components/VideoUpload.jsx';
import { createAnalysis } from '../services/api.js';
import { validateSelectedVideoFile, validateVideoDuration } from '../utils/videoValidation.js';

/**
 * Workspace page for selecting/previewing a short clip and running motion analysis.
 * @param {{ onNavigate?: (pageId: string) => void }} props
 */
export default function NewAnalysisPage({ onNavigate }) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [validationError, setValidationError] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [analysisResult, setAnalysisResult] = useState(null);
  const abortControllerRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const handleFileSelected = (file) => {
    setApiError(null);
    setSuccessMessage('');

    const check = validateSelectedVideoFile(file);
    if (!check.valid) {
      setSelectedFile(null);
      setValidationError(check.error);
      return;
    }

    setValidationError(null);
    setSelectedFile(file);
  };

  const handleDurationDetected = (durationSeconds) => {
    const durationCheck = validateVideoDuration(durationSeconds);
    if (!durationCheck.valid) {
      setValidationError(durationCheck.error);
    }
  };

  const handleClearSelection = () => {
    if (isAnalyzing) {
      return;
    }
    setSelectedFile(null);
    setValidationError(null);
    setApiError(null);
    setSuccessMessage('');
  };

  const handleCancelAnalysis = () => {
    abortControllerRef.current?.abort();
  };

  const handleAnalyze = async () => {
    if (!selectedFile || validationError || isAnalyzing) {
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsAnalyzing(true);
    setApiError(null);
    setSuccessMessage('');

    try {
      const savedAnalysis = await createAnalysis(selectedFile, {
        signal: controller.signal,
      });

      if (!isMountedRef.current) {
        return;
      }

      setAnalysisResult(savedAnalysis);
      setSuccessMessage('Motion analysis completed and saved to MongoDB.');
    } catch (err) {
      if (!isMountedRef.current) {
        return;
      }
      if (err?.isAborted) {
        setApiError('Analysis request was cancelled.');
      } else {
        setApiError(err?.message || 'Failed to analyze the selected video.');
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (isMountedRef.current) {
        setIsAnalyzing(false);
      }
    }
  };

  const canSubmit = Boolean(selectedFile) && !validationError && !isAnalyzing;

  const actionControls = (
    <div className="action-bar">
      <button
        type="button"
        className="btn btn-primary"
        disabled={!canSubmit}
        onClick={handleAnalyze}
      >
        <ActivityIcon size={15} />
        <span>{isAnalyzing ? 'Analyzing Video...' : 'Analyze Video'}</span>
      </button>

      {isAnalyzing ? (
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleCancelAnalysis}
        >
          Cancel
        </button>
      ) : null}

      {!selectedFile ? (
        <span className="muted-text">Select a valid MP4 or WebM video to run analysis.</span>
      ) : null}
    </div>
  );

  return (
    <div className="page-stack">
      {!selectedFile ? (
        <section className="card upload-workspace">
          <div className="section-head">
            <h2 className="section-title">Analyze a Video Clip</h2>
            <p className="muted-text">
              Upload a short clip to validate metadata with FFprobe, measure frame-to-frame pixel
              changes with FFmpeg, and store summary results.
            </p>
          </div>

          <VideoUpload disabled={isAnalyzing} onFileSelected={handleFileSelected} />

          {validationError ? (
            <ErrorMessage
              title="Invalid Video File"
              message={validationError}
              onDismiss={() => setValidationError(null)}
            />
          ) : null}

          {actionControls}
        </section>
      ) : (
        <div className="workspace-grid">
          <div className="workspace-primary">
            <VideoPreview
              key={`${selectedFile.name}-${selectedFile.size}-${selectedFile.lastModified}`}
              file={selectedFile}
              disabled={isAnalyzing}
              onDurationDetected={handleDurationDetected}
              onReplaceFile={handleFileSelected}
              onRemove={handleClearSelection}
              footerSlot={actionControls}
            />

            {validationError ? (
              <ErrorMessage
                title="Validation Issue"
                message={validationError}
                onDismiss={() => setValidationError(null)}
              />
            ) : null}

            {isAnalyzing ? (
              <LoadingIndicator
                message="Validating and analyzing video on the backend..."
                detail="FFprobe checks container metadata while FFmpeg compares sampled grayscale frames."
              />
            ) : null}

            {apiError ? (
              <ErrorMessage
                title="Analysis Failed"
                message={apiError}
                onDismiss={() => setApiError(null)}
              />
            ) : null}

            {successMessage ? (
              <div className="alert-banner alert-banner--success" role="status">
                <div className="alert-content">
                  <span className="alert-icon alert-icon--success">
                    <CheckCircleIcon size={17} />
                  </span>
                  <p className="alert-message">{successMessage}</p>
                </div>
                {onNavigate ? (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => onNavigate('history')}
                  >
                    View History
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="workspace-secondary">
            {analysisResult ? (
              <AnalysisStats analysis={analysisResult} />
            ) : (
              <section className="card specs-card">
                <h3 className="card-title">Processing Pipeline</h3>
                <p className="muted-text">
                  Backend validation and motion computation parameters applied on submission:
                </p>
                <dl className="spec-list tabular-nums">
                  <div className="spec-row">
                    <dt>Metadata Probe</dt>
                    <dd>FFprobe container & stream check</dd>
                  </div>
                  <div className="spec-row">
                    <dt>Frame Sampling</dt>
                    <dd>5 fps · max 75 frames</dd>
                  </div>
                  <div className="spec-row">
                    <dt>Analysis Frame</dt>
                    <dd>320 × 240 · 8-bit grayscale</dd>
                  </div>
                  <div className="spec-row">
                    <dt>Pixel Threshold</dt>
                    <dd>Diff &gt; 25 intensity units</dd>
                  </div>
                  <div className="spec-row">
                    <dt>Media Retention</dt>
                    <dd>Ephemeral (deleted after analysis)</dd>
                  </div>
                </dl>
              </section>
            )}
          </div>
        </div>
      )}

      {!selectedFile && analysisResult ? <AnalysisStats analysis={analysisResult} /> : null}

      {analysisResult ? <MotionTimelineChart timeline={analysisResult.motionTimeline} /> : null}
    </div>
  );
}
