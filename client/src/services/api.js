const DEFAULT_API_BASE_URL = 'http://localhost:5000';

/**
 * Resolve configured API base URL without trailing slash.
 * @returns {string}
 */
export function getApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL;
  const base = typeof configured === 'string' && configured.trim() ? configured.trim() : DEFAULT_API_BASE_URL;
  return base.replace(/\/+$/, '');
}

/**
 * Structured frontend API error with HTTP status and abort distinction.
 */
export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number; isAborted?: boolean; isNetworkError?: boolean; payload?: unknown }} [options]
   */
  constructor(message, { status = 0, isAborted = false, isNetworkError = false, payload = null } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.isAborted = isAborted;
    this.isNetworkError = isNetworkError;
    this.payload = payload;
  }
}

/**
 * Execute a Fetch request and validate JSON response payloads.
 * @param {string} path
 * @param {RequestInit & { allowStatusCodes?: number[] }} [options]
 * @returns {Promise<{ status: number; data: any }>}
 */
async function requestJson(path, { allowStatusCodes = [], ...fetchOptions } = {}) {
  const url = `${getApiBaseUrl()}${path}`;
  let response;

  try {
    response = await fetch(url, fetchOptions);
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('Request was cancelled.', { isAborted: true });
    }
    throw new ApiError(
      'Unable to reach the SignMotion backend. Ensure the API server is running locally.',
      { isNetworkError: true }
    );
  }

  let parsedBody;
  try {
    parsedBody = await response.json();
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new ApiError('Request was cancelled.', { isAborted: true });
    }
    throw new ApiError('Received an invalid response from the backend service.', {
      status: response.status,
    });
  }

  if (!parsedBody || typeof parsedBody !== 'object') {
    throw new ApiError('Backend response format was unexpected.', {
      status: response.status,
    });
  }

  const isAllowed = response.ok || allowStatusCodes.includes(response.status);
  if (!isAllowed) {
    const serverMessage =
      typeof parsedBody.message === 'string' && parsedBody.message.trim()
        ? parsedBody.message
        : `Request failed with status ${response.status}.`;
    throw new ApiError(serverMessage, {
      status: response.status,
      payload: parsedBody,
    });
  }

  return { status: response.status, data: parsedBody };
}

/**
 * Check Express API liveness via GET /api/health.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchHealthStatus({ signal } = {}) {
  const { data } = await requestJson('/api/health', { method: 'GET', signal });
  return data;
}

/**
 * Check MongoDB readiness via GET /api/ready (returns 200 or 503 JSON).
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchReadinessStatus({ signal } = {}) {
  const { status, data } = await requestJson('/api/ready', {
    method: 'GET',
    signal,
    allowStatusCodes: [503],
  });
  return { httpStatus: status, ...data };
}

/**
 * Upload a video file for motion analysis and persistence via POST /api/analyses.
 * @param {File} file
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function createAnalysis(file, { signal } = {}) {
  const formData = new FormData();
  formData.append('video', file);

  const { data } = await requestJson('/api/analyses', {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!data.data || typeof data.data !== 'object') {
    throw new ApiError('Analysis response did not contain result data.');
  }

  return data.data;
}

/**
 * Retrieve paginated analysis history via GET /api/analyses.
 * @param {{ page?: number; limit?: number; signal?: AbortSignal }} [params]
 */
export async function fetchAnalyses({ page = 1, limit = 10, signal } = {}) {
  const searchParams = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  const { data } = await requestJson(`/api/analyses?${searchParams.toString()}`, {
    method: 'GET',
    signal,
  });

  return {
    items: Array.isArray(data.data) ? data.data : [],
    pagination: data.pagination ?? {
      page,
      limit,
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPrevPage: false,
    },
  };
}

/**
 * Retrieve complete analysis details including motionTimeline via GET /api/analyses/:id.
 * @param {string} id
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchAnalysisById(id, { signal } = {}) {
  const encodedId = encodeURIComponent(id);
  const { data } = await requestJson(`/api/analyses/${encodedId}`, {
    method: 'GET',
    signal,
  });

  if (!data.data || typeof data.data !== 'object') {
    throw new ApiError('Analysis detail response was empty.');
  }

  return data.data;
}

/**
 * Delete an analysis record by ID via DELETE /api/analyses/:id.
 * @param {string} id
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function deleteAnalysisById(id, { signal } = {}) {
  const encodedId = encodeURIComponent(id);
  const { data } = await requestJson(`/api/analyses/${encodedId}`, {
    method: 'DELETE',
    signal,
  });
  return data;
}

/**
 * Check Python ISL sign recognition worker readiness via GET /api/recognition/status.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchRecognitionStatus({ signal } = {}) {
  const { data } = await requestJson('/api/recognition/status', {
    method: 'GET',
    signal,
  });
  return data.data ?? null;
}

/**
 * Upload an MP4 or WebM clip for isolated ISL sign recognition via POST /api/recognition/analyze.
 * Does not impose an artificial client-side abort timeout so queued requests can wait cleanly.
 *
 * @param {File} file
 * @param {{
 *   language?: string;
 *   mode?: string;
 *   trimStartSeconds?: number | null;
 *   trimEndSeconds?: number | null;
 *   signal?: AbortSignal;
 * }} [options]
 */
export async function recognizeSignVideo(
  file,
  {
    language = 'ISL',
    mode = 'isolated',
    trimStartSeconds = null,
    trimEndSeconds = null,
    signal,
  } = {}
) {
  const formData = new FormData();
  formData.append('language', language);
  formData.append('mode', mode);
  if (
    Number.isFinite(trimStartSeconds) &&
    Number.isFinite(trimEndSeconds) &&
    trimEndSeconds > trimStartSeconds
  ) {
    formData.append('trimStartSeconds', String(trimStartSeconds));
    formData.append('trimEndSeconds', String(trimEndSeconds));
  }
  formData.append('video', file);

  const { data } = await requestJson('/api/recognition/analyze', {
    method: 'POST',
    body: formData,
    signal,
  });

  if (!data.data || typeof data.data !== 'object') {
    throw new ApiError('Sign recognition response did not contain result data.');
  }

  return {
    message: data.message || '',
    record: data.data,
  };
}

/**
 * Ephemerally inspect an uploaded clip for long leading/trailing inactive footage and suggest
 * an optional trim window via POST /api/recognition/suggest-trim.
 *
 * @param {File} file
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function inspectTrimSuggestion(file, { signal } = {}) {
  const formData = new FormData();
  formData.append('video', file);

  const { data } = await requestJson('/api/recognition/suggest-trim', {
    method: 'POST',
    body: formData,
    signal,
  });

  return data.data ?? null;
}

/**
 * Fetch the actual 263 INCLUDE vocabulary glosses via GET /api/recognition/vocabulary.
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchRecognitionVocabulary({ signal } = {}) {
  const { data } = await requestJson('/api/recognition/vocabulary', {
    method: 'GET',
    signal,
  });
  return data.data;
}

/**
 * Fetch paginated sign recognition history via GET /api/recognition/records.
 * Supports complete-collection search and status filtering.
 * @param {{ page?: number; limit?: number; search?: string; status?: string; signal?: AbortSignal }} [params]
 */
export async function fetchRecognitionRecords({
  page = 1,
  limit = 10,
  search = '',
  status = '',
  signal,
} = {}) {
  const searchParams = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });
  if (typeof search === 'string' && search.trim()) {
    searchParams.set('search', search.trim());
  }
  if (typeof status === 'string' && status.trim() && status !== 'ALL') {
    searchParams.set('status', status.trim());
  }

  const { data } = await requestJson(`/api/recognition/records?${searchParams.toString()}`, {
    method: 'GET',
    signal,
  });

  return {
    items: Array.isArray(data.data) ? data.data : [],
    pagination: data.pagination ?? {
      page,
      limit,
      totalItems: 0,
      totalPages: 0,
      hasNextPage: false,
      hasPrevPage: false,
    },
  };
}

/**
 * Fetch complete recognition report details via GET /api/recognition/records/:id.
 * @param {string} id
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function fetchRecognitionById(id, { signal } = {}) {
  const encodedId = encodeURIComponent(id);
  const { data } = await requestJson(`/api/recognition/records/${encodedId}`, {
    method: 'GET',
    signal,
  });

  if (!data.data || typeof data.data !== 'object') {
    throw new ApiError('Recognition detail response was empty.');
  }

  return data.data;
}

/**
 * Save deliberate user-confirmed communication text via PATCH /api/recognition/records/:id.
 * Preserves the original backend model prediction independently.
 * @param {string} id
 * @param {{ confirmedText: string; confirmationSource: 'predicted' | 'alternative' | 'manual' }} payload
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function confirmRecognitionText(
  id,
  { confirmedText, confirmationSource },
  { signal } = {}
) {
  const encodedId = encodeURIComponent(id);
  const { data } = await requestJson(`/api/recognition/records/${encodedId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirmedText, confirmationSource }),
    signal,
  });

  if (!data.data || typeof data.data !== 'object') {
    throw new ApiError('Recognition confirmation response was empty.');
  }

  return data.data;
}

/**
 * Delete a recognition history record via DELETE /api/recognition/records/:id.
 * @param {string} id
 * @param {{ signal?: AbortSignal }} [options]
 */
export async function deleteRecognitionById(id, { signal } = {}) {
  const encodedId = encodeURIComponent(id);
  const { data } = await requestJson(`/api/recognition/records/${encodedId}`, {
    method: 'DELETE',
    signal,
  });
  return data;
}
