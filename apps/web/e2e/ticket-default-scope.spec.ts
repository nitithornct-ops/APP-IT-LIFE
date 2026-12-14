import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { installTicketUxFixture, ticket } from './helpers/ticketUxFixture';

async function installRoleFixture(page: Page, role: string, canManage: boolean) {
  await installTicketUxFixture(page);
  await page.route('**/api/v1/auth/me', route => route.fulfill({ json: { success: true, data: {
    profile: { id: 'staff-1', full_name: 'ผู้ใช้ทดสอบ', status: 'active', onboarding_completed_at: '2026-11-16T00:00:00Z' },
    roles: [{ role_key: role, role_name_th: role }],
    permissions: ['ticket.view', ...(canManage ? ['ticket.view_all', 'ticket.update', 'ticket.assign'] : [])],
  } } }));
  const listRequests: URLSearchParams[] = [];
  await page.route(/\/api\/v1\/tickets(?:\?.*)?$/, async route => {
    const params = new URL(route.request().url()).searchParams;
    // KPI counts use the same endpoint without a sort; observe the displayed list only.
    if (params.has('sort')) listRequests.push(params);
    await route.fallback();
  });
  return listRequests;
}

for (const scenario of [
  { role: 'it_admin', canManage: true, scope: 'all', label: 'รายการทั้งหมด', mine: null, assigneeId: null },
  { role: 'super_admin', canManage: true, scope: 'all', label: 'รายการทั้งหมด', mine: null, assigneeId: null },
  { role: 'technician', canManage: true, scope: 'assigned', label: 'งานที่ฉันรับผิดชอบ', mine: null, assigneeId: 'staff-1' },
  { role: 'user', canManage: false, scope: 'reported', label: 'รายการที่ฉันแจ้ง', mine: 'true', assigneeId: null },
]) {
  test(`${scenario.role} opens Tickets in the appropriate default scope from the first request`, async ({ page }) => {
    const listRequests = await installRoleFixture(page, scenario.role, scenario.canManage);
    await page.goto('/tickets');
    await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
    await expect.poll(() => new URL(page.url()).searchParams.get('scope')).toBe(scenario.scope);
    await expect(page.getByRole('button', { name: scenario.label, exact: true })).toHaveClass(/bg-primary/);
    // Reloading the resulting URL must preserve the same scope.
    await page.reload();
    await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
    expect(listRequests.length).toBeGreaterThanOrEqual(2);
    for (const params of listRequests) {
      expect(params.get('mine')).toBe(scenario.mine);
      expect(params.get('assigneeId')).toBe(scenario.assigneeId);
    }
  });
}

test('admin retains an explicit assignee, status, page and sort from a shared link', async ({ page }) => {
  const listRequests = await installRoleFixture(page, 'it_admin', true);
  const query = new URLSearchParams({ scope: 'assigned', assigneeId: 'staff-2', status: 'ใหม่', page: '2', sort: 'due_at', order: 'asc' });
  await page.goto(`/tickets?${query}`);
  await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'งานที่ฉันรับผิดชอบ', exact: true })).toHaveClass(/bg-primary/);
  expect(new URL(page.url()).searchParams.toString()).toBe(query.toString());
  expect(listRequests.length).toBeGreaterThan(0);
  for (const params of listRequests) {
    expect(params.get('mine')).toBeNull();
    for (const key of ['assigneeId', 'status', 'page', 'sort', 'order']) expect(params.get(key)).toBe(query.get(key));
  }
  await page.getByRole('button', { name: 'รายการทั้งหมด', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('scope')).toBe('all');
  await expect.poll(() => listRequests.at(-1)?.get('assigneeId')).toBeNull();
});

test('admin can still choose and reload tickets they reported', async ({ page }) => {
  const listRequests = await installRoleFixture(page, 'it_admin', true);
  await page.goto('/tickets');
  await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'รายการที่ฉันแจ้ง', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('mine')).toBe('true');
  await expect.poll(() => listRequests.at(-1)?.get('mine')).toBe('true');
  await page.reload();
  await expect(page.getByRole('link', { name: ticket.title, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'รายการที่ฉันแจ้ง', exact: true })).toHaveClass(/bg-primary/);
  expect(listRequests.at(-1)?.get('mine')).toBe('true');
  expect(listRequests.at(-1)?.get('assigneeId')).toBeNull();
});
