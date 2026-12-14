import React, { useEffect, useState } from 'react';

/**
 * Builds the default title/description for a page_result. Mirrors the
 * server-side defaults so the reviewer sees the same preview the worker
 * would have generated — but here they can edit freely before submitting.
 */
function buildDefaults(page) {
  const title = `Visual regression on ${page.path} (${page.viewport})`;
  const lines = [
    `**Page:** \`${page.path}\``,
    `**Viewport:** ${page.viewport}`,
  ];
  if (page.diff_pct != null) {
    const n = Number(page.diff_pct);
    lines.push(`**Diff:** ${Number.isFinite(n) ? n.toFixed(3) : page.diff_pct}%${page.diff_pixels ? ` (${page.diff_pixels} px)` : ''}`);
  }
  lines.push(`**Status:** ${page.status}`);
  return { title, description: lines.join('\n') };
}

export function IssueCreateModal({ page, onCancel, onSubmit }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const d = buildDefaults(page);
    setTitle(d.title);
    setDescription(d.description);
  }, [page]);

  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape' && !submitting) onCancel(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel, submitting]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({ title: title.trim(), description });
    } catch (err) {
      setError(err.message);
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={(e) => !submitting && e.target === e.currentTarget && onCancel()}>
      <div className="modal-box issue-modal">
        <h2 className="modal-title">Create Linear issue</h2>
        <form onSubmit={handleSubmit}>
          <label className="issue-field-label">Title</label>
          <input
            type="text"
            className="modal-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            disabled={submitting}
          />

          <label className="issue-field-label">Description (markdown)</label>
          <textarea
            className="modal-input issue-textarea"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={10}
            disabled={submitting}
          />
          <p className="issue-modal-hint">
            Baseline, current and diff screenshots are uploaded to Linear and embedded inline (side by side) at the bottom of the issue.
          </p>

          {error && <div className="issue-modal-error">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel} disabled={submitting}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={!title.trim() || submitting}>
              {submitting ? 'Creating…' : 'Create issue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
