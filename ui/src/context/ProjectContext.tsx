import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { projectsService } from '../services';

const STORAGE_KEY = 'visual-qa.activeProjectId';

interface ProjectContextValue {
  projects: any[];
  activeProject: any;
  activeProjectId: number | null;
  setActiveProjectId: (id: number | null) => void;
  reload: () => Promise<any[]> | void;
  loading: boolean;
}

const ProjectContext = createContext<ProjectContextValue>({
  projects: [],
  activeProject: null,
  activeProjectId: null,
  setActiveProjectId: () => {},
  reload: () => {},
  loading: true,
});

export function ProjectProvider({ children }) {
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeId, setActiveIdState] = useState(() => {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? parseInt(stored, 10) : null;
  });

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const { projects } = await projectsService.list();
      setProjects(projects || []);
      return projects || [];
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  // Once projects load, snap activeId to a real project (or null if none).
  // Skip while loading: on first render `projects` is still empty, and
  // treating that as "no projects" would wipe the remembered selection.
  useEffect(() => {
    if (loading) return;
    if (projects.length === 0) {
      setActiveIdState(null);
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    const exists = projects.some((p) => p.id === activeId);
    if (!exists) {
      const next = projects[0].id;
      setActiveIdState(next);
      localStorage.setItem(STORAGE_KEY, String(next));
    }
  }, [projects, activeId, loading]);

  const setActiveProjectId = useCallback((id) => {
    setActiveIdState(id);
    if (id == null) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, String(id));
  }, []);

  const activeProject = projects.find((p) => p.id === activeId) || null;

  return (
    <ProjectContext.Provider value={{
      projects,
      activeProject,
      activeProjectId: activeProject?.id ?? null,
      setActiveProjectId,
      reload,
      loading,
    }}>
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects() {
  return useContext(ProjectContext);
}
