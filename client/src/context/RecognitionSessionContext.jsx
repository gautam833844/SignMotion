import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RecognitionSessionContext } from './useRecognitionSession.js';
import { inspectTrimSuggestion, recognizeSignVideo } from '../services/api.js';
import { formatDuration } from '../utils/formatters.js';
import {
  MAX_VIDEO_DURATION_SECONDS,
  validateSelectedVideoFile,
  validateVideoDuration,
} from '../utils/videoValidation.js';

/**
 * Application-level recognition session provider.
 * Keeps selected file, persistent object URL preview, trim selection, smart trim suggestions,
 * active API request, elapsed processing timer, results, and errors alive across internal
 * page navigation (note: browser reload or closing the tab ends in-memory browser sessions).
 *
 * @param {{ children: import('react').ReactNode }} props
 */
export function RecognitionSessionProvider({ children }) {
  const [selectedFile, setSelectedFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [videoDuration, setVideoDuration] = useState(null);
  const [language, setLanguage] = useState('ISL');
  const [mode, setMode] = useState('isolated');

  const [trimEnabled, setTrimEnabled] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(5);
  const [trimSuggestion, setTrimSuggestion] = useState(null);
  const [isCheckingTrim, setIsCheckingTrim] = useState(false);
  const [trimSuggestionDismissed, setTrimSuggestionDismissed] = useState(false);

  const [validationError, setValidationError] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [isRecognizing, setIsRecognizing] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recognitionRecord, setRecognitionRecord] = useState(null);
  const [completionNotice, setCompletionNotice] = useState(null);
  const [historyRefreshToken, setHistoryRefreshToken] = useState(0);

  const activeRequestIdRef = useRef(0);
  const abortControllerRef = useRef(null);
  const trimRequestIdRef = useRef(0);
  const trimAbortRef = useRef(null);
  const previewUrlRef = useRef(null);
  const durationInitializedForUrlRef = useRef(null);
  const isMountedRef = useRef(true);

  const revokeCurrentPreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  // Revoke any retained object URL or cancel in-flight calls strictly when the whole app unmounts.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      trimAbortRef.current?.abort();
      abortControllerRef.current?.abort();
      revokeCurrentPreview();
    };
  }, [revokeCurrentPreview]);

  // App-wide live elapsed timer independent of current page mount state.
  useEffect(() => {
    if (!isRecognizing) {
      return undefined;
    }

    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedMs(Date.now() - startedAt);
    }, 100);

    return () => clearInterval(timer);
  }, [isRecognizing]);

  const maxTrimCeiling = useMemo(
    () =>
      videoDuration && Number.isFinite(videoDuration)
        ? Math.min(MAX_VIDEO_DURATION_SECONDS, Number(videoDuration.toFixed(2)))
        : MAX_VIDEO_DURATION_SECONDS,
    [videoDuration]
  );

  const trimError = useMemo(() => {
    if (!trimEnabled) {
      return null;
    }
    const invalid =
      !Number.isFinite(trimStart) ||
      !Number.isFinite(trimEnd) ||
      trimStart < 0 ||
      trimEnd <= trimStart ||
      trimEnd - trimStart < 0.2 ||
      trimEnd > maxTrimCeiling + 0.05;

    return invalid
      ? `Trim range must be at least 0.2s within 0s–${formatDuration(maxTrimCeiling)}.`
      : null;
  }, [trimEnabled, trimStart, trimEnd, maxTrimCeiling]);

  const selectedAnalysisDuration = useMemo(() => {
    if (trimEnabled && !trimError && Number.isFinite(trimEnd) && Number.isFinite(trimStart)) {
      return Math.max(0, Number((trimEnd - trimStart).toFixed(2)));
    }
    if (videoDuration && Number.isFinite(videoDuration)) {
      return Number(videoDuration.toFixed(2));
    }
    return null;
  }, [trimEnabled, trimError, trimStart, trimEnd, videoDuration]);

  const selectFile = useCallback(
    (file) => {
      if (isRecognizing) {
        return;
      }

      trimAbortRef.current?.abort();
      trimAbortRef.current = null;
      const currentTrimId = ++trimRequestIdRef.current;

      // Invalidate any stale in-flight response token and clear the previous video's result/errors
      // while leaving previously saved MongoDB history records untouched.
      activeRequestIdRef.current += 1;
      setRecognitionRecord(null);
      setApiError(null);
      setCompletionNotice(null);
      setTrimEnabled(false);
      setTrimStart(0);
      setTrimEnd(5);
      setVideoDuration(null);
      setTrimSuggestion(null);
      setTrimSuggestionDismissed(false);
      setIsCheckingTrim(false);

      const check = validateSelectedVideoFile(file);
      if (!check.valid) {
        revokeCurrentPreview();
        setSelectedFile(null);
        setPreviewUrl(null);
        setValidationError(check.error);
        return;
      }

      revokeCurrentPreview();
      const nextUrl = URL.createObjectURL(file);
      previewUrlRef.current = nextUrl;

      setValidationError(null);
      setSelectedFile(file);
      setPreviewUrl(nextUrl);
      durationInitializedForUrlRef.current = null;

      // Run lightweight FFmpeg inactivity inspection to surface optional smart trim suggestions.
      const trimController = new AbortController();
      trimAbortRef.current = trimController;
      setIsCheckingTrim(true);

      inspectTrimSuggestion(file, { signal: trimController.signal })
        .then((suggestion) => {
          if (!isMountedRef.current || trimRequestIdRef.current !== currentTrimId) {
            return;
          }
          setTrimSuggestion(suggestion);
        })
        .catch(() => {
          if (!isMountedRef.current || trimRequestIdRef.current !== currentTrimId) {
            return;
          }
          // Non-blocking UX helper: ignore inspection failure without interrupting manual analysis.
          setTrimSuggestion(null);
        })
        .finally(() => {
          if (trimAbortRef.current === trimController) {
            trimAbortRef.current = null;
          }
          if (isMountedRef.current && trimRequestIdRef.current === currentTrimId) {
            setIsCheckingTrim(false);
          }
        });
    },
    [isRecognizing, revokeCurrentPreview]
  );

  const handleDurationDetected = useCallback((durationSeconds) => {
    setVideoDuration(durationSeconds);

    // Initialize trim bounds only once per newly selected clip so navigating back does not reset custom trim edits.
    if (durationInitializedForUrlRef.current !== previewUrlRef.current) {
      durationInitializedForUrlRef.current = previewUrlRef.current;
      setTrimStart(0);
      setTrimEnd(Number(durationSeconds.toFixed(1)));
    }

    const durationCheck = validateVideoDuration(durationSeconds);
    if (!durationCheck.valid) {
      setValidationError(durationCheck.error);
    }
  }, []);

  const clearSelection = useCallback(() => {
    if (isRecognizing) {
      return;
    }

    trimAbortRef.current?.abort();
    trimAbortRef.current = null;
    trimRequestIdRef.current += 1;

    revokeCurrentPreview();
    durationInitializedForUrlRef.current = null;
    setSelectedFile(null);
    setPreviewUrl(null);
    setVideoDuration(null);
    setTrimEnabled(false);
    setTrimStart(0);
    setTrimEnd(5);
    setTrimSuggestion(null);
    setTrimSuggestionDismissed(false);
    setIsCheckingTrim(false);
    setRecognitionRecord(null);
    setCompletionNotice(null);
    setValidationError(null);
    setApiError(null);
  }, [isRecognizing, revokeCurrentPreview]);

  const applySuggestedTrim = useCallback(() => {
    if (isRecognizing || !trimSuggestion?.shouldSuggest) {
      return;
    }
    setTrimEnabled(true);
    setTrimStart(Number(trimSuggestion.suggestedStartSeconds));
    setTrimEnd(Number(trimSuggestion.suggestedEndSeconds));
  }, [isRecognizing, trimSuggestion]);

  const dismissTrimSuggestion = useCallback(() => {
    setTrimSuggestionDismissed(true);
  }, []);

  const updateLanguage = useCallback((nextLang) => {
    setLanguage(nextLang);
    setApiError(null);
  }, []);

  const updateMode = useCallback((nextMode) => {
    setMode(nextMode);
    setApiError(null);
  }, []);

  const cancelRecognition = useCallback(() => {
    abortControllerRef.current?.abort();
  }, []);

  const clearCompletionNotice = useCallback(() => {
    setCompletionNotice(null);
  }, []);

  const startRecognition = useCallback(async () => {
    if (!selectedFile || validationError || trimError || isRecognizing) {
      return;
    }

    trimAbortRef.current?.abort();
    trimAbortRef.current = null;
    setIsCheckingTrim(false);

    const requestId = ++activeRequestIdRef.current;
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setIsRecognizing(true);
    setElapsedMs(0);
    setApiError(null);
    setCompletionNotice(null);

    try {
      const { record } = await recognizeSignVideo(selectedFile, {
        language,
        mode,
        ...(trimEnabled ? { trimStartSeconds: trimStart, trimEndSeconds: trimEnd } : {}),
        signal: controller.signal,
      });

      if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
        return;
      }

      setRecognitionRecord(record);
      setHistoryRefreshToken((n) => n + 1);
      setCompletionNotice({
        type: 'success',
        recognitionStatus: record.recognitionStatus,
        predictedSign: record.predictedSign,
        completedAt: Date.now(),
      });
    } catch (err) {
      if (!isMountedRef.current || activeRequestIdRef.current !== requestId) {
        return;
      }

      let message;
      if (err?.isAborted) {
        message = 'Recognition was cancelled.';
      } else if (err?.status === 503) {
        message =
          err?.message ||
          'The sign recognition engine is busy or unavailable. Please try again shortly.';
      } else if (err?.status === 504) {
        message =
          'Processing exceeded the server timeout limit. For long clips with pauses, try trimming to the active sign.';
      } else {
        message = err?.message || 'Unable to process the selected video.';
      }

      setApiError(message);
      if (!err?.isAborted) {
        setCompletionNotice({
          type: 'error',
          message,
          completedAt: Date.now(),
        });
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
      if (isMountedRef.current && activeRequestIdRef.current === requestId) {
        setIsRecognizing(false);
      }
    }
  }, [
    selectedFile,
    validationError,
    trimError,
    isRecognizing,
    language,
    mode,
    trimEnabled,
    trimStart,
    trimEnd,
  ]);

  const handleRecordUpdated = useCallback((updatedRecord) => {
    setRecognitionRecord(updatedRecord);
    setHistoryRefreshToken((n) => n + 1);
  }, []);

  const value = {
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
    completionNotice,
    historyRefreshToken,
    selectFile,
    handleDurationDetected,
    clearSelection,
    setLanguage: updateLanguage,
    setMode: updateMode,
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
  };

  return (
    <RecognitionSessionContext.Provider value={value}>
      {children}
    </RecognitionSessionContext.Provider>
  );
}
