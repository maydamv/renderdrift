import { useFetch } from './useFetch.js';
import { runsService } from '../services';

export function useRunDetail(id) {
  const { data, loading, reload } = useFetch(
    () => Promise.all([runsService.get(id), runsService.getPages(id)])
      .then(([run, pagesData]) => ({ run, pages: pagesData.pages })),
    [id],
  );

  return {
    run: data?.run ?? null,
    pages: data?.pages ?? [],
    loading,
    reload,
  };
}
