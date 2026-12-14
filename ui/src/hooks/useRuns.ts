import { useFetch } from './useFetch.js';
import { runsService } from '../services';

export function useRuns({ projectId, limit, offset, status }) {
  const { data, loading, reload } = useFetch(
    () => projectId ? runsService.list(projectId, limit, offset, status) : Promise.resolve({ runs: [], total: 0 }),
    [projectId, limit, offset, status],
  );

  return {
    runs: data?.runs ?? [],
    total: data?.total ?? 0,
    loading,
    reload,
  };
}
