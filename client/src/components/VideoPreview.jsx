import { useEffect, useRef, useState } from 'react';
import { formatDuration, formatFileSize } from '../utils/formatters.js';
import { FilmIcon, RefreshIcon, XIcon } from './Icons.jsx';

/**
 * Displays a local preview of the selected video with replace/remove actions
 * and automatic object URL cleanup.
 * @param {{
 *   file: File | null;
 *   previewUrl?: string | null;
 *   initialDuration?: number | null;
 *   videoElementRef?: import('react').RefObject<HTMLVideoElement | null>;
 *   onDurationDetected?: (durationSeconds: number) => void;
 *   onReplaceFile?: (file: File) => void;
 *   onRemove?: () => void;
 *   disabled?: boolean;
 *   footerSlot?: import('react').ReactNode;
 * }} props
 */
export default function VideoPreview({
  file,
  previewUrl: managedPreviewUrl = null,
  initialDuration = null,
  videoElementRef,
  onDurationDetected,
  onReplaceFile,
  onRemove,
  disabled = false,
  footerSlot,
}) {
  const replaceInputRef = useRef(null);
  const [localObjectUrl, setLocalObjectUrl] = useState(null);
  const [previewDuration, setPreviewDuration] = useState(initialDuration);
  const [previewError, setPreviewError] = useState(false);

  useEffect(() => {
    if (!file || managedPreviewUrl) {
      return undefined;
    }

    let cancelled = false;
    const url = URL.createObjectURL(file);

    queueMicrotask(() => {
      if (!cancelled) {
        setLocalObjectUrl(url);
        setPreviewDuration(null);
        setPreviewError(false);
      }
    });

    return () => {
      cancelled = true;
      URL.revokeObjectURL(url);
    };
  }, [file, managedPreviewUrl]);

  const objectUrl = managedPreviewUrl || localObjectUrl;

  if (!file || !objectUrl) {
    return null;
  }

  const displayedDuration = previewDuration ?? initialDuration;

  const handleLoadedMetadata = (event) => {
    const duration = event.currentTarget.duration;
    if (Number.isFinite(duration) && duration > 0) {
      setPreviewDuration(duration);
      onDurationDetected?.(duration);
    }
  };

  const handleReplaceChange = (event) => {
    const nextFile = event.target.files?.[0];
    if (nextFile && onReplaceFile) {
      onReplaceFile(nextFile);
    }
    event.target.value = '';
  };

  return (
    <section className="card player-card" aria-label="Selected video preview">
      <div className="player-header">
        <div className="player-file-info">
          <span className="player-file-icon">
            <FilmIcon size={16} />
          </span>
          <div className="player-file-meta">
            <h3 className="player-filename" title={file.name}>
              {file.name}
            </h3>
            <p className="muted-text tabular-nums">
              {formatFileSize(file.size)}
              {displayedDuration !== null ? ` · ${formatDuration(displayedDuration)}` : ''}
            </p>
          </div>
        </div>

        <div className="player-header-actions">
          {onReplaceFile ? (
            <>
              <input
                ref={replaceInputRef}
                type="file"
                accept="video/mp4,video/webm,.mp4,.webm"
                className="sr-only"
                disabled={disabled}
                onChange={handleReplaceChange}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={disabled}
                onClick={() => replaceInputRef.current?.click()}
              >
                <RefreshIcon size={14} />
                <span>Replace</span>
              </button>
            </>
          ) : null}
          {onRemove ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              disabled={disabled}
              onClick={onRemove}
              aria-label="Remove selected video"
            >
              <XIcon size={14} />
              <span>Remove</span>
            </button>
          ) : null}
        </div>
      </div>

      <div className="player-stage">
        {previewError ? (
          <div className="player-fallback">
            <p className="muted-text">
              Browser playback preview is unavailable for this encoding. Backend FFprobe validation
              will still inspect the file.
            </p>
          </div>
        ) : (
          <video
            ref={videoElementRef}
            className="preview-video"
            src={objectUrl}
            controls
            preload="metadata"
            onLoadedMetadata={handleLoadedMetadata}
            onError={() => setPreviewError(true)}
          >
            Your browser does not support embedded video playback.
          </video>
        )}
      </div>

      {footerSlot ? <div className="player-footer">{footerSlot}</div> : null}
    </section>
  );
}
