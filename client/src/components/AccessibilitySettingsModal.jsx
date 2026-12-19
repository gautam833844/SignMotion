import { useEffect, useRef, useState } from 'react';
import { MonitorIcon, MoonIcon, SunIcon, XIcon } from './Icons.jsx';

/**
 * Compact accessibility & theme preferences dialog persisted locally.
 * @param {{
 *   open: boolean;
 *   preferences: object;
 *   onUpdatePreferences: (patch: object) => void;
 *   onResetPreferences: () => void;
 *   onClose: () => void;
 * }} props
 */
export default function AccessibilitySettingsModal({
  open,
  preferences,
  onUpdatePreferences,
  onResetPreferences,
  onClose,
}) {
  const closeBtnRef = useRef(null);
  const [voices, setVoices] = useState([]);

  const speechSupported =
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance === 'function';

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

  useEffect(() => {
    if (!open || !speechSupported) {
      return undefined;
    }

    const loadVoices = () => {
      const available = window.speechSynthesis.getVoices?.() || [];
      setVoices(available);
    };

    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, [open, speechSupported]);

  if (!open) {
    return null;
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="modal-card settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="accessibility-settings-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="card-header-row">
          <div>
            <h3 id="accessibility-settings-title" className="card-title">
              Accessibility & Display Settings
            </h3>
            <p className="muted-text">Saved locally in your browser.</p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close settings"
          >
            <XIcon size={15} />
          </button>
        </div>

        <div className="settings-stack">
          {/* Theme selector */}
          <div className="setting-group">
            <span className="field-label">Color Theme</span>
            <div className="segmented-control" role="group" aria-label="Color theme">
              {[
                { id: 'system', label: 'System', Icon: MonitorIcon },
                { id: 'light', label: 'Light', Icon: SunIcon },
                { id: 'dark', label: 'Dark', Icon: MoonIcon },
              ].map((opt) => {
                const active = preferences.themeMode === opt.id;
                const Icon = opt.Icon;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segment-btn${active ? ' segment-btn--active' : ''}`}
                    aria-pressed={active}
                    onClick={() => onUpdatePreferences({ themeMode: opt.id })}
                  >
                    <Icon size={14} />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Text size selector */}
          <div className="setting-group">
            <span className="field-label">Communication Text Size</span>
            <div className="segmented-control" role="group" aria-label="Communication text size">
              {[
                { id: 'normal', label: 'Normal' },
                { id: 'large', label: 'Large' },
                { id: 'xlarge', label: 'Extra Large' },
              ].map((opt) => {
                const active = preferences.textScale === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    className={`segment-btn${active ? ' segment-btn--active' : ''}`}
                    aria-pressed={active}
                    onClick={() => onUpdatePreferences({ textScale: opt.id })}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Speech rate slider */}
          <div className="setting-group">
            <div className="coverage-head">
              <label htmlFor="settings-speech-rate" className="field-label">
                Speech Playback Rate
              </label>
              <span className="tabular-nums muted-text">{preferences.speechRate.toFixed(2)}×</span>
            </div>
            <input
              id="settings-speech-rate"
              type="range"
              min="0.75"
              max="1.5"
              step="0.05"
              value={preferences.speechRate}
              disabled={!speechSupported}
              onChange={(event) =>
                onUpdatePreferences({ speechRate: Number(event.target.value) })
              }
              className="range-input"
            />
          </div>

          {/* Browser Speech Voice */}
          <div className="setting-group">
            <label htmlFor="settings-speech-voice" className="field-label">
              Speech Voice
            </label>
            {speechSupported ? (
              <select
                id="settings-speech-voice"
                className="select-input"
                value={preferences.speechVoiceURI}
                onChange={(event) =>
                  onUpdatePreferences({ speechVoiceURI: event.target.value })
                }
              >
                <option value="">Browser Default Voice</option>
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang})
                  </option>
                ))}
              </select>
            ) : (
              <p className="muted-text">
                Browser speech synthesis is unavailable on this device.
              </p>
            )}
          </div>

          {/* Reduced Motion */}
          <label className="checkbox-row" htmlFor="settings-reduced-motion">
            <input
              id="settings-reduced-motion"
              type="checkbox"
              checked={preferences.reducedMotion}
              onChange={(event) =>
                onUpdatePreferences({ reducedMotion: event.target.checked })
              }
            />
            <span>Reduce interface animations and transitions</span>
          </label>
        </div>

        <div className="modal-actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onResetPreferences}
          >
            Reset Defaults
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
