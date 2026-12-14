import type { MyWorkItem } from '../../types/dashboard';
import { formatThaiDate } from '../../utils/date';

export const approvalKinds = new Set<MyWorkItem['kind']>(['service_approval', 'access_approval', 'workflow_approval', 'change_test', 'change_approval']);
export const assignedKinds = new Set<MyWorkItem['kind']>([
  'ticket', 'service_request', 'access_fulfillment', 'incident', 'problem', 'vulnerability', 'backup', 'recovery_test',
  'log_review', 'contract_renewal', 'license_renewal', 'governance_capa', 'risk_treatment', 'audit_finding',
]);
export const scopes = ['all', 'approval', 'assigned', 'personal', 'overdue', 'today'] as const;
export type Scope = typeof scopes[number];
export type SortBy = 'risk_sla_due' | 'due_date';

export function isDateOnly(item: { dueAt: string | null; dueDateOnly?: boolean }): boolean {
  return item.dueDateOnly ?? Boolean(item.dueAt && /^\d{4}-\d{2}-\d{2}$/.test(item.dueAt));
}

function thaiDay(value: number): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value);
  return Date.UTC(part('year'), part('month') - 1, part('day')) / 86_400_000;
}

export function myWorkDeadline(item: { dueAt: string | null }): number | null {
  if (!item.dueAt) return null;
  const value = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(item.dueAt) ? `${item.dueAt}T23:59:59.999+07:00` : item.dueAt);
  return Number.isFinite(value) ? value : null;
}

export function isDueToday(item: { dueAt: string | null }, now = Date.now()): boolean {
  const due = myWorkDeadline(item);
  return due !== null && thaiDay(due) === thaiDay(now);
}

export function myWorkDue(item: { dueAt: string | null; dueDateOnly?: boolean; slaState?: string }, now: number) {
  const due = myWorkDeadline(item);
  if (due === null) return { label: 'ไม่มีกำหนด', overdue: false };
  return { label: formatThaiDate(due, isDateOnly(item) ? 'd MMM yyyy' : 'd MMM yyyy HH:mm'), overdue: item.slaState !== 'paused' && due < now };
}

export function countdownLabel(item: MyWorkItem, now: number): { label: string; tone: 'danger' | 'warning' | 'info' | 'secondary' } {
  if (item.slaState === 'paused') return { label: 'หยุดนับ SLA', tone: 'secondary' };
  const deadline = myWorkDeadline(item);
  if (deadline === null) return { label: 'ไม่มีกำหนด', tone: 'secondary' };
  if (isDateOnly(item)) {
    const days = thaiDay(deadline) - thaiDay(now);
    return days < 0 ? { label: `เกินกำหนด ${Math.abs(days)} วัน`, tone: 'danger' }
      : days === 0 ? { label: 'ครบกำหนดวันนี้', tone: 'warning' }
        : { label: `อีก ${days} วัน`, tone: days <= 7 ? 'warning' : 'info' };
  }
  const seconds = Math.round((deadline - now) / 1000);
  const absolute = Math.abs(seconds);
  const days = Math.floor(absolute / 86_400);
  const hours = Math.floor((absolute % 86_400) / 3_600);
  const minutes = Math.floor((absolute % 3_600) / 60);
  const duration = days > 0 ? `${days} วัน ${hours} ชม.` : hours > 0 ? `${hours} ชม. ${minutes} น.` : `${minutes} นาที`;
  const isSla = ['ticket', 'service_request', 'service_approval', 'workflow_approval'].includes(item.kind);
  if (seconds < 0) return { label: `เกิน${isSla ? ' SLA' : 'กำหนด'} ${duration}`, tone: 'danger' };
  return { label: `เหลือ ${duration}`, tone: seconds <= 14_400 ? 'warning' : 'info' };
}

export function compareBySort(left: MyWorkItem, right: MyWorkItem, sortBy: SortBy): number {
  const dueDiff = (myWorkDeadline(left) ?? Number.MAX_SAFE_INTEGER) - (myWorkDeadline(right) ?? Number.MAX_SAFE_INTEGER);
  if (sortBy === 'due_date') return dueDiff;
  const rank = { overdue: 0, due_soon: 1, on_track: 2, paused: 3, none: 4 };
  return (right.riskScore ?? -1) - (left.riskScore ?? -1) || rank[left.slaState] - rank[right.slaState] || dueDiff || left.title.localeCompare(right.title, 'th');
}
