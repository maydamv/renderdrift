import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAudit, useDebounce } from '../hooks';
import { useProjects } from '../context/ProjectContext.jsx';
import { ProjectSelector } from '../components/ProjectSelector.jsx';
import { AUDIT_ACTION_TONE } from '../utils';
import { Loading } from '../components/Loading.jsx';
import { Badge } from '../components/Badge.jsx';
import { Select } from '../components/Select.jsx';

const PAGE_SIZE = 50;

export function Audit() {
  const [page, setPage] = useState(0);
  const [filter, setFilter] = useState('');
  const [pathQuery, setPathQuery] = useState('');
  const debouncedPath = useDebounce(pathQuery.trim(), 250);

  const { activeProject, activeProjectId, projects, loading: projectsLoading } = useProjects();

  // Any filter change resets to page 0 so the user isn't stranded on
  // page 5 of a 2-page result set.
  useEffect(() => { setPage(0); }, [filter, debouncedPath]);

  const { entries, total, loading } = useAudit({
    projectId: activeProjectId,
    limit: PAGE_SIZE,
    offset: page * PAGE_SIZE,
    action: filter,
    path: debouncedPath,
  });

  if (projectsLoading || loading) return <Loading />;
  if (projects.length === 0) return <Navigate to="/app/projects" replace />;

  return (
    <>
    <header className="page-header">
      <div>
        <span className="page-eyebrow">Activity</span>
        <h1>Audit Log</h1>
        <p className="page-subtitle">
          {activeProject ? `${activeProject.name} · ` : ''}{total} actions
        </p>
      </div>
      <div className="page-header-actions">
        <ProjectSelector />
      </div>
    </header>
    <div className="container">
      <div className="filters" style={{ marginBottom: '16px' }}>
        <Select
          value={filter}
          onChange={setFilter}
          options={[
            { value: '', label: 'All actions' },
            { value: 'approve', label: 'Approvals only' },
            { value: 'reject', label: 'Rejections only' },
          ]}
        />
        <input
          type="text"
          placeholder="Filter by URL (e.g. /master)"
          value={pathQuery}
          onChange={(e) => setPathQuery(e.target.value)}
          spellCheck={false}
          autoComplete="off"
        />
      </div>
      <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Action</th>
            <th>Page</th>
            <th>Viewport</th>
            <th>Run</th>
            <th>Reviewer</th>
            <th>Reason</th>
            <th>When</th>
          </tr>
        </thead>
        <tbody>
          {entries.map(e => (
            <tr key={e.id}>
              <td><Badge tone={AUDIT_ACTION_TONE[e.action]}>{e.action}</Badge></td>
              <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>{e.path}</td>
              <td>{e.viewport}</td>
              <td><Link to={`/app/runs/${e.run_id}`}>#{e.run_id}</Link></td>
              <td>{e.reviewer || '\u2014'}</td>
              <td style={{ color: 'var(--text-muted)', fontSize: '0.8rem', maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {e.reason || '\u2014'}
              </td>
              <td>{new Date(e.created_at).toLocaleString()}</td>
            </tr>
          ))}
          {entries.length === 0 && (
            <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              {filter || debouncedPath ? 'No actions match the current filters' : 'No actions recorded yet'}
            </td></tr>
          )}
        </tbody>
      </table>
      </div>
      {total > PAGE_SIZE && (
        <div className="pagination">
          <button className="btn btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>
            &larr; Prev
          </button>
          <span className="pagination-info">
            {page * PAGE_SIZE + 1}&ndash;{Math.min((page + 1) * PAGE_SIZE, total)} of {total}
          </span>
          <button className="btn btn-sm" disabled={(page + 1) * PAGE_SIZE >= total} onClick={() => setPage(p => p + 1)}>
            Next &rarr;
          </button>
        </div>
      )}
    </div>
    </>
  );
}
