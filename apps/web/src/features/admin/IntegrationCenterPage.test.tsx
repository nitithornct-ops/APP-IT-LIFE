import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { IntegrationCenterResponse } from '../../types/integrations';
import { IntegrationCenterPage, IntegrationCenterPanel } from './IntegrationCenterPage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (load) => ({
  ...(await load<typeof import('../../services/apiClient')>()),
  apiFetch: mocks.apiFetch,
}));

afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });

const data: IntegrationCenterResponse = {
  generatedAt: '2026-08-23T08:00:00.000Z', canManage: true,
  retention: { days: 90, scope: 'ลบอัตโนมัติเฉพาะเหตุการณ์ที่จบงานแล้ว ไม่รวม Audit Log และข้อมูลธุรกิจ' },
  summary: { activeChannels: 2, delivered24h: 17, failed24h: 1, outboxWaiting: 1, outboxFailed: 1 },
  outbox: { pending: 1, processing: 0, completed: 12, error: 1, dead: 0, cancelled: 0 },
  channels: [
    { id: 'in-app', name: 'In-app Notification', status: 'degraded', description: 'แจ้งเตือนภายในระบบ', delivered24h: 12, detail: 'มีคิวผิดพลาด 1 รายการ' },
    { id: 'line-messaging', name: 'LINE Messaging API', status: 'active', description: 'แจ้งผู้ร้อง', delivered24h: 5, detail: 'เชื่อมต่อแล้ว' },
    { id: 'webhook', name: 'Generic Webhook', status: 'unavailable', description: 'ยังไม่มี adapter', delivered24h: null, detail: 'เตรียมโครงสร้างคิวแล้ว' },
  ],
  rules: [{ id: 'ticket-status', event: 'สถานะ Ticket เปลี่ยน', channel: 'LINE Messaging API', recipients: 'ผู้แจ้งที่ผูก LINE', status: 'active', managedBy: 'code' }],
  recentEvents: [{ id: 'out-1', source: 'outbox', code: 'INT-001', channel: 'notifications', eventType: 'NOTIFICATION', status: 'ERROR', attempt: '2/5', error: 'temporary failure', occurredAt: '2026-08-23T07:00:00Z', nextAttemptAt: '2026-08-23T09:00:00Z', actions: ['retry', 'cancel'] }],
};

const connectionData: IntegrationCenterResponse = {
  ...data,
  channels: [
    ...data.channels.map(channel => ({ ...channel, testable: true })),
    { id: 'line-login', name: 'LINE Login', status: 'active', description: 'เข้าสู่ระบบด้วย LINE', delivered24h: null, detail: 'พร้อมใช้งาน', testable: false },
  ],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

function connectionResult(status: 'PASS' | 'FAIL' | 'UNAVAILABLE', error: string | null = null) {
  return { status, message: status, error, latencyMs: status === 'UNAVAILABLE' ? null : 42, testedAt: '2026-11-24T08:00:00Z' };
}

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={client}><IntegrationCenterPage /></QueryClientProvider>);
}

function testRequests() {
  return mocks.apiFetch.mock.calls.filter(([, options]) => options?.method === 'POST');
}

describe('IntegrationCenterPanel', () => {
  it('previews completion and approval cards without sending a notification', () => {
    render(<IntegrationCenterPanel data={data} />);
    fireEvent.click(screen.getByRole('tab', { name: 'ตัวอย่างข้อความ' }));
    const examples = screen.getByRole('group', { name: 'รูปแบบตัวอย่างแจ้งเตือน LINE' });
    fireEvent.click(within(examples).getByRole('button', { name: 'เสร็จสิ้น' }));
    const completed = screen.getByLabelText('ตัวอย่างการ์ด LINE เสร็จสิ้น');
    expect(completed).toHaveTextContent('กำลังดำเนินการ → เสร็จสิ้น');
    expect(completed).toHaveTextContent('ประเมินและตรวจรับงาน');
    fireEvent.click(within(examples).getByRole('button', { name: 'รออนุมัติ' }));
    expect(screen.getByLabelText('ตัวอย่างการ์ด LINE รออนุมัติ')).toHaveTextContent('AR-2569-014');
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });

  it('shows real channel health, code-managed notification rules and actionable outbox failures', () => {
    render(<IntegrationCenterPanel data={data} />);

    expect(screen.getByText('In-app Notification')).toBeInTheDocument();
    expect(screen.getByText('LINE Messaging API', { selector: 'h3' })).toBeInTheDocument();
    expect(screen.getByText('Generic Webhook')).toBeInTheDocument();
    expect(screen.getByText('สถานะ Ticket เปลี่ยน')).toBeInTheDocument();
    expect(screen.getByText('INT-001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'คิวและประวัติ' }));
    expect(screen.getByRole('button', { name: /Retry/ })).toBeInTheDocument();
    expect(screen.getByText(/เก็บ 90 วัน/)).toBeInTheDocument();
    expect(screen.getByText(/ยังไม่มีตาราง Notification Rule/)).toBeInTheDocument();
  });

  it('labels database rules as inactive configuration and disables unsupported channels', () => {
    const configured: IntegrationCenterResponse = {
      ...data, templates: [], rules: [{ id: 'rule-1', event: 'ticket.updated', channel: 'In-app Notification', recipients: 'operator', status: 'active', managedBy: 'database' }],
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><IntegrationCenterPanel data={configured} /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'กฎและแม่แบบ' }));
    expect(screen.getByText('ตั้งค่าไว้ · ยังไม่ทำงาน')).toBeInTheDocument();
    expect(screen.getAllByText(/ยังไม่เชื่อมกับการส่งจริง/).length).toBeGreaterThan(0);
    for (const option of screen.getAllByRole('option', { name: /ยังไม่รองรับ/ })) expect(option).toBeDisabled();
    expect(screen.getAllByRole('option', { name: 'In-app Notification' }).some((option) => !option.hasAttribute('disabled'))).toBe(true);
  });

  it('keeps each test control inside its named channel card and excludes unsupported channels', () => {
    render(<IntegrationCenterPanel data={connectionData} onTestConnection={vi.fn()} />);

    for (const channel of connectionData.channels.filter(channel => channel.testable)) {
      expect(within(screen.getByRole('article', { name: channel.name })).getByRole('button', { name: `ทดสอบ ${channel.name}` })).toBeInTheDocument();
    }
    expect(within(screen.getByRole('article', { name: 'LINE Login' })).queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ทดสอบทั้งหมด' })).toBeInTheDocument();
  });
});

describe('IntegrationCenterPage connection tests', () => {
  it('tests only the selected channel, isolates loading and allows retry after a request failure', async () => {
    const firstAttempt = deferred<ReturnType<typeof connectionResult>>();
    const retryAttempt = deferred<ReturnType<typeof connectionResult>>();
    let attempts = 0;
    mocks.apiFetch.mockImplementation((url: string) => {
      if (url === '/api/v1/integrations/overview') return Promise.resolve(connectionData);
      if (url === '/api/v1/integrations/channels/line-messaging/test') return ++attempts === 1 ? firstAttempt.promise : retryAttempt.promise;
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    renderPage();

    const lineButton = await screen.findByRole('button', { name: 'ทดสอบ LINE Messaging API' });
    fireEvent.click(lineButton);
    fireEvent.click(lineButton);
    await waitFor(() => expect(testRequests()).toEqual([
      ['/api/v1/integrations/channels/line-messaging/test', { method: 'POST', body: '{}' }, { silent: true }],
    ]));
    expect(lineButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'ทดสอบ In-app Notification' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'ทดสอบ Generic Webhook' })).not.toHaveAttribute('aria-busy');

    firstAttempt.reject(new Error('Network interrupted'));
    const lineCard = within(screen.getByRole('article', { name: 'LINE Messaging API' }));
    expect(await lineCard.findByRole('alert')).toHaveTextContent('Network interrupted');
    expect(lineButton).toBeEnabled();
    expect(within(screen.getByRole('article', { name: 'In-app Notification' })).queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(lineButton);
    await waitFor(() => expect(testRequests()).toHaveLength(2));
    retryAttempt.resolve(connectionResult('PASS'));
    expect(await lineCard.findByText('ทดสอบผ่าน')).toBeInTheDocument();
    expect(lineCard.queryByText('Network interrupted')).not.toBeInTheDocument();
    expect(lineButton).not.toHaveAttribute('aria-busy');
    expect(testRequests().every(([url]) => url === '/api/v1/integrations/channels/line-messaging/test')).toBe(true);
  });

  it('tests all supported channels once and keeps concurrent PASS, FAIL and UNAVAILABLE results in their cards', async () => {
    const requests = {
      'in-app': deferred<ReturnType<typeof connectionResult>>(),
      'line-messaging': deferred<ReturnType<typeof connectionResult>>(),
      webhook: deferred<ReturnType<typeof connectionResult>>(),
    };
    mocks.apiFetch.mockImplementation((url: string) => {
      if (url === '/api/v1/integrations/overview') return Promise.resolve(connectionData);
      const channel = url.split('/')[5] as keyof typeof requests;
      return requests[channel]?.promise ?? Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    renderPage();

    const allButton = await screen.findByRole('button', { name: 'ทดสอบทั้งหมด' });
    fireEvent.click(allButton);
    fireEvent.click(allButton);
    await waitFor(() => expect(testRequests().map(([url]) => url).sort()).toEqual([
      '/api/v1/integrations/channels/in-app/test',
      '/api/v1/integrations/channels/line-messaging/test',
      '/api/v1/integrations/channels/webhook/test',
    ]));
    for (const name of ['In-app Notification', 'LINE Messaging API', 'Generic Webhook']) {
      expect(screen.getByRole('button', { name: `ทดสอบ ${name}` })).toHaveAttribute('aria-busy', 'true');
    }

    requests.webhook.resolve(connectionResult('UNAVAILABLE', 'Adapter not configured'));
    const webhookCard = within(screen.getByRole('article', { name: 'Generic Webhook' }));
    expect(await webhookCard.findByText('ยังไม่พร้อมทดสอบ')).toBeInTheDocument();
    expect(webhookCard.getByText('Adapter not configured')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ทดสอบ LINE Messaging API' })).toHaveAttribute('aria-busy', 'true');

    requests['line-messaging'].resolve(connectionResult('FAIL', 'LINE responded with HTTP 401'));
    const lineCard = within(screen.getByRole('article', { name: 'LINE Messaging API' }));
    expect(await lineCard.findByRole('alert')).toHaveTextContent('LINE responded with HTTP 401');
    requests['in-app'].resolve(connectionResult('PASS'));
    const inAppCard = within(screen.getByRole('article', { name: 'In-app Notification' }));
    expect(await inAppCard.findByText('ทดสอบผ่าน')).toBeInTheDocument();
    expect(inAppCard.queryByText('LINE responded with HTTP 401')).not.toBeInTheDocument();
    expect(lineCard.queryByText('ทดสอบผ่าน')).not.toBeInTheDocument();
    expect(webhookCard.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ทดสอบทั้งหมด' })).toBeEnabled();
    expect(testRequests()).toHaveLength(3);
  });

  it('shows channel status without test controls when the user cannot manage integrations', async () => {
    mocks.apiFetch.mockResolvedValue({ ...connectionData, canManage: false });
    renderPage();

    expect(await screen.findByRole('article', { name: 'In-app Notification' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /ทดสอบ/ })).not.toBeInTheDocument();
    expect(testRequests()).toHaveLength(0);
  });
});
