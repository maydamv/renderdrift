import React, { useEffect, useState } from 'react';
import { projectsService } from '../services';
import { useProjects } from '../context/ProjectContext.jsx';
import { useModal } from '../components/Modal.jsx';
import { Loading } from '../components/Loading.jsx';
import { Badge } from '../components/Badge.jsx';

function pathArrayToText(arr) {
  if (!arr || arr.length === 0) return '';
  return arr.join('\n');
}

function CreateProjectForm({ onCreated, onCancel }) {
  const [name, setName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [sitemapUrl, setSitemapUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState(null);
  const modal = useModal();

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const project = await projectsService.create({
        name: name.trim(),
        base_url: baseUrl.trim(),
        sitemap_url: sitemapUrl.trim() || undefined,
      });
      // Discover so the user sees what landed.
      setDiscovering(true);
      try {
        const result = await projectsService.discover(project.id);
        setPreview({ project, ...result });
      } catch (err) {
        setPreview({ project, error: err.message });
      } finally {
        setDiscovering(false);
      }
      onCreated(project);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  if (preview) {
    return (
      <div className="card form-card">
        <h2>Project created: {preview.project.name}</h2>
        {preview.error ? (
          <p className="form-card-subtitle">
            Sitemap discovery failed: {preview.error}. You can still trigger a Full Run, but
            it will fail until a working sitemap URL is set in project settings.
          </p>
        ) : (
          <>
            <p className="form-card-subtitle">
              Discovered <strong>{preview.count}</strong> page
              {preview.count === 1 ? '' : 's'}
              {preview.sitemapUrl && <> via <code>{preview.sitemapUrl}</code></>}.
            </p>
            {preview.samplePaths?.length > 0 && (
              <div style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '0.78rem',
                background: 'var(--bg-input)',
                border: '1px solid var(--border-light)',
                padding: '12px 14px',
                borderRadius: '8px',
                maxHeight: '220px',
                overflow: 'auto',
                lineHeight: 1.6,
              }}>
                {preview.samplePaths.map((p, i) => <div key={i}>{p}</div>)}
                {preview.count > preview.samplePaths.length && (
                  <div style={{ color: 'var(--text-muted)', marginTop: '6px' }}>
                    …and {preview.count - preview.samplePaths.length} more
                  </div>
                )}
              </div>
            )}
          </>
        )}
        <div className="form-actions">
          <button className="btn btn-primary" onClick={onCancel}>Done</button>
        </div>
      </div>
    );
  }

  return (
    <form className="card form-card" onSubmit={submit}>
      <h2>New project</h2>
      <p className="form-card-subtitle">
        Add a site to monitor. We'll capture baselines and surface visual diffs on each run.
      </p>

      <div className="field">
        <label>Name</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Acme Marketing Site"
          required
          autoFocus
        />
      </div>

      <div className="field">
        <label>Base URL</label>
        <input
          type="url"
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://example.com"
          required
        />
        <div className="field-hint">
          The site to QA. We'll only screenshot URLs on this domain.
        </div>
      </div>

      <div className="field">
        <label>Sitemap URL <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(optional)</span></label>
        <input
          type="url"
          value={sitemapUrl}
          onChange={(e) => setSitemapUrl(e.target.value)}
          placeholder="https://example.com/sitemap.xml"
        />
        <div className="field-hint">
          Leave blank to auto-discover from /sitemap.xml, /sitemap_index.xml, or robots.txt.
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting || discovering}>
          {submitting ? 'Creating…' : discovering ? 'Discovering…' : 'Create project'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ProjectRow({ project, onDelete, onEdit }) {
  return (
    <tr>
      <td style={{ fontWeight: 500 }}>{project.name}</td>
      <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>{project.slug}</td>
      <td style={{ fontFamily: 'monospace', fontSize: '0.78rem' }}>
        <a href={project.base_url} target="_blank" rel="noreferrer">{project.base_url}</a>
      </td>
      <td>
        {project.quick_paths?.length
          ? <Badge tone="ok">{project.quick_paths.length} paths</Badge>
          : <Badge tone="warn">empty</Badge>}
      </td>
      <td>{project.total_runs ?? 0}</td>
      <td style={{ display: 'flex', gap: '6px' }}>
        <button className="btn btn-sm" onClick={() => onEdit(project)}>Edit</button>
        <button className="btn btn-sm btn-reject" onClick={() => onDelete(project)}>Delete</button>
      </td>
    </tr>
  );
}

function EditProjectForm({ project, onSaved, onCancel }) {
  const [name, setName] = useState(project.name);
  const [baseUrl, setBaseUrl] = useState(project.base_url);
  const [sitemapUrl, setSitemapUrl] = useState(project.sitemap_url || '');
  const [quickPaths, setQuickPaths] = useState(pathArrayToText(project.quick_paths));
  const [staticPaths, setStaticPaths] = useState(pathArrayToText(project.static_paths));
  const [cronQuick, setCronQuick] = useState(project.cron_quick || '');
  const [cronFull, setCronFull] = useState(project.cron_full || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const updated = await projectsService.update(project.id, {
        name: name.trim(),
        base_url: baseUrl.trim(),
        sitemap_url: sitemapUrl.trim(),
        quick_paths: quickPaths,
        static_paths: staticPaths,
        cron_quick: cronQuick.trim(),
        cron_full: cronFull.trim(),
      });
      onSaved(updated);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="card form-card" onSubmit={submit}>
      <h2>Edit “{project.name}”</h2>
      <p className="form-card-subtitle">
        Update the project's URLs, curated paths, and cron schedules.
      </p>

      <div className="field">
        <label>Name</label>
        <input value={name} onChange={(e) => setName(e.target.value)} required />
      </div>

      <div className="field">
        <label>Base URL</label>
        <input type="url" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} required />
      </div>

      <div className="field">
        <label>Sitemap URL</label>
        <input
          type="url"
          value={sitemapUrl}
          onChange={(e) => setSitemapUrl(e.target.value)}
          placeholder="Leave blank to auto-discover"
        />
      </div>

      <div className="field">
        <label>Quick paths <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(one per line)</span></label>
        <textarea
          value={quickPaths}
          onChange={(e) => setQuickPaths(e.target.value)}
          rows={8}
          placeholder="/&#10;/about&#10;/products"
          style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.82rem' }}
        />
        <div className="field-hint">
          Curated list used by Quick Run. Leave empty to disable Quick Run for this project.
        </div>
      </div>

      <div className="field">
        <label>Static paths <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>(one per line)</span></label>
        <textarea
          value={staticPaths}
          onChange={(e) => setStaticPaths(e.target.value)}
          rows={4}
          placeholder="/&#10;/critical-page"
          style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: '0.82rem' }}
        />
        <div className="field-hint">
          Always included in Full runs even if missing from the sitemap.
        </div>
      </div>

      <div className="form-row">
        <div className="field">
          <label>Cron — Quick</label>
          <input
            value={cronQuick}
            onChange={(e) => setCronQuick(e.target.value)}
            placeholder="e.g. 0 8 * * *"
          />
        </div>
        <div className="field">
          <label>Cron — Full</label>
          <input
            value={cronFull}
            onChange={(e) => setCronFull(e.target.value)}
            placeholder="e.g. 0 2 * * 0"
          />
        </div>
      </div>

      {error && <div className="form-error">{error}</div>}

      <div className="form-actions">
        <button type="submit" className="btn btn-primary" disabled={submitting}>
          {submitting ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className="btn" onClick={onCancel} disabled={submitting}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export function Projects() {
  const { projects, loading, reload, setActiveProjectId } = useProjects();
  const [mode, setMode] = useState('list'); // 'list' | 'create' | 'edit'
  const [editing, setEditing] = useState(null);
  const modal = useModal();

  const handleDelete = async (project) => {
    const ok = await modal.confirm({
      title: `Delete project "${project.name}"`,
      message: `This permanently removes the project, all its runs, all its baselines, and all its baseline image files. This cannot be undone.`,
      confirmLabel: 'Delete project',
      cancelLabel: 'Cancel',
      danger: true,
    });
    if (!ok) return;
    try {
      await projectsService.delete(project.id);
      await reload();
    } catch (err) {
      modal.alert({ title: 'Failed', message: err.message });
    }
  };

  const handleCreated = async (project) => {
    await reload();
    setActiveProjectId(project.id);
  };

  const handleSaved = async () => {
    await reload();
    setMode('list');
    setEditing(null);
  };

  if (loading) return <Loading />;

  return (
    <>
      <header className="page-header">
        <div>
          <span className="page-eyebrow">Workspace</span>
          <h1>Projects</h1>
          <p className="page-subtitle">{projects.length} project{projects.length === 1 ? '' : 's'} under visual QA.</p>
        </div>
        <div className="page-header-actions">
          {mode === 'list' && (
            <button className="btn btn-primary" onClick={() => setMode('create')}>+ New project</button>
          )}
        </div>
      </header>

      <div className="container">
        {mode === 'create' && (
          <CreateProjectForm
            onCreated={handleCreated}
            onCancel={() => setMode('list')}
          />
        )}

        {mode === 'edit' && editing && (
          <EditProjectForm
            project={editing}
            onSaved={handleSaved}
            onCancel={() => { setMode('list'); setEditing(null); }}
          />
        )}

        {mode === 'list' && (
          projects.length === 0 ? (
            <div className="card" style={{ padding: '40px', textAlign: 'center' }}>
              <p style={{ marginTop: 0 }}>No projects yet.</p>
              <button className="btn btn-primary" onClick={() => setMode('create')}>
                Create your first project
              </button>
            </div>
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Slug</th>
                    <th>Base URL</th>
                    <th>Quick</th>
                    <th>Runs</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {projects.map((p) => (
                    <ProjectRow
                      key={p.id}
                      project={p}
                      onDelete={handleDelete}
                      onEdit={(proj) => { setEditing(proj); setMode('edit'); }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </div>
    </>
  );
}
