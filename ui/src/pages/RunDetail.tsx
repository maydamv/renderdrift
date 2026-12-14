import React, { useEffect, useState, useCallback, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { runsService, linearService } from '../services';
import { useRunDetail } from '../hooks';
import { formatMode, PAGE_STATUS_TONE, RUN_STATUS_TONE, RUN_MODE_TONE } from '../utils';
import { useModal } from '../components/Modal.jsx';
import { Loading } from '../components/Loading.jsx';
import { Badge } from '../components/Badge.jsx';
import { IssueCreateModal } from '../components/IssueCreateModal.jsx';
import { Select } from '../components/Select.jsx';
import { CompareViewer, COMPARE_MODES, type CompareMode } from '../components/CompareViewer.jsx';

export function RunDetail() {
  const { id } = useParams();
  const { run, pages, loading, reload: load } = useRunDetail(id);
  const [viewport, setViewport] = useState('all');
  const [status, setStatus] = useState('needs_review');
  const [search, setSearch] = useState('');
  const [focusIdx, setFocusIdx] = useState(0);
  const [issueModalPage, setIssueModalPage] = useState(null);
  const [compareMode, setCompareMode] = useState<CompareMode>('slider');
  const focusRef = useRef(null);
  const modal = useModal();

  // Filter pages
  const filtered = pages.filter(p => {
    if (viewport !== 'all' && p.viewport !== viewport) return false;
    if (status === 'needs_review') {
      if (p.status !== 'pending' && p.status !== 'new') return false;
    } else if (status !== 'all' && p.status !== status) return false;
    if (search && !p.path.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  // Create a Linear issue for a regression. The modal handles the form;
  // here we just POST and reload so the pill replaces the button.
  const handleCreateIssue = async ({ title, description }) => {
    await linearService.createIssue(id, issueModalPage.id, { title, description });
    setIssueModalPage(null);
    load();
  };

  // Forget the local link without touching the Linear issue itself.
  const handleUnlinkIssue = async (page) => {
    const ok = await modal.confirm({
      title: 'Unlink Linear issue',
      message: `Forget the link to ${page.linear_issue_identifier}? The Linear issue itself won't be deleted.`,
      confirmLabel: 'Unlink',
    });
    if (!ok) return;
    try {
      await linearService.unlinkIssue(id, page.id);
      load();
    } catch (err) {
      modal.alert({ title: 'Unlink failed', message: err.message });
    }
  };

  // Approve single page
  const handleApprove = useCallback(async (page) => {
    try {
      await runsService.approvePage(id, page.id);
      load();
    } catch (err) {
      modal.alert({ title: 'Approve failed', message: err.message });
    }
  }, [id, modal]);

  // Reject single page
  const handleReject = useCallback(async (page) => {
    const reason = await modal.prompt({
      title: 'Reject page',
      message: `Reject ${page.path} (${page.viewport})? You can add a reason for the audit log:`,
      placeholder: 'Optional reason...',
      confirmLabel: 'Reject',
    });
    if (reason === null) return;
    try {
      await runsService.rejectPage(id, page.id, reason || undefined);
      load();
    } catch (err) {
      modal.alert({ title: 'Reject failed', message: err.message });
    }
  }, [id, modal]);

  // Approve all pages with given status
  const handleApproveAll = async (targetStatus) => {
    const toApprove = pages.filter(p => p.status === targetStatus);
    if (toApprove.length === 0) return;
    const ok = await modal.confirm({
      title: `Approve ${toApprove.length} pages`,
      message: `This will approve all ${toApprove.length} pages with status "${targetStatus}". Their current screenshots will become the new baselines.`,
      confirmLabel: 'Approve all',
    });
    if (!ok) return;

    for (const page of toApprove) {
      try {
        await runsService.approvePage(id, page.id);
      } catch (err) {
        console.error(`Failed to approve ${page.path}:`, err);
      }
    }
    load();
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

      switch (e.key) {
        case 'j': setFocusIdx(i => Math.min(i + 1, filtered.length - 1)); break;
        case 'k': setFocusIdx(i => Math.max(i - 1, 0)); break;
        case 'a':
          if (isReviewable(filtered[focusIdx])) handleApprove(filtered[focusIdx]);
          break;
        case 'r':
          if (isReviewable(filtered[focusIdx])) handleReject(filtered[focusIdx]);
          break;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [filtered, focusIdx, handleApprove, handleReject]);

  // Auto-scroll to focused card
  useEffect(() => {
    if (focusRef.current) {
      focusRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [focusIdx]);

  if (loading) return <Loading />;
  if (!run) return <div className="container loading">Run not found</div>;

  const newCount = pages.filter(p => p.status === 'new').length;
  const pendingCount = pages.filter(p => p.status === 'pending').length;
  const errorCount = pages.filter(p => p.status === 'error').length;
  const approvedCount = pages.filter(p => p.status === 'approved').length;
  const rejectedCount = pages.filter(p => p.status === 'rejected').length;
  const autoOkCount = pages.filter(p => p.status === 'auto_ok').length;
  const needsReviewCount = pendingCount + newCount;

  return (
    <>
    <header className="page-header">
      <div>
        <Link to="/app/runs" className="back-link">&larr; Back to runs</Link>
        <h1>Run #{run.id}</h1>
        <div className="run-meta">
          <Badge tone={RUN_STATUS_TONE[run.status] || PAGE_STATUS_TONE[run.status] || 'purple'}>{run.status}</Badge>
          <Badge tone={RUN_MODE_TONE[run.mode]}>{formatMode(run.mode, run.path_segment)}</Badge>
          <span>Trigger: {run.trigger}</span>
          {run.commit_sha && <span>Commit: {run.commit_sha.slice(0, 8)}</span>}
          <span>{new Date(run.started_at).toLocaleString()}</span>
        </div>
      </div>
      <div className="page-header-actions">
          {(run.status === 'running' || run.status === 'queued') && (
            <button className="btn btn-reject" onClick={async () => {
              const ok = await modal.confirm({
                title: 'Cancel run',
                message: `Are you sure you want to cancel run #${id}? This will stop the screenshot capture immediately.`,
                confirmLabel: 'Cancel run',
                cancelLabel: 'Keep running',
                danger: true,
              });
              if (!ok) return;
              try { await runsService.cancel(id); load(); }
              catch (err) { modal.alert({ title: 'Cancel failed', message: err.message }); }
            }}>Cancel Run</button>
          )}
          {newCount > 0 && (
            <button className="btn btn-primary" onClick={() => handleApproveAll('new')}>
              Approve All New ({newCount})
            </button>
          )}
          {pendingCount > 0 && (
            <button className="btn btn-approve" onClick={() => handleApproveAll('pending')}>
              Approve All Pending ({pendingCount})
            </button>
          )}
      </div>
    </header>
    <div className="container">

      {(run.status === 'error' || run.status === 'cancelled') && run.error_message && (
        <div className={run.status === 'cancelled' ? 'error-banner error-banner--info' : 'error-banner'}>
          <strong>{run.status === 'cancelled' ? 'Cancelled' : 'Error'}:</strong>
          <pre>{run.error_message}</pre>
        </div>
      )}

      <div className="run-stats">
        <div className="stat"><span className="stat-val">{run.pending}</span><span className="stat-label">Pending</span></div>
        <div className="stat"><span className="stat-val">{run.approved}</span><span className="stat-label">Approved</span></div>
        <div className="stat"><span className="stat-val">{run.auto_ok}</span><span className="stat-label">Auto OK</span></div>
        <div className="stat"><span className="stat-val">{run.new}</span><span className="stat-label">New</span></div>
        <div className="stat"><span className="stat-val">{run.rejected}</span><span className="stat-label">Rejected</span></div>
        {parseInt(run.error) > 0 && (
          <div className="stat"><span className="stat-val" style={{ color: 'var(--red)' }}>{run.error}</span><span className="stat-label">Errors</span></div>
        )}
        <div className="stat"><span className="stat-val">{run.total}</span><span className="stat-label">Total</span></div>
      </div>

      <div className="filters">
        <input
          type="text"
          placeholder="Search pages..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
        <Select
          value={viewport}
          onChange={setViewport}
          options={[
            { value: 'all', label: 'All viewports' },
            { value: 'desktop', label: 'Desktop' },
            { value: 'tablet', label: 'Tablet' },
            { value: 'mobile', label: 'Mobile' },
          ]}
        />
        <Select
          value={status}
          onChange={setStatus}
          options={[
            { value: 'needs_review', label: 'Needs review', meta: needsReviewCount },
            { value: 'pending',      label: 'Pending',      meta: pendingCount },
            { value: 'new',          label: 'New',          meta: newCount },
            { value: 'approved',     label: 'Approved',     meta: approvedCount },
            { value: 'rejected',     label: 'Rejected',     meta: rejectedCount },
            { value: 'auto_ok',      label: 'Auto OK',      meta: autoOkCount },
            { value: 'error',        label: 'Errors',       meta: errorCount },
            { value: 'all',          label: 'All',          meta: pages.length },
          ]}
        />
        <div className="compare-modes" role="group" aria-label="Comparison view">
          {COMPARE_MODES.map(m => (
            <button
              key={m.value}
              type="button"
              aria-pressed={compareMode === m.value}
              onClick={() => setCompareMode(m.value)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="shortcut-hint">j/k navigate &middot; a approve &middot; r reject</span>
      </div>

      <div className="page-list">
        {filtered.map((page, idx) => (
          <div
            key={page.id}
            ref={idx === focusIdx ? focusRef : null}
            className={`page-card ${idx === focusIdx ? 'focused' : ''}`}
          >
            <div className="page-card-header">
              <div>
                <code className="page-path">{page.path}</code>
                <span className="viewport-tag">{page.viewport}</span>
                <Badge tone={PAGE_STATUS_TONE[page.status]}>{page.status}</Badge>
                {page.diff_pct !== null && page.diff_pct > 0 && (
                  <span className="diff-pct">{page.diff_pct.toFixed(3)}%</span>
                )}
                {page.diff_pixels > 0 && (
                  <span className="diff-pixels">{Number(page.diff_pixels).toLocaleString()} px changed</span>
                )}
              </div>
              <div className="page-actions">
                {page.linear_issue_identifier ? (
                  <>
                    <a
                      className="linear-link-pill"
                      href={page.linear_issue_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title="Open in Linear"
                    >
                      {page.linear_issue_identifier} &#x2197;
                    </a>
                    <button
                      className="linear-link-unlink"
                      onClick={() => handleUnlinkIssue(page)}
                      title="Forget the link to this Linear issue"
                    >
                      Unlink
                    </button>
                  </>
                ) : (
                  page.status !== 'approved' && page.status !== 'auto_ok' && (
                    <button className="btn btn-sm" onClick={() => setIssueModalPage(page)}>
                      Create Issue
                    </button>
                  )
                )}
                {(page.status === 'pending' || page.status === 'new') && (
                  <>
                    <button className="btn btn-approve" onClick={() => handleApprove(page)}>Approve</button>
                    <button className="btn btn-reject" onClick={() => handleReject(page)}>Reject</button>
                  </>
                )}
              </div>
            </div>

            {page.baseline_age_days > 30 && (
              <div className="error-banner error-banner--info" style={{ borderColor: 'rgba(227, 116, 0, 0.3)', background: 'var(--yellow-bg)' }}>
                <strong style={{ color: 'var(--yellow)' }}>Stale baseline</strong>
                <span style={{ marginLeft: '8px', fontSize: '0.82rem' }}>
                  Last approved {page.baseline_age_days} days ago — visual expectations may be outdated
                </span>
              </div>
            )}

            {page.status === 'error' && page.error_message && (
              <div className="error-banner">
                <strong>Error</strong>
                <pre>{page.error_message}</pre>
              </div>
            )}

            <CompareViewer
              baselinePath={page.baseline_path}
              currentPath={page.screenshot_path}
              diffPath={page.diff_image_path}
              mode={compareMode}
            />
          </div>
        ))}
        {filtered.length === 0 && (
          <p style={{ textAlign: 'center', color: 'var(--text-muted)', padding: '40px' }}>
            No pages match the current filters
          </p>
        )}
      </div>
    </div>
    {issueModalPage && (
      <IssueCreateModal
        page={issueModalPage}
        onCancel={() => setIssueModalPage(null)}
        onSubmit={handleCreateIssue}
      />
    )}
    </>
  );
}

function isReviewable(page) {
  return Boolean(page) && (page.status === 'pending' || page.status === 'new');
}
