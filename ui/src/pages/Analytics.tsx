import React, { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useProjects } from '../context/ProjectContext.jsx';
import { ProjectSelector } from '../components/ProjectSelector.jsx';
import { analyticsService } from '../services';
import { Loading } from '../components/Loading.jsx';

interface AnalyticsResponse {
  window_days: number;
  kpis: {
    total_runs: number;
    completed: number;
    errored: number;
    cancelled: number;
    running: number;
    pass_rate: number;
    error_rate: number;
    avg_duration_sec: number;
    audit_total: number;
  };
  statusBreakdown: { status: string; count: number }[];
  modeBreakdown: { mode: string; count: number }[];
  triggerBreakdown: { trigger: string; count: number }[];
  pageOutcomes: { auto_ok: number; approved: number; rejected: number; pending: number; new: number; error: number };
  runsPerDay: { day: string; count: number }[];
  baselines: { total: number; stale: number; very_stale: number };
}

function formatDurationSec(seconds: number): string {
  if (!seconds || !isFinite(seconds)) return '–';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return s ? `${m}m ${s}s` : `${m}m`;
}

function formatDay(day: string): string {
  const d = new Date(day);
  return d.toLocaleDateString(undefined, { day: 'numeric' });
}

export function Analytics() {
  const { activeProject, activeProjectId, projects, loading: projectsLoading } = useProjects();
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!activeProjectId) {
      setData(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    analyticsService
      .get(activeProjectId)
      .then((res) => { if (!cancelled) setData(res); })
      .catch(() => { if (!cancelled) setData(null); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeProjectId]);

  if (projectsLoading) return <Loading />;
  if (projects.length === 0) return <Navigate to="/app/projects" replace />;
  if (loading) return <Loading />;
  if (!data) return <Loading />;

  const { kpis, statusBreakdown, modeBreakdown, triggerBreakdown, pageOutcomes, runsPerDay, baselines } = data;
  const total = kpis.total_runs;
  const maxDay = Math.max(1, ...runsPerDay.map((d) => d.count));
  const pageTotal = pageOutcomes.auto_ok + pageOutcomes.approved + pageOutcomes.rejected + pageOutcomes.pending;

  return (
    <>
      <header className="page-header">
        <div>
          <span className="page-eyebrow">Insights</span>
          <h1>Analytics</h1>
          <p className="page-subtitle">
            {activeProject ? `${activeProject.name} · ` : ''}{total} run{total === 1 ? '' : 's'} total
          </p>
        </div>
        <div className="page-header-actions">
          <ProjectSelector />
        </div>
      </header>

      <div className="container">
        <div className="analytics-kpis">
          <KPI title="Total runs" value={total} />
          <KPI title="Pass rate" value={`${kpis.pass_rate}%`} tone={kpis.pass_rate >= 80 ? 'ok' : kpis.pass_rate >= 50 ? 'warn' : 'bad'} />
          <KPI title="Error rate" value={`${kpis.error_rate}%`} tone={kpis.error_rate > 20 ? 'bad' : kpis.error_rate > 5 ? 'warn' : 'ok'} />
          <KPI title="Avg duration" value={formatDurationSec(kpis.avg_duration_sec)} />
          <KPI title="Currently running" value={kpis.running} tone={kpis.running > 0 ? 'brand' : 'muted'} />
          <KPI title="Audit entries" value={kpis.audit_total} />
        </div>

        <div className="analytics-grid">
          <div className="card analytics-card">
            <div className="analytics-card-head">
              <h3>Runs per day · last {data.window_days} days</h3>
              <span>{runsPerDay.reduce((a, b) => a + b.count, 0)} runs</span>
            </div>
            <div className="analytics-bars">
              {runsPerDay.map((d) => (
                <div key={d.day} className="analytics-bar" title={`${d.day}: ${d.count} run${d.count === 1 ? '' : 's'}`}>
                  <div className="analytics-bar-track">
                    <div
                      className="analytics-bar-fill"
                      style={{ height: `${(d.count / maxDay) * 100}%` }}
                    />
                  </div>
                  <span className="analytics-bar-label">{formatDay(d.day)}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="card analytics-card">
            <div className="analytics-card-head"><h3>Run status</h3></div>
            <StatRow label="Completed" value={kpis.completed} total={total} tone="ok" />
            <StatRow label="Errored" value={kpis.errored} total={total} tone="bad" />
            <StatRow label="Cancelled" value={kpis.cancelled} total={total} tone="muted" />
            <StatRow label="Running / queued" value={kpis.running} total={total} tone="brand" />
          </div>

          <div className="card analytics-card">
            <div className="analytics-card-head"><h3>Page outcomes</h3></div>
            <StatRow label="Auto OK" value={pageOutcomes.auto_ok} total={pageTotal} tone="ok" />
            <StatRow label="Approved" value={pageOutcomes.approved} total={pageTotal} tone="ok" />
            <StatRow label="Rejected" value={pageOutcomes.rejected} total={pageTotal} tone="bad" />
            <StatRow label="Pending review" value={pageOutcomes.pending} total={pageTotal} tone="warn" />
          </div>

          <div className="card analytics-card">
            <div className="analytics-card-head"><h3>Run modes</h3></div>
            {modeBreakdown.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No data yet</div>
            )}
            {modeBreakdown.map((m) => (
              <StatRow key={m.mode} label={m.mode} value={m.count} total={total} tone="brand" />
            ))}
          </div>

          <div className="card analytics-card">
            <div className="analytics-card-head"><h3>Triggers</h3></div>
            {triggerBreakdown.length === 0 && (
              <div style={{ color: 'var(--text-muted)', fontSize: '0.82rem' }}>No data yet</div>
            )}
            {triggerBreakdown.map((t) => (
              <StatRow key={t.trigger} label={t.trigger} value={t.count} total={total} tone="brand" />
            ))}
          </div>

          <div className="card analytics-card">
            <div className="analytics-card-head"><h3>Baselines</h3></div>
            <StatRow label="Total" value={baselines.total} total={baselines.total} tone="brand" />
            <StatRow label="Stale (>30d)" value={baselines.stale} total={baselines.total} tone="warn" />
            <StatRow label="Very stale (>90d)" value={baselines.very_stale} total={baselines.total} tone="bad" />
          </div>
        </div>
      </div>
    </>
  );
}

function KPI({ title, value, tone }: { title: string; value: any; tone?: string }) {
  return (
    <div className={`analytics-kpi tone-${tone || 'muted'}`}>
      <div className="analytics-kpi-value">{value}</div>
      <div className="analytics-kpi-title">{title}</div>
    </div>
  );
}

function StatRow({ label, value, total, tone }: { label: string; value: number; total: number; tone: string }) {
  const pct = total > 0 ? Math.round((value / total) * 100) : 0;
  return (
    <div className="analytics-statrow">
      <div className="analytics-statrow-head">
        <span className="analytics-statrow-label">{label}</span>
        <span className="analytics-statrow-value">
          {value} <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>· {pct}%</span>
        </span>
      </div>
      <div className="analytics-statrow-track">
        <div className={`analytics-statrow-fill tone-${tone}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
