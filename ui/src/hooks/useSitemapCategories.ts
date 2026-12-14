import { useState, useCallback } from 'react';
import { sitemapService } from '../services';

export function useSitemapCategories(projectId) {
  const [categories, setCategories] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async () => {
    if (!projectId) return null;
    if (categories || loading) return categories;
    setLoading(true);
    setError(null);
    try {
      const data = await sitemapService.getCategories(projectId);
      setCategories(data.categories);
      return data.categories;
    } catch (err) {
      setError(err);
      return null;
    } finally {
      setLoading(false);
    }
  }, [projectId, categories, loading]);

  return { categories, loading, error, load };
}
