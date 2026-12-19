import { createContext, useContext } from 'react';

export const RecognitionSessionContext = createContext(null);

/**
 * Consume persistent app-level recognition session state.
 */
export function useRecognitionSession() {
  const ctx = useContext(RecognitionSessionContext);
  if (!ctx) {
    throw new Error('useRecognitionSession must be used inside RecognitionSessionProvider');
  }
  return ctx;
}
