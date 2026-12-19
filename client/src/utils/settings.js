const STORAGE_KEY = 'signmotion.preferences.v1';

export const DEFAULT_PREFERENCES = Object.freeze({
  themeMode: 'system', // 'light' | 'dark' | 'system'
  textScale: 'normal', // 'normal' | 'large' | 'xlarge'
  speechRate: 1.0, // 0.75 .. 1.5
  speechVoiceURI: '', // '' for browser default
  reducedMotion: false,
});

/**
 * Safely read persisted non-sensitive display/accessibility preferences from localStorage.
 * @returns {typeof DEFAULT_PREFERENCES}
 */
export function loadPreferences() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { ...DEFAULT_PREFERENCES };
    }
    const parsed = JSON.parse(raw);
    const themeMode = ['light', 'dark', 'system'].includes(parsed?.themeMode)
      ? parsed.themeMode
      : DEFAULT_PREFERENCES.themeMode;
    const textScale = ['normal', 'large', 'xlarge'].includes(parsed?.textScale)
      ? parsed.textScale
      : DEFAULT_PREFERENCES.textScale;
    const rawRate = Number(parsed?.speechRate);
    const speechRate =
      Number.isFinite(rawRate) && rawRate >= 0.7 && rawRate <= 1.6
        ? Number(rawRate.toFixed(2))
        : DEFAULT_PREFERENCES.speechRate;
    const speechVoiceURI =
      typeof parsed?.speechVoiceURI === 'string' ? parsed.speechVoiceURI : '';
    const reducedMotion = Boolean(parsed?.reducedMotion);

    return {
      themeMode,
      textScale,
      speechRate,
      speechVoiceURI,
      reducedMotion,
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/**
 * Persist non-sensitive UI preferences cleanly to localStorage.
 * @param {typeof DEFAULT_PREFERENCES} prefs
 */
export function savePreferences(prefs) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage errors when browser storage is restricted.
  }
}

/**
 * Resolve system preference cleanly.
 * @param {'light' | 'dark' | 'system'} themeMode
 * @returns {'light' | 'dark'}
 */
export function resolveThemeMode(themeMode) {
  if (themeMode === 'light' || themeMode === 'dark') {
    return themeMode;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

/**
 * Apply theme, text scale, and reduced-motion attributes to <html>.
 * @param {typeof DEFAULT_PREFERENCES} prefs
 * @returns {'light' | 'dark'}
 */
export function applyPreferencesToDocument(prefs) {
  const resolvedTheme = resolveThemeMode(prefs.themeMode);
  const root = document.documentElement;
  root.setAttribute('data-theme', resolvedTheme);
  root.setAttribute('data-theme-mode', prefs.themeMode);
  root.setAttribute('data-text-scale', prefs.textScale || 'normal');
  if (prefs.reducedMotion) {
    root.setAttribute('data-reduced-motion', 'true');
  } else {
    root.removeAttribute('data-reduced-motion');
  }
  return resolvedTheme;
}
