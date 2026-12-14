import type { DashboardTone } from '../../types/dashboard';

export function dashboardDueLabel(days: number, isOverdue = false): string {
  if (days < 0) return `เกิน ${Math.abs(days)} วัน`;
  if (days === 0 && isOverdue) return 'เกินกำหนดวันนี้';
  if (days === 0) return 'วันนี้';
  return `อีก ${days} วัน`;
}

export function dashboardBarWidth(value: number, values: number[]): number {
  const maximum = Math.max(1, ...values);
  return Math.min(100, Math.max(0, value / maximum * 100));
}

/** Counts have no shared denominator; only explicit percentages have a 0–100 scale. */
export function dashboardMetricPercent(value: string | number): number | null {
  if (typeof value !== 'string' || !/^\s*\d+(?:\.\d+)?\s*%\s*$/.test(value)) return null;
  const percent = Number.parseFloat(value);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent : null;
}

export function dashboardToneForDue(days: number): DashboardTone {
  if (days < 0) return 'danger';
  if (days <= 7) return 'amber';
  return 'primary';
}

