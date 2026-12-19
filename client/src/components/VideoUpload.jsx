import { useRef, useState } from 'react';
import { MAX_VIDEO_DURATION_SECONDS, MAX_VIDEO_SIZE_MB } from '../utils/videoValidation.js';
import { UploadCloudIcon } from './Icons.jsx';

/**
 * Structured drag-and-drop and manual file selection area for MP4/WebM clips.
 * @param {{
 *   disabled?: boolean;
 *   subtitle?: string;
 *   onFileSelected: (file: File) => void;
 * }} props
 */
export default function VideoUpload({
  disabled = false,
  subtitle = 'or select an MP4 or WebM clip from your computer',
  onFileSelected,
}) {
  const inputRef = useRef(null);
  const [isDragging, setIsDragging] = useState(false);

  const openFilePicker = () => {
    if (!disabled && inputRef.current) {
      inputRef.current.click();
    }
  };

  const handleInputChange = (event) => {
    const file = event.target.files?.[0];
    if (file) {
      onFileSelected(file);
    }
    event.target.value = '';
  };

  const handleDrop = (event) => {
    event.preventDefault();
    setIsDragging(false);
    if (disabled) {
      return;
    }
    const file = event.dataTransfer?.files?.[0];
    if (file) {
      onFileSelected(file);
    }
  };

  const handleDragOver = (event) => {
    event.preventDefault();
    if (!disabled) {
      setIsDragging(true);
    }
  };

  const handleDragLeave = (event) => {
    if (!event.currentTarget.contains(event.relatedTarget)) {
      setIsDragging(false);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openFilePicker();
    }
  };

  return (
    <div
      className={`upload-dropzone${isDragging ? ' upload-dropzone--dragging' : ''}${
        disabled ? ' upload-dropzone--disabled' : ''
      }`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      aria-label="Upload short video file in MP4 or WebM format"
      onClick={openFilePicker}
      onKeyDown={handleKeyDown}
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      <input
        ref={inputRef}
        type="file"
        accept="video/mp4,video/webm,.mp4,.webm"
        className="sr-only"
        disabled={disabled}
        onChange={handleInputChange}
      />

      <div className="upload-icon-tile" aria-hidden="true">
        <UploadCloudIcon size={22} />
      </div>

      <h3 className="upload-title">Drop a video file here</h3>
      <p className="upload-subtitle">{subtitle}</p>

      <div className="upload-specs" aria-label="Upload requirements">
        <span>MP4 / WebM</span>
        <span aria-hidden="true">·</span>
        <span>Max {MAX_VIDEO_SIZE_MB} MB</span>
        <span aria-hidden="true">·</span>
        <span>Max {MAX_VIDEO_DURATION_SECONDS}s</span>
      </div>

      <span className="btn btn-primary upload-cta">Select Video</span>
    </div>
  );
}
