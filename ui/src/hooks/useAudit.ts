import { useFetch } from './useFetch.js';
import { auditService } from '../services';

export function useAudit({ projectId, limit, offset, action, path }) {
  const { data, loading } = useFetch(
    () => projectId
      ? auditService.list(projectId, limit, offset, action, path)
      : Promise.resolve({ entries: [], total: 0 }),
    [projectId, limit, offset, action, path],
  );

  return {
    entries: data?.entries ?? [],
    total: data?.total ?? 0,
    loading,
  };
}
