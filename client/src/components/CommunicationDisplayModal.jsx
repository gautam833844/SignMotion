import { useEffect, useRef } from 'react';
import { CopyIcon, VolumeIcon, XIcon } from './Icons.jsx';

/**
 * High-contrast large communication display overlay for sharing confirmed sign text face-to-face.
 * @param {{
 *   open: boolean;
 *   confirmedText: string;
 *   predictedSign?: string | null;
 *   speechSupported: boolean;
 *   onCopy: () => void;
 *   onSpeak: () => void;
 *   onClose: () => void;
 * }} props
 */
export default function CommunicationDisplayModal({
  open,
  confirmedText,
  predictedSign,
  speechSupported,
  onCopy,
  onSpeak,
  onClose,
}) {
  const closeBtnRef = useRef(null);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    closeBtnRef.current?.focus();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open || !confirmedText) {
    return null;
  }

  return (
    <div
      className="modal-backdrop modal-backdrop--comm"
      role="presentation"
      onClick={onClose}
    >
      <div
        className="comm-display-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="comm-display-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="comm-display-header">
          <span id="comm-display-title" className="comm-display-label">
            User-Confirmed Text
          </span>
          <button
            ref={closeBtnRef}
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
          >
            <XIcon size={14} />
            <span>Close</span>
          </button>
        </div>

        <div className="comm-display-body">
          <p className="comm-display-text">{confirmedText}</p>
          {predictedSign && predictedSign !== confirmedText ? (
            <p className="muted-text">
              Original model prediction: <strong>{predictedSign}</strong>
            </p>
          ) : null}
        </div>

        <div className="comm-display-actions">
          <button type="button" className="btn btn-secondary" onClick={onCopy}>
            <CopyIcon size={15} />
            <span>Copy Text</span>
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!speechSupported}
            onClick={onSpeak}
          >
            <VolumeIcon size={15} />
            <span>{speechSupported ? 'Speak Aloud' : 'Speech Unavailable'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
