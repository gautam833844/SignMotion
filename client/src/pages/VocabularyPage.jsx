import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ErrorMessage from '../components/ErrorMessage.jsx';
import { InfoIcon, RefreshIcon, SearchIcon } from '../components/Icons.jsx';
import LoadingIndicator from '../components/LoadingIndicator.jsx';
import { fetchRecognitionVocabulary } from '../services/api.js';

/**
 * Searchable, sortable browser of the actual 263 pretrained INCLUDE ISL gloss labels.
 */
export default function VocabularyPage() {
  const [vocabulary, setVocabulary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedLetter, setSelectedLetter] = useState('ALL');
  const [sortOrder, setSortOrder] = useState('alpha-asc');

  const abortRef = useRef(null);

  const loadVocabulary = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const data = await fetchRecognitionVocabulary({ signal: controller.signal });
      if (!controller.signal.aborted) {
        setVocabulary(data);
      }
    } catch (err) {
      if (!err?.isAborted && !controller.signal.aborted) {
        setError(err?.message || 'Unable to load supported sign vocabulary.');
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadVocabulary();
    }, 0);

    return () => {
      clearTimeout(timer);
      abortRef.current?.abort();
    };
  }, [loadVocabulary]);

  const availableLetters = useMemo(() => {
    if (!vocabulary?.items) {
      return [];
    }
    const letters = new Set();
    for (const item of vocabulary.items) {
      const ch = item.label?.trim().charAt(0).toUpperCase();
      if (ch && /[A-Z]/.test(ch)) {
        letters.add(ch);
      }
    }
    return Array.from(letters).sort();
  }, [vocabulary]);

  const filteredItems = useMemo(() => {
    const items = vocabulary?.items || [];
    const normalizedQuery = query.trim().toLowerCase();

    const filtered = items.filter((item) => {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) {
        return false;
      }
      if (
        selectedLetter !== 'ALL' &&
        item.label.trim().charAt(0).toUpperCase() !== selectedLetter
      ) {
        return false;
      }
      if (normalizedQuery) {
        const matchLabel = item.label.toLowerCase().includes(normalizedQuery);
        const matchCategory = item.category.toLowerCase().includes(normalizedQuery);
        const matchRaw = item.rawGloss.toLowerCase().includes(normalizedQuery);
        if (!matchLabel && !matchCategory && !matchRaw) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered];
    if (sortOrder === 'alpha-asc') {
      sorted.sort((a, b) => a.label.localeCompare(b.label));
    } else if (sortOrder === 'alpha-desc') {
      sorted.sort((a, b) => b.label.localeCompare(a.label));
    } else {
      sorted.sort((a, b) => a.classId - b.classId);
    }
    return sorted;
  }, [vocabulary, query, selectedCategory, selectedLetter, sortOrder]);

  return (
    <div className="page-stack">
      <div className="history-toolbar">
        <div>
          <h2 className="section-title">Supported ISL Vocabulary</h2>
          <p className="muted-text tabular-nums">
            {vocabulary
              ? `${vocabulary.totalCount} isolated Indian Sign Language (ISL) word glosses from INCLUDE`
              : 'Loading pretrained model vocabulary...'}
          </p>
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={loading}
          onClick={() => void loadVocabulary()}
        >
          <RefreshIcon size={14} />
          <span>Refresh</span>
        </button>
      </div>

      <div className="scope-callout">
        <InfoIcon size={15} />
        <p>
          These are the exact {vocabulary?.totalCount ?? 263} isolated word glosses supported by the
          pretrained OpenHands SL-GCN checkpoint. Signs outside this list, continuous sentences,
          ASL, and JSL are unsupported.
        </p>
      </div>

      {error ? (
        <ErrorMessage
          title="Vocabulary Load Error"
          message={error}
          onRetry={() => void loadVocabulary()}
        />
      ) : null}

      {loading ? (
        <LoadingIndicator message="Loading 263 ISL gloss labels from backend..." />
      ) : vocabulary ? (
        <>
          <section className="card vocab-controls-card" aria-label="Vocabulary filters">
            <div className="vocab-filter-grid">
              <div className="search-input-wrap">
                <SearchIcon size={15} />
                <label htmlFor="vocab-search" className="sr-only">
                  Search supported sign labels
                </label>
                <input
                  id="vocab-search"
                  type="search"
                  className="text-input text-input--search"
                  placeholder="Search sign word or category..."
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                />
              </div>

              <div className="form-field">
                <label htmlFor="vocab-category" className="sr-only">
                  Filter by category
                </label>
                <select
                  id="vocab-category"
                  className="select-input"
                  value={selectedCategory}
                  onChange={(event) => setSelectedCategory(event.target.value)}
                >
                  <option value="ALL">All Categories ({vocabulary.categories.length})</option>
                  {vocabulary.categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label htmlFor="vocab-sort" className="sr-only">
                  Sort vocabulary
                </label>
                <select
                  id="vocab-sort"
                  className="select-input"
                  value={sortOrder}
                  onChange={(event) => setSortOrder(event.target.value)}
                >
                  <option value="alpha-asc">Alphabetical (A → Z)</option>
                  <option value="alpha-desc">Alphabetical (Z → A)</option>
                  <option value="class-id">Model Class ID (0 → 262)</option>
                </select>
              </div>
            </div>

            <div className="alpha-bar" role="group" aria-label="Filter vocabulary by starting letter">
              <button
                type="button"
                className={`alpha-chip${selectedLetter === 'ALL' ? ' alpha-chip--active' : ''}`}
                onClick={() => setSelectedLetter('ALL')}
              >
                All
              </button>
              {availableLetters.map((letter) => (
                <button
                  key={letter}
                  type="button"
                  className={`alpha-chip${selectedLetter === letter ? ' alpha-chip--active' : ''}`}
                  onClick={() => setSelectedLetter(letter)}
                >
                  {letter}
                </button>
              ))}
            </div>
          </section>

          <p className="muted-text tabular-nums">
            Showing {filteredItems.length} of {vocabulary.totalCount} supported signs
          </p>

          {filteredItems.length === 0 ? (
            <div className="card empty-state">
              <h3 className="card-title">No matching signs found</h3>
              <p className="muted-text">
                Adjust your search term, category filter, or alphabetical letter selection.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setQuery('');
                  setSelectedCategory('ALL');
                  setSelectedLetter('ALL');
                }}
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div className="vocab-grid">
              {filteredItems.map((item) => (
                <article key={item.classId} className="vocab-item">
                  <div className="vocab-item-top">
                    <strong className="vocab-label">{item.label}</strong>
                    <span className="vocab-id tabular-nums">#{item.classId}</span>
                  </div>
                  <span className="vocab-category">{item.category}</span>
                </article>
              ))}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
