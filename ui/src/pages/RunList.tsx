import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { runsService } from '../services';
import { useRuns, useSitemapCategories } from '../hooks';
import { useProjects } from '../context/ProjectContext.jsx';
import { ProjectSelector } from '../components/ProjectSelector.jsx';
import { formatDuration, formatTrigger, formatMode, RUN_STATUS_TONE, RUN_MODE_TONE } from '../utils';
import { useModal } from '../components/Modal.jsx';
import { Loading } from '../components/Loading.jsx';
import { Badge } from '../components/Badge.jsx';
import { SpecificRunModal } from '../components/SpecificRunModal.jsx';
import { Select } from '../components/Select.jsx';

const PAGE_SIZE = 15;

export function RunList() {
  const [page, setPage] = useState(0);
  const [statusFilter, setStatusFilter] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [specificModalOpen, setSpecificModalOpen] = useState(false);
  const modal = useModal();

  const { activeProject, activeProjectId, projects, loading: projectsLoading } = useProjects();

  const { runs, total: totalRuns, loading, reload } = useRuns({
    projectId: activeProjectId,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    status: statusFilter,
  });

  const { categories, loading: loadingCategories, load: loadCategories } = useSitemapCategories(activeProjectId);

  const refreshRuns = async () => {
    setRefreshing(true);
    try { await reload(); } finally { setRefreshing(false); }
  };

  const triggerRun = async (mode, pathSegment = null) => {
    if (!activeProjectId) return;
    try {
      await runsService.create(activeProjectId, 'manual', mode, pathSegment);
      reload();
    } catch (err) {
      modal.alert({ title: 'Failed to create run', message: err.message });
    }
  };

  const openSpecificRunModal = () => {
    setSpecificModalOpen(true);
    loadCategories().catch((err) => {
      modal.alert({ title: 'Failed to load categories', message: err.message });
    });
  };

  const confirmSpecificRun = async (segment) => {
    setSpecificModalOpen(false);
    await triggerRun('specific', segment);
  };

  if (projectsLoading || loading) return <Loading />;

  // No projects yet — onboard the user.
  if (!projectsLoading && projects.length === 0) {
    return <Navigate to="/app/projects" replace />;
  }

  const quickEnabled = (activeProject?.quick_paths?.length ?? 0) > 0;

  return (
    <>
    <header className="page-header">
      <div>
        <span className="page-eyebrow">Runs</span>
        <h1>{activeProject ? activeProject.name : 'Runs'}</h1>
        <p className="page-subtitle">Trigger and review visual regression runs.</p>
      </div>
      <div className="page-header-actions">
        <ProjectSelector />
        <button
          className="btn btn-primary"
          onClick={() => triggerRun('quick')}
          disabled={!quickEnabled}
          title={quickEnabled ? '' : 'Add quick paths in project settings to enable Quick Run'}
        >
          Quick Run
        </button>
        <button className="btn btn-primary" onClick={() => triggerRun('full')}>Full Run</button>
        <button className="btn btn-primary" onClick={openSpecificRunModal}>Specific Run</button>
      </div>
    </header>
    <div className="container">
      <div className="table-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Select
            value={statusFilter}
            onChange={v => { setStatusFilter(v); setPage(0); }}
            options={[
              { value: '',          label: 'All runs',  meta: totalRuns },
              { value: 'completed', label: 'Completed' },
              { value: 'running',   label: 'Running' },
              { value: 'queued',    label: 'Queued' },
              { value: 'error',     label: 'Error' },
              { value: 'cancelled', label: 'Cancelled' },
            ]}
          />
        </div>
        <button
          className={`refresh-btn ${refreshing ? 'spinning' : ''}`}
          onClick={refreshRuns}
          disabled={refreshing}
          title="Refresh"
        >
          &#x21bb;
        </button>
      </div>
      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th title="Unique identifier for each run">Run</th>
            <th title="Quick (curated pages) or Full (sitemap)">Mode</th>
            <th title="How the run was triggered">Trigger</th>
            <th title="Current state">Status</th>
            <th title="How long the run took">Duration</th>
            <th title="Pages with visual differences that need review">Pending</th>
            <th title="Approved pages">Approved</th>
            <th title="Rejected pages">Rejected</th>
            <th title="Auto-approved (diff < 0.01%)">Auto OK</th>
            <th title="Total page+viewport combinations">Total</th>
            <th title="When the run started">Started</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {runs.map(run => (
            <tr key={run.id}>
              <td><Link to={`/app/runs/${run.id}`}>#{run.id}</Link></td>
              <td><Badge tone={RUN_MODE_TONE[run.mode]}>{formatMode(run.mode, run.path_segment)}</Badge></td>
              <td>{formatTrigger(run.trigger)}</td>
              <td><Badge tone={RUN_STATUS_TONE[run.status]}>{run.status}</Badge></td>
              <td>{formatDuration(run.started_at, run.finished_at)}</td>
              <td className={parseInt(run.pending) > 0 ? 'text-red' : ''}>{run.pending}</td>
              <td>{run.approved}</td>
              <td className={parseInt(run.rejected) > 0 ? 'text-red' : ''}>{run.rejected}</td>
              <td>{run.auto_ok}</td>
              <td>{run.total}</td>
              <td className="nowrap">{new Date(run.started_at).toLocaleString()}</td>
              <td>
                {(run.status === 'running' || run.status === 'queued') && (
                  <button className="btn btn-reject btn-sm" onClick={async (e) => {
                    e.stopPropagation();
                    const ok = await modal.confirm({
                      title: 'Cancel run',
                      message: `Cancel run #${run.id}?`,
                      confirmLabel: 'Cancel run',
                      cancelLabel: 'Keep running',
                      danger: true,
                    });
                    if (!ok) return;
                    try { await runsService.cancel(run.id); reload(); }
                    catch (err) { modal.alert({ title: 'Cancel failed', message: err.message }); }
                  }}>Cancel</button>
                )}
              </td>
            </tr>
          ))}
          {runs.length === 0 && (
            <tr><td colSpan={12} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              {statusFilter ? `No ${statusFilter} runs` : 'No runs yet'}
            </td></tr>
          )}
        </tbody>
      </table>
      </div>
      {totalRuns > PAGE_SIZE && (
        <div className="pagination">
          <button className="btn btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
            &#x2190; Prev
          </button>
          <span className="pagination-info">
            {page * PAGE_SIZE + 1}&#x2013;{Math.min((page + 1) * PAGE_SIZE, totalRuns)} of {totalRuns}
          </span>
          <button className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= totalRuns} onClick={() => setPage(p => p + 1)}>
            Next &#x2192;
          </button>
        </div>
      )}
    </div>
    {specificModalOpen && (
      <SpecificRunModal
        categories={categories}
        loading={loadingCategories}
        onCancel={() => setSpecificModalOpen(false)}
        onConfirm={confirmSpecificRun}
      />
    )}
    </>
  );
}
