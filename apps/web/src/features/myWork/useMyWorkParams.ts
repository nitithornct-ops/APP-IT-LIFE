import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { scopes, type Scope, type SortBy } from './myWorkDisplay';

function pageNumber(value: string | null) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 1_000_000 ? parsed : 1;
}

export function useMyWorkParams() {
  const [params, setParams] = useSearchParams();
  const scope: Scope = scopes.find((value) => value === params.get('scope')) ?? 'all';
  const source = (params.get('source') ?? '').slice(0, 100);
  const sort: SortBy = params.get('sort') === 'due_date' ? 'due_date' : 'risk_sla_due';
  const panel = params.get('panel') === 'team' ? 'team' : params.get('panel') === 'snoozed' ? 'snoozed' : 'work';
  const patch = useCallback((values: Record<string, string | number>, replace = false) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(values)) {
        if (value === '' || value === 1 || (key === 'scope' && value === 'all') || (key === 'panel' && value === 'work') || (key === 'sort' && value === 'risk_sla_due')) next.delete(key);
        else next.set(key, String(value));
      }
      return next;
    }, { replace });
  }, [setParams]);
  const filter = useCallback((values: Partial<{ scope: Scope; source: string; sort: SortBy }>, view = '') => {
    patch({ ...values, page: 1, view, panel: 'work' });
  }, [patch]);
  return { scope, source, sort, panel, page: pageNumber(params.get('page')), teamPage: pageNumber(params.get('teamPage')), snoozedPage: pageNumber(params.get('snoozedPage')), view: params.get('view') ?? '', approval: params.get('approval'), patch, filter };
}
