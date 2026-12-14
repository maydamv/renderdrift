import { useFetch } from './useFetch.js';
import { baselinesService } from '../services';

export function useBaselines(projectId, search) {
  const { data, loading, setData } = useFetch(
    () => projectId ? baselinesService.list(projectId, search) : Promise.resolve({ baselines: [] }),
    [projectId, search],
  );

  return {
    baselines: data?.baselines ?? [],
    loading,
    setBaselines: (updater) => setData((prev) => ({
      ...prev,
      baselines: typeof updater === 'function'
        ? updater(prev?.baselines ?? [])
        : updater,
    })),
  };
}
