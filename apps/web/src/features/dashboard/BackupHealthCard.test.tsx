import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import type { BackupDashboardSummary } from '../../types/backupMonitoring';
import { BackupHealthCard } from './BackupHealthCard';

const healthySummary: BackupDashboardSummary = {
  total_systems: 3,
  successful_systems: 3,
  success_label: '3/3',
  failure_count: 0,
  failure_items: [],
  recovery_due_items: [],
  dr_due_items: [],
  storage: { systems_over_threshold: 0, total_capacity_bytes: 0, total_used_bytes: 0, usage_percent: null },
  open_alert_count: 0,
  generated_at: '2026-11-24T03:30:00.000Z',
};

function renderCard(overrides: Partial<BackupDashboardSummary> = {}) {
  return render(<MemoryRouter><BackupHealthCard summary={{ ...healthySummary, ...overrides }} /></MemoryRouter>);
}

afterEach(cleanup);

describe('BackupHealthCard', () => {
  it('reports latest policy coverage separately from older failure history', () => {
    renderCard({ failure_count: 2, failure_items: [{ system_name: 'Database', count: 2, result: 'ล้มเหลว', latest_date: '2026-11-20' }] });

    const current = screen.getByRole('region', { name: 'Backup ล่าสุดตาม Policy' });
    expect(within(current).getByText('3/3 ระบบสำเร็จตามรอบ')).toBeVisible();
    expect(within(current).getByText('ครบตามรอบทุกระบบ').closest('[data-ui="badge"]')).toHaveAttribute('data-tone', 'success');
    const history = screen.getByRole('region', { name: 'ประวัติ Backup ที่ไม่สำเร็จ' });
    expect(within(history).getByText('2 ครั้ง')).toBeVisible();
    expect(within(history).getByText('จากประวัติที่โหลด ไม่ใช่สถานะล่าสุด')).toBeVisible();
    expect(within(history).getByText('Database')).toBeVisible();
  });

  it('flags incomplete latest backups even when no failure logs were returned', () => {
    renderCard({ successful_systems: 1, success_label: '1/3' });

    const current = screen.getByRole('region', { name: 'Backup ล่าสุดตาม Policy' });
    expect(within(current).getByText('1/3 ระบบสำเร็จตามรอบ')).toBeVisible();
    expect(within(current).getByText('ต้องตรวจสอบ 2 ระบบ').closest('[data-ui="badge"]')).toHaveAttribute('data-tone', 'warning');
    expect(within(current).queryByText('ครบตามรอบทุกระบบ')).not.toBeInTheDocument();
  });

  it('does not report success when no systems have policies', () => {
    renderCard({ total_systems: 0, successful_systems: 0, success_label: '0/0' });

    const current = screen.getByRole('region', { name: 'Backup ล่าสุดตาม Policy' });
    expect(within(current).getByText('ยังไม่มีข้อมูลตาม Policy')).toBeVisible();
    expect(within(current).getByText('ยังไม่มีระบบที่ติดตาม').closest('[data-ui="badge"]')).toHaveAttribute('data-tone', 'secondary');
    expect(within(current).queryByText(/ระบบสำเร็จตามรอบ/)).not.toBeInTheDocument();
  });

  it('shows recovery work, open alerts and the backup data timestamp with a link to the centre', () => {
    renderCard({
      open_alert_count: 2,
      recovery_due_items: [{ system_name: 'Database', reason: 'ยังไม่ได้ยืนยัน Restore ล่าสุด', next_test_due: null }],
      dr_due_items: [{ plan_name: 'DR Core', next_dr_exercise_due: '2026-11-23' }],
    });

    expect(screen.getByText('แจ้งเตือนที่ยังเปิด 2 รายการ')).toBeVisible();
    expect(screen.getByText('Database · ยังไม่ได้ยืนยัน Restore ล่าสุด')).toBeVisible();
    expect(screen.getByText('DR Core · DR Exercise เกินกำหนด')).toBeVisible();
    expect(screen.getByText('ข้อมูล Backup ณ เวลา 24 พฤศจิกายน 2569 10:30')).toBeVisible();
    expect(screen.getByRole('link', { name: 'เปิดศูนย์ Backup' })).toHaveAttribute('href', '/backup-monitoring');
  });
});
