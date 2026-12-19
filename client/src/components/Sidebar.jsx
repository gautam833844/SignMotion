import { useRecognitionSession } from '../context/useRecognitionSession.js';
import { formatProcessingDuration } from '../utils/formatters.js';
import {
  BookOpenIcon,
  BrandWaveLogo,
  CheckCircleIcon,
  HandSignIcon,
  HistoryIcon,
  InfoIcon,
  XIcon,
} from './Icons.jsx';

const PRIMARY_NAV_ITEMS = [
  { id: 'recognition', label: 'Sign Language to Text', Icon: HandSignIcon },
  { id: 'recognition-history', label: 'Recognition History', Icon: HistoryIcon },
  { id: 'vocabulary', label: 'Supported Vocabulary', Icon: BookOpenIcon },
  { id: 'about', label: 'About', Icon: InfoIcon },
];

/**
 * Compact primary sidebar navigation with active recognition session progress
 * and completion notifications persisting across internal page changes.
 *
 * @param {{
 *   activePage: string;
 *   mobileOpen: boolean;
 *   onSelectPage: (pageId: string) => void;
 *   onCloseMobile: () => void;
 *   statusSlot?: import('react').ReactNode;
 * }} props
 */
export default function Sidebar({
  activePage,
  mobileOpen,
  onSelectPage,
  onCloseMobile,
  statusSlot,
}) {
  const {
    isRecognizing,
    elapsedMs,
    completionNotice,
    clearCompletionNotice,
  } = useRecognitionSession();

  const handleSelect = (pageId) => {
    onSelectPage(pageId);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen ? (
        <div
          className="sidebar-backdrop"
          role="presentation"
          onClick={onCloseMobile}
        />
      ) : null}

      <aside
        className={`sidebar no-print${mobileOpen ? ' sidebar--open' : ''}`}
        aria-label="Primary navigation"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand">
            <BrandWaveLogo size={28} />
            <span className="brand-wordmark">SignMotion</span>
          </div>
          <button
            type="button"
            className="icon-btn sidebar-close"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
          >
            <XIcon size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          <span className="sidebar-section-label">Workspace</span>
          {PRIMARY_NAV_ITEMS.map((item) => {
            const isActive =
              activePage === item.id ||
              (item.id === 'about' &&
                (activePage === 'motion-analysis' || activePage === 'motion-history'));
            const Icon = item.Icon;
            return (
              <button
                key={item.id}
                type="button"
                className={`nav-link${isActive ? ' nav-link--active' : ''}`}
                aria-current={activePage === item.id ? 'page' : undefined}
                onClick={() => handleSelect(item.id)}
              >
                <Icon size={16} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {isRecognizing ? (
          <div className="sidebar-session-wrap" role="status" aria-live="polite">
            <div className="sidebar-session-card sidebar-session-card--busy">
              <div className="sidebar-session-head">
                <span className="spinner sidebar-spinner" aria-hidden="true" />
                <div className="sidebar-session-copy">
                  <strong className="sidebar-session-title">Recognition in progress</strong>
                  <span className="sidebar-session-meta tabular-nums">
                    Elapsed: {formatProcessingDuration(elapsedMs)}
                  </span>
                </div>
              </div>
              {activePage !== 'recognition' ? (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm sidebar-session-btn"
                  onClick={() => handleSelect('recognition')}
                >
                  Return to session
                </button>
              ) : null}
            </div>
          </div>
        ) : completionNotice && activePage !== 'recognition' ? (
          <div className="sidebar-session-wrap" role="status" aria-live="polite">
            <div
              className={`sidebar-session-card ${
                completionNotice.type === 'error'
                  ? 'sidebar-session-card--error'
                  : 'sidebar-session-card--done'
              }`}
            >
              <div className="sidebar-session-head">
                {completionNotice.type === 'error' ? (
                  <InfoIcon size={15} />
                ) : (
                  <CheckCircleIcon size={15} />
                )}
                <div className="sidebar-session-copy">
                  <strong className="sidebar-session-title">
                    {completionNotice.type === 'error'
                      ? 'Recognition failed'
                      : 'Recognition complete'}
                  </strong>
                  <span className="sidebar-session-meta">
                    {completionNotice.type === 'error'
                      ? 'Open session to inspect error'
                      : completionNotice.predictedSign
                        ? `Predicted: ${completionNotice.predictedSign}`
                        : 'Saved to history'}
                  </span>
                </div>
                <button
                  type="button"
                  className="icon-btn icon-btn--xs"
                  onClick={clearCompletionNotice}
                  aria-label="Dismiss notification"
                >
                  <XIcon size={13} />
                </button>
              </div>
              <button
                type="button"
                className="btn btn-primary btn-sm sidebar-session-btn"
                onClick={() => handleSelect('recognition')}
              >
                {completionNotice.type === 'error' ? 'View Session' : 'View Result'}
              </button>
            </div>
          </div>
        ) : null}

        {statusSlot ? <div className="sidebar-footer">{statusSlot}</div> : null}
      </aside>
    </>
  );
}
