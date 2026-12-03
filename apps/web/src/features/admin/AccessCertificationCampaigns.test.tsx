import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { AccessCertificationCampaigns } from './AccessCertificationCampaigns';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('../../services/apiClient', async (load) => ({ ...await load<typeof import('../../services/apiClient')>(), apiFetch: mocks.api }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: (key: string) => key === 'access_registry.review' }) }));

function renderCampaigns() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}><MemoryRouter><AccessCertificationCampaigns /></MemoryRouter></QueryClientProvider>);
}

afterEach(() => { cleanup(); mocks.api.mockReset(); });

it('shows a retryable error without claiming that the campaign list is empty', async () => {
  mocks.api.mockRejectedValue(new Error('ข้อมูลที่ส่งมาไม่ถูกต้อง'));
  renderCampaigns();
  const error = await screen.findByRole('alert');
  expect(error).toHaveTextContent('โหลด Campaign ไม่สำเร็จ');
  expect(error).toHaveTextContent('ข้อมูลที่ส่งมาไม่ถูกต้อง');
  expect(within(error).getByRole('button', { name: 'ลองใหม่' })).toBeEnabled();
  expect(screen.queryByText('ยังไม่มี Access Certification Campaign')).not.toBeInTheDocument();
});

it('reloads the campaigns when the user retries a failed request', async () => {
  mocks.api.mockRejectedValueOnce(new Error('โหลดข้อมูลไม่ได้')).mockResolvedValue([]);
  renderCampaigns();
  const error = await screen.findByRole('alert');
  fireEvent.click(within(error).getByRole('button', { name: 'ลองใหม่' }));
  expect(await screen.findByText('ยังไม่มี Access Certification Campaign')).toBeVisible();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(mocks.api).toHaveBeenCalledTimes(2);
  expect(mocks.api).toHaveBeenLastCalledWith('/api/v1/access-registry/campaigns', undefined, { silent: true });
});
