const bangkokInputParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

/** Legacy inputs without an offset represent the Thai wall clock, never the server's timezone. */
export function normalizeBangkokDateTime(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(value.trim());
  if (!match) return null;
  const [, date, hour = '00', minute = '00', second = '00', fraction = '', zone = '+07:00'] = match;
  const calendarDate = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(calendarDate.getTime()) || calendarDate.toISOString().slice(0, 10) !== date
    || Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return null;
  const parsed = new Date(`${date}T${hour}:${minute}:${second}${fraction}${zone}`);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : null;
}

/** Value for datetime-local controls that explicitly display Thailand time. */
export function toBangkokDateTimeInput(value: Date | string | number): string {
  const normalized = typeof value === 'string' ? normalizeBangkokDateTime(value) : value;
  if (normalized === null) return '';
  const parsed = normalized instanceof Date ? normalized : new Date(normalized);
  if (!Number.isFinite(parsed.getTime())) return '';
  const parts = Object.fromEntries(bangkokInputParts.formatToParts(parsed).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}
