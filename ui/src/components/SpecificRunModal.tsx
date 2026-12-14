import React, { useEffect, useMemo, useState } from 'react';

const SLUG_RE = /^[a-z0-9-]{1,100}$/;

export function SpecificRunModal({ categories, loading, onCancel, onConfirm }) {
  const [term, setTerm] = useState('');

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onCancel(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const normalized = term.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!categories) return [];
    if (!normalized) return categories;
    return categories.filter((c) => c.segment.includes(normalized));
  }, [categories, normalized]);

  const isValid = SLUG_RE.test(normalized);
  const match = categories?.find((c) => c.segment === normalized);
  const hint = !normalized
    ? 'Type a URL segment or pick one from the list below.'
    : !isValid
      ? 'Only lowercase letters, digits and dashes — max 100 characters.'
      : match
        ? `Will run against ${match.count} pages containing "${normalized}" in their URL.`
        : `Will run against every sitemap URL containing "${normalized}" (page count unknown until the worker fetches the sitemap).`;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!isValid) return;
    onConfirm(normalized);
  };

  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal-box srun-modal">
        <h2 className="modal-title">Start Specific Run</h2>
        <form onSubmit={handleSubmit}>
          <input
            type="text"
            className="modal-input"
            placeholder="URL segment — e.g. master, faculty, events"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            autoFocus
            spellCheck={false}
            autoComplete="off"
          />
          <p className="srun-modal-hint">{hint}</p>

          <div className="srun-suggestions">
            {loading && <div className="srun-suggestion-empty">Loading suggestions…</div>}
            {!loading && filtered.length === 0 && (
              <div className="srun-suggestion-empty">
                {normalized
                  ? `No suggestion matches "${normalized}" — you can still run it as a custom term.`
                  : 'No categories found in the sitemap.'}
              </div>
            )}
            {!loading && filtered.map((c) => (
              <button
                type="button"
                key={c.segment}
                className={`srun-suggestion${c.segment === normalized ? ' srun-suggestion--active' : ''}`}
                onClick={() => setTerm(c.segment)}
              >
                <span className="srun-suggestion-name">{c.segment}</span>
                <span className="srun-suggestion-count">{c.count} page{c.count === 1 ? '' : 's'}</span>
              </button>
            ))}
          </div>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!isValid}>Run</button>
          </div>
        </form>
      </div>
    </div>
  );
}
