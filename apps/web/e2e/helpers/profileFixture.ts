import type { Page } from '@playwright/test';
import { installTicketUxFixture } from './ticketUxFixture.ts';

export async function installProfileFixture(page: Page) {
  await installTicketUxFixture(page);
  const profile = {
    id: 'staff-1', employee_code: 'IT-001', username: null,
    full_name: 'เจ้าหน้าที่ ทดสอบโปรไฟล์', email: 'profile@example.test', phone: '0812345678',
    status: 'active', timezone: 'Asia/Bangkok', preferred_language: 'th', notification_in_app_enabled: true,
    onboarding_completed_at: '2026-11-17T00:00:00Z',
  };
  const me = {
    profile,
    employeeDirectory: {
      department: { id: 'dep-1', name_th: 'เทคโนโลยีสารสนเทศ', name_en: null },
      position: { id: 'pos-1', name_th: 'เจ้าหน้าที่ระบบสารสนเทศ', name_en: null },
    },
    roles: [{ role_key: 'it_admin', role_name_th: 'ผู้ดูแลระบบ', role_name_en: 'IT Admin' }],
    permissions: ['dashboard.view', 'ticket.view', 'ticket.view_all', 'technician_skill.view', 'technician_skill.manage'],
  };
  const activity = Array.from({ length: 12 }, (_, index) => ({
    id: `activity-${index}`, source: 'login', action: `เข้าสู่ระบบครั้งที่ ${index + 1}`, result: 'success',
    detail: 'ตรวจสอบบัญชีสำเร็จ', ipAddress: null, userAgent: null,
    createdAt: `2026-11-17T${String(12 - index).padStart(2, '0')}:00:00Z`,
  }));
  const categories = ['Computer', 'Printer', 'Network', 'Email', 'ERP', 'Internet', 'Server', 'Software', 'Access', 'Backup', 'Security'];
  const skills = {
    technicianId: 'staff-1',
    skills: categories.map((name, index) => ({ categoryId: `cat-${index}`, name, level: null, note: null, assessedAt: null, openTickets: 0 })),
    assessedCount: 0, averageLevel: null, lastAssessedAt: null,
    workload: { open: 0, overdue: 0, dueToday: 0, unassessedCategories: 0, byStatus: [] },
    performance: { months: [], closedTotal: 0, slaPercent: null, averageRating: null, ratedCount: 0 },
    levels: [1, 2, 3, 4, 5].map(level => ({ level, label: `ระดับ ${level}`, short: `${level}` })),
    workloadAvailable: true, workloadSampled: false, canManage: true, generatedAt: '2026-11-17T05:00:00Z',
  };
  await page.route('**/auth/v1/user', route => route.fulfill({ json: {
    id: 'staff-1', email: profile.email, aud: 'authenticated', role: 'authenticated',
    factors: [], app_metadata: {}, user_metadata: {},
  } }));
  await page.route('**/api/v1/**', async route => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '');
    let data: unknown;
    if (path === '/auth/me') data = me;
    else if (path === '/auth/security-activity') data = activity;
    else if (path === '/technician-skills/me') data = skills;
    else if (path === '/line/my-link') data = {
      available: true, unavailableReason: '',
      account: { id: 'line-1', displayName: 'บัญชี LINE ทดสอบ', pictureUrl: '', fullName: profile.full_name, linkStatus: 'Linked', friendStatus: 'Friend', linkedAt: '2026-11-17T05:00:00Z' },
      notificationPreferences: { disabledTypes: [], updatedAt: null },
    };
    else if (path === '/auth/profile' && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      profile.full_name = body.fullName;
      profile.phone = body.phone;
      data = profile;
    } else if (path === '/auth/preferences' && route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON();
      profile.timezone = body.timezone;
      profile.preferred_language = body.preferredLanguage;
      profile.notification_in_app_enabled = body.inAppNotifications;
      data = profile;
    } else return route.fallback();
    await route.fulfill({ json: { success: true, data } });
  });
  return { me };
}
