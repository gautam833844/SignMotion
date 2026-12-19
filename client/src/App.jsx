import { useCallback, useEffect, useState } from 'react';
import AccessibilitySettingsModal from './components/AccessibilitySettingsModal.jsx';
import BackendStatusIndicator from './components/BackendStatusIndicator.jsx';
import {
  ActivityIcon,
  HandSignIcon,
  HistoryIcon,
  MenuIcon,
  MonitorIcon,
  MoonIcon,
  SlidersIcon,
  SunIcon,
} from './components/Icons.jsx';
import Sidebar from './components/Sidebar.jsx';
import { RecognitionSessionProvider } from './context/RecognitionSessionContext.jsx';
import AboutPage from './pages/AboutPage.jsx';
import HistoryPage from './pages/HistoryPage.jsx';
import NewAnalysisPage from './pages/NewAnalysisPage.jsx';
import RecognitionHistoryPage from './pages/RecognitionHistoryPage.jsx';
import SignRecognitionPage from './pages/SignRecognitionPage.jsx';
import VocabularyPage from './pages/VocabularyPage.jsx';
import {
  DEFAULT_PREFERENCES,
  applyPreferencesToDocument,
  loadPreferences,
  savePreferences,
} from './utils/settings.js';

const PAGE_TITLES = {
  recognition: 'Sign Language to Text',
  'recognition-history': 'Recognition History',
  vocabulary: 'Supported ISL Vocabulary',
  'motion-analysis': 'Motion Analysis (Diagnostics)',
  'motion-history': 'Motion Analysis History',
  about: 'About SignMotion',
};

const THEME_CYCLE = ['system', 'light', 'dark'];

export default function App() {
  const [activePage, setActivePage] = useState('recognition');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [engineStatus, setEngineStatus] = useState(null);
  const [preferences, setPreferences] = useState(() => loadPreferences());

  useEffect(() => {
    applyPreferencesToDocument(preferences);
    savePreferences(preferences);
  }, [preferences]);

  useEffect(() => {
    if (preferences.themeMode !== 'system' || typeof window.matchMedia !== 'function') {
      return undefined;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      applyPreferencesToDocument(preferences);
    };

    mediaQuery.addEventListener?.('change', handleChange);
    return () => mediaQuery.removeEventListener?.('change', handleChange);
  }, [preferences]);

  const handleUpdatePreferences = useCallback((patch) => {
    setPreferences((prev) => ({ ...prev, ...patch }));
  }, []);

  const handleResetPreferences = useCallback(() => {
    setPreferences({ ...DEFAULT_PREFERENCES });
  }, []);

  const handleCycleTheme = () => {
    const currentIndex = THEME_CYCLE.indexOf(preferences.themeMode);
    const nextMode = THEME_CYCLE[(currentIndex + 1) % THEME_CYCLE.length];
    handleUpdatePreferences({ themeMode: nextMode });
  };

  const handleNavigate = useCallback((targetId) => {
    if (targetId === 'new-analysis') {
      setActivePage('motion-analysis');
    } else if (targetId === 'history') {
      setActivePage('motion-history');
    } else {
      setActivePage(targetId);
    }
  }, []);

  const ThemeIcon =
    preferences.themeMode === 'light'
      ? SunIcon
      : preferences.themeMode === 'dark'
        ? MoonIcon
        : MonitorIcon;

  const themeLabel =
    preferences.themeMode === 'light'
      ? 'Light'
      : preferences.themeMode === 'dark'
        ? 'Dark'
        : 'System';

  const renderPage = () => {
    if (activePage === 'recognition-history') {
      return <RecognitionHistoryPage preferences={preferences} onNavigate={handleNavigate} />;
    }
    if (activePage === 'vocabulary') {
      return <VocabularyPage />;
    }
    if (activePage === 'motion-analysis') {
      return (
        <div className="page-stack">
          <div className="subnav-tabs no-print" role="tablist" aria-label="Diagnostics views">
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="subnav-tab subnav-tab--active"
              onClick={() => handleNavigate('motion-analysis')}
            >
              <ActivityIcon size={14} />
              <span>Analyze Motion</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="false"
              className="subnav-tab"
              onClick={() => handleNavigate('motion-history')}
            >
              <HistoryIcon size={14} />
              <span>Motion History</span>
            </button>
          </div>
          <NewAnalysisPage onNavigate={handleNavigate} />
        </div>
      );
    }
    if (activePage === 'motion-history') {
      return (
        <div className="page-stack">
          <div className="subnav-tabs no-print" role="tablist" aria-label="Diagnostics views">
            <button
              type="button"
              role="tab"
              aria-selected="false"
              className="subnav-tab"
              onClick={() => handleNavigate('motion-analysis')}
            >
              <ActivityIcon size={14} />
              <span>Analyze Motion</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected="true"
              className="subnav-tab subnav-tab--active"
              onClick={() => handleNavigate('motion-history')}
            >
              <HistoryIcon size={14} />
              <span>Motion History</span>
            </button>
          </div>
          <HistoryPage onNavigate={handleNavigate} />
        </div>
      );
    }
    if (activePage === 'about') {
      return <AboutPage onNavigate={handleNavigate} />;
    }
    return (
      <SignRecognitionPage
        engineStatus={engineStatus}
        preferences={preferences}
        onNavigate={handleNavigate}
      />
    );
  };

  return (
    <RecognitionSessionProvider>
      <div className="app-shell">
      <Sidebar
        activePage={activePage}
        mobileOpen={mobileNavOpen}
        onSelectPage={handleNavigate}
        onCloseMobile={() => setMobileNavOpen(false)}
        statusSlot={<BackendStatusIndicator onStatusChange={setEngineStatus} />}
      />

      <div className="workspace-column">
        <header className="topbar no-print">
          <div className="topbar-left">
            <button
              type="button"
              className="icon-btn mobile-menu-btn"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
            >
              <MenuIcon size={18} />
            </button>
            <h1 className="topbar-title">{PAGE_TITLES[activePage]}</h1>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={handleCycleTheme}
              aria-label={`Switch theme (current: ${themeLabel})`}
              title={`Theme: ${themeLabel} (click to switch)`}
            >
              <ThemeIcon size={14} />
              <span className="hide-xs">{themeLabel}</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open accessibility and display settings"
            >
              <SlidersIcon size={14} />
              <span className="hide-xs">Accessibility</span>
            </button>

            {activePage !== 'recognition' ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => handleNavigate('recognition')}
              >
                <HandSignIcon size={14} />
                <span>Sign to Text</span>
              </button>
            ) : null}
          </div>
        </header>

        <main className="main-content">{renderPage()}</main>
      </div>

      <AccessibilitySettingsModal
        open={settingsOpen}
        preferences={preferences}
        onUpdatePreferences={handleUpdatePreferences}
        onResetPreferences={handleResetPreferences}
        onClose={() => setSettingsOpen(false)}
      />
      </div>
    </RecognitionSessionProvider>
  );
}
