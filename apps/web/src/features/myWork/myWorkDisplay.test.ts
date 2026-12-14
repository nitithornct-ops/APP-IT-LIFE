import { describe, expect, it } from 'vitest';
import type { MyWorkItem } from '../../types/dashboard';
import { countdownLabel, isDueToday, myWorkDue } from './myWorkDisplay';

const now = Date.parse('2026-11-25T03:00:00Z');
const item: MyWorkItem = { id: 'task-1', kind: 'task', source: 'งานส่วนตัว', title: 'งานวันนี้', status: 'ต้องทำ', priority: 'ปกติ', dueAt: '2026-11-25', riskScore: null, slaState: 'on_track', slaRemainingSeconds: null, isOverdue: false, snoozedUntil: null, path: '/tasks?record=task-1', action: 'เปิดงาน' };

describe('My Work due labels', () => {
  it('treats date-only tasks as due through the end of their Bangkok calendar day', () => {
    expect(myWorkDue(item, now)).toMatchObject({ label: '25 พ.ย. 2569', overdue: false });
    expect(countdownLabel(item, now)).toEqual({ label: 'ครบกำหนดวันนี้', tone: 'warning' });
    expect(isDueToday(item, now)).toBe(true);
    expect(countdownLabel(item, Date.parse('2026-11-25T17:00:00Z'))).toEqual({ label: 'เกินกำหนด 1 วัน', tone: 'danger' });
  });

  it('recognizes date-only metadata while preserving precise timed SLA and paused work', () => {
    expect(countdownLabel({ ...item, dueAt: '2026-11-25T16:59:59.999Z', dueDateOnly: true }, now).label).toBe('ครบกำหนดวันนี้');
    const timed = { ...item, kind: 'ticket' as const, dueAt: '2026-11-25T02:00:00Z', dueDateOnly: false, slaState: 'overdue' as const };
    expect(countdownLabel(timed, now)).toEqual({ label: 'เกิน SLA 1 ชม. 0 น.', tone: 'danger' });
    expect(countdownLabel({ ...timed, slaState: 'paused' }, now)).toEqual({ label: 'หยุดนับ SLA', tone: 'secondary' });
    expect(myWorkDue({ ...timed, slaState: 'paused' }, now).overdue).toBe(false);
    expect(countdownLabel({ ...timed, kind: 'task' }, now).label).toBe('เกินกำหนด 1 ชม. 0 น.');
  });
});
