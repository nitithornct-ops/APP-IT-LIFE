const DAY_MS = 86_400_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const bangkokDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
});

function calendarDay(value: Date): number {
  const parts = bangkokDate.formatToParts(value);
  const number = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(number('year'), number('month') - 1, number('day')) / DAY_MS;
}

/** Calendar-day labels use the same Thai date that the user sees on screen. */
export function dashboardDaysUntil(value: string | null, now = new Date()): number | null {
  if (!value) return null;
  const due = new Date(value);
  if (Number.isNaN(due.getTime())) return null;
  const dueDay = DATE_ONLY.test(value) ? due.getTime() / DAY_MS : calendarDay(due);
  return dueDay - calendarDay(now);
}

/** Date-only tasks expire after their Thai calendar date; timestamps retain their exact deadline. */
export function dashboardDeadlinePassed(value: string | null, now = new Date()): boolean {
  if (!value) return false;
  if (DATE_ONLY.test(value)) return (dashboardDaysUntil(value, now) ?? 0) < 0;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && timestamp < now.getTime();
}

/** Use existing detail routes; list-based modules select the record through their query string. */
export function dashboardRecordPath(source: { key: string; path: string }, id: string): string {
  const record = encodeURIComponent(id);
  if (['tickets', 'service-requests', 'assets', 'incidents'].includes(source.key)) return `${source.path}/${record}`;
  const params = new URLSearchParams({ record: id });
  if (source.key === 'log-reviews') params.set('tab', 'systems');
  if (source.key === 'backups') params.set('tab', 'backups');
  if (source.key === 'contracts') params.set('tab', 'contracts');
  if (source.key === 'awareness') {
    params.set('domain', 'awareness');
    params.set('entity', 'training-plans');
  }
  return `${source.path}?${params.toString()}`;
}
