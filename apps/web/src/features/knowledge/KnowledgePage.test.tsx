import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { KnowledgePage } from './KnowledgePage';
import { ApiError } from '../../services/apiClient';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../services/apiClient', async (load) => ({ ...(await load<typeof import('../../services/apiClient')>()), apiFetch: mocks.api }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: () => false }) }));
afterEach(() => { cleanup(); mocks.api.mockReset(); });

it('asks the server to search rather than filtering only the first loaded articles', async () => {
  mocks.api.mockImplementation((url: string) => Promise.resolve({
    articles: url.includes('search=') ? [{ id: 'older', article_code: 'KB-OLD', title: 'Older match', solution: 'Solution', status: 'เผยแพร่', views_count: 0, helpful_count: 0, tags: [] }] : [],
    categories: [], taxonomies: [], canManage: false, hasMore: false,
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><KnowledgePage /></MemoryRouter></QueryClientProvider>);
  const search = await screen.findByPlaceholderText('ค้นหาอาการ วิธีแก้ แท็ก หรือ synonym...');
  fireEvent.change(search, { target: { value: 'Older match' } });
  expect(await screen.findByText('Older match')).toBeVisible();
  expect(mocks.api).toHaveBeenCalledWith('/api/v1/knowledge?search=Older+match');
});

const olderArticle = { id: 'older', article_code: 'KB-OLD', title: 'บทความเก่าที่อยู่นอกหน้าแรก', solution: 'วิธีแก้ปัญหาฉบับเต็ม', status: 'เผยแพร่', version_number: 1, updated_at: '2026-11-27T02:00:00Z', views_count: 0, helpful_count: 0, tags: [] };
function renderLinkedArticle() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/knowledge?article=older']}><KnowledgePage /></MemoryRouter></QueryClientProvider>);
}
it('opens an article outside the first 500 results and stays closed after dismissal', async () => {
  mocks.api.mockImplementation((url: string) => Promise.resolve(url.endsWith('/view') ? olderArticle : { articles: [], categories: [], taxonomies: [], hasMore: true }));
  renderLinkedArticle();
  expect(await screen.findByRole('dialog')).toBeVisible();
  expect(screen.getByText('วิธีแก้ปัญหาฉบับเต็ม')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'ปิดบทความ' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  expect(mocks.api.mock.calls.filter(([url]) => String(url).endsWith('/view'))).toHaveLength(1);
});
it('shows a denied article link and allows retry after access is restored', async () => {
  let denied = true;
  mocks.api.mockImplementation((url: string) => url.endsWith('/view') && denied ? Promise.reject(new ApiError('PERMISSION_DENIED', 'ไม่มีสิทธิ์', 403)) : Promise.resolve(url.endsWith('/view') ? olderArticle : { articles: [], categories: [], taxonomies: [] }));
  renderLinkedArticle();
  expect(await screen.findByText('ไม่มีสิทธิ์อ่านบทความนี้')).toBeVisible();
  denied = false;
  fireEvent.click(screen.getByRole('button', { name: 'ลองใหม่' }));
  expect(await screen.findByRole('dialog')).toBeVisible();
});

it('opens the linked article even while its overview is unavailable', async () => {
  mocks.api.mockImplementation((url: string) => url.endsWith('/view') ? Promise.resolve(olderArticle) : Promise.reject(new ApiError('UNAVAILABLE', 'โหลดรายการบทความไม่สำเร็จ', 503)));
  renderLinkedArticle();
  expect(await screen.findByRole('dialog')).toBeVisible();
  expect(screen.getByText('วิธีแก้ปัญหาฉบับเต็ม')).toBeVisible();
});
