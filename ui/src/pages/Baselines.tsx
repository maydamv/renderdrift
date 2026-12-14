import React, { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { baselinesService, runsService } from '../services';
import { useBaselines } from '../hooks';
import { useProjects } from '../context/ProjectContext.jsx';
import { ProjectSelector } from '../components/ProjectSelector.jsx';
import { getAgeTone } from '../utils';
import { useModal } from '../components/Modal.jsx';
import { Loading } from '../components/Loading.jsx';
import { Badge } from '../components/Badge.jsx';

function AgeBadge({ days }) {
  return <Badge tone={getAgeTone(days)}>{days == null ? 'unknown' : `${days}d`}</Badge>;
}

export function Baselines() {
  const [search, setSearch] = useState('');
  const [sortCol, setSortCol] = useState('path');
  const [sortDir, setSortDir] = useState('asc');
  const [expandedId, setExpandedId] = useState(null);
  const modal = useModal();

  const { activeProject, activeProjectId, projects, loading: projectsLoading } = useProjects();
  const { baselines, loading, setBaselines } = useBaselines(activeProjectId, search);

  const handleSort = (col) => {
    if (sortCol === col) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    } else {
      setSortCol(col);
      setSortDir('asc');
    }
  };

  const sorted = [...baselines].sort((a, b) => {
    let aVal = a[sortCol];
    let bVal = b[sortCol];
    if (sortCol === 'age_days') {
      aVal = aVal ?? 9999;
      bVal = bVal ?? 9999;
    }
    if (aVal == null) return 1;
    if (bVal == null) return -1;
    if (typeof aVal === 'string') {
      const cmp = aVal.localeCompare(bVal);
      return sortDir === 'asc' ? cmp : -cmp;
    }
    return sortDir === 'asc' ? aVal - bVal : bVal - aVal;
  });

  const handleDelete = async (baseline) => {
    const ok = await modal.confirm({
      title: 'Force re-baseline',
      message: `Delete baseline for "${baseline.path}" (${baseline.viewport})? The next run will capture a fresh screenshot as the new baseline.`,
      confirmLabel: 'Delete baseline',
      cancelLabel: 'Cancel',
      danger: true,
    });
    if (!ok) return;
    try {
      await baselinesService.delete(baseline.id);
      setBaselines(prev => prev.filter(b => b.id !== baseline.id));
      if (expandedId === baseline.id) setExpandedId(null);
    } catch (err) {
      modal.alert({ title: 'Failed', message: err.message });
    }
  };

  const sortIndicator = (col) => {
    if (sortCol !== col) return '';
    return sortDir === 'asc' ? ' \u25B2' : ' \u25BC';
  };

  const staleCount = baselines.filter(b => b.age_days > 30).length;

  if (projectsLoading || loading) return <Loading />;
  if (projects.length === 0) return <Navigate to="/app/projects" replace />;

  return (
    <>
    <header className="page-header">
      <div>
        <span className="page-eyebrow">Baselines</span>
        <h1>{activeProject ? activeProject.name : 'Baselines'}</h1>
        <p className="page-subtitle">
          {baselines.length} baselines{staleCount > 0 && <> · {staleCount} stale (&gt;30d)</>}
        </p>
      </div>
      <div className="page-header-actions">
        <ProjectSelector />
        <button className="btn btn-reject" onClick={async () => {
            if (baselines.length === 0 || !activeProjectId) return;
            const ok = await modal.confirm({
              title: 'Delete all baselines',
              message: `This will delete all ${baselines.length} baselines for "${activeProject?.name}". The next run will recapture every page as new. Are you sure?`,
              confirmLabel: 'Delete all baselines',
              cancelLabel: 'Cancel',
              danger: true,
            });
            if (!ok) return;
            try {
              await baselinesService.deleteAll(activeProjectId);
              setBaselines([]);
              setExpandedId(null);

              const alsoRuns = await modal.confirm({
                title: 'Also delete run history?',
                message: 'Since you deleted all baselines, do you also want to delete all previous runs and their results for this project? This cleans up everything for a fresh start.',
                confirmLabel: 'Delete all runs too',
                cancelLabel: 'Keep runs',
                danger: false,
              });
              if (alsoRuns) {
                await runsService.deleteAll(activeProjectId);
              }
            } catch (err) {
              modal.alert({ title: 'Failed', message: err.message });
            }
          }}>Delete all</button>
      </div>
    </header>
    <div className="container">
      <div className="filters" style={{ marginBottom: '16px' }}>
        <input
          type="text"
          placeholder="Search by path..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th onClick={() => handleSort('path')} style={{ cursor: 'pointer' }}>
              Path{sortIndicator('path')}
            </th>
            <th onClick={() => handleSort('viewport')} style={{ cursor: 'pointer' }}>
              Viewport{sortIndicator('viewport')}
            </th>
            <th onClick={() => handleSort('approved_by')} style={{ cursor: 'pointer' }}>
              Approved by{sortIndicator('approved_by')}
            </th>
            <th onClick={() => handleSort('approved_at')} style={{ cursor: 'pointer' }}>
              Approved{sortIndicator('approved_at')}
            </th>
            <th onClick={() => handleSort('age_days')} style={{ cursor: 'pointer' }}>
              Age{sortIndicator('age_days')}
            </th>
            <th>Run</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {sorted.map(b => (
            <React.Fragment key={b.id}>
              <tr
                className={expandedId === b.id ? 'row-selected' : ''}
                style={{ cursor: 'pointer' }}
                onClick={() => setExpandedId(expandedId === b.id ? null : b.id)}
              >
                <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>{b.path}</td>
                <td>{b.viewport}</td>
                <td>{b.approved_by || '\u2014'}</td>
                <td>{b.approved_at ? new Date(b.approved_at).toLocaleDateString() : '\u2014'}</td>
                <td><AgeBadge days={b.age_days} /></td>
                <td>
                  {b.source_run_id && (
                    <Link to={`/app/runs/${b.source_run_id}`} onClick={e => e.stopPropagation()}>#{b.source_run_id}</Link>
                  )}
                </td>
                <td>
                  <button
                    className="btn btn-reject btn-sm"
                    onClick={(e) => { e.stopPropagation(); handleDelete(b); }}
                  >
                    Re-baseline
                  </button>
                </td>
              </tr>
              {expandedId === b.id && (
                <tr className="baseline-expand-row">
                  <td colSpan={7} style={{ padding: 0 }}>
                    <div className="baseline-expand">
                      {b.image_url ? (
                        <img src={b.image_url} alt={`${b.path} ${b.viewport}`} />
                      ) : (
                        <div className="no-image">Image not available on disk</div>
                      )}
                    </div>
                  </td>
                </tr>
              )}
            </React.Fragment>
          ))}
          {sorted.length === 0 && (
            <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              {search ? 'No baselines match your search' : 'No baselines yet'}
            </td></tr>
          )}
        </tbody>
      </table>
      </div>
    </div>
    </>
  );
}
