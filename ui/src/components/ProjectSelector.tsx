import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useProjects } from '../context/ProjectContext.jsx';
import { Select } from './Select.jsx';

export function ProjectSelector() {
  const { projects, activeProjectId, setActiveProjectId } = useProjects();
  const navigate = useNavigate();

  if (projects.length === 0) {
    return (
      <button className="btn" onClick={() => navigate('/app/projects')}>
        + New Project
      </button>
    );
  }

  const options = projects.map((p) => ({
    value: String(p.id),
    label: p.name,
  }));
  options.push({ value: '__manage__', label: 'Manage projects…' });

  return (
    <Select
      value={String(activeProjectId ?? '')}
      onChange={(v) => {
        if (v === '__manage__') {
          navigate('/app/projects');
          return;
        }
        setActiveProjectId(parseInt(v, 10));
      }}
      options={options}
    />
  );
}
