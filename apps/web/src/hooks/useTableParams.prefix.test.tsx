import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { useTableParams } from './useTableParams';

afterEach(cleanup);
it('keeps independent pages and filters for two server tables on the same screen', () => {
  const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/problems?page=11&search=network&knownPage=12&knownSearch=printer']}>{children}</MemoryRouter>;
  const { result } = renderHook(() => ({ main: useTableParams({ filters: ['search'] }), known: useTableParams({ filters: ['search'], prefix: 'known' }) }), { wrapper });
  expect(result.current.main.page).toBe(11);
  expect(result.current.known.page).toBe(12);
  act(() => result.current.known.setFilter('search', 'server'));
  expect(result.current.known.page).toBe(1);
  expect(result.current.known.filters.search).toBe('server');
  expect(result.current.main.page).toBe(11);
  expect(result.current.main.filters.search).toBe('network');
  act(() => result.current.known.setPageSize(25));
  expect(result.current.known.pageSize).toBe(25);
  expect(result.current.main.pageSize).toBe(10);
  act(() => result.current.known.reset());
  expect(result.current.known.filters.search).toBe('');
  expect(result.current.main.filters.search).toBe('network');
  expect(result.current.main.page).toBe(11);
});
