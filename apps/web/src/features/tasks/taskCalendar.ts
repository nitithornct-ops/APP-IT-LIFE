import { endOfMonth, endOfWeek, format, startOfMonth, startOfWeek } from 'date-fns';

export type CalendarMode = 'month' | 'week' | 'day' | 'agenda';

export function taskCalendarRange(anchor: Date, mode: CalendarMode) {
  const start = mode === 'month' ? startOfWeek(startOfMonth(anchor), { weekStartsOn: 0 })
    : mode === 'week' ? startOfWeek(anchor, { weekStartsOn: 1 })
      : mode === 'agenda' ? startOfMonth(anchor) : anchor;
  const end = mode === 'month' ? endOfWeek(endOfMonth(anchor), { weekStartsOn: 0 })
    : mode === 'week' ? endOfWeek(anchor, { weekStartsOn: 1 })
      : mode === 'agenda' ? endOfMonth(anchor) : anchor;
  return { from: format(start, 'yyyy-MM-dd'), to: format(end, 'yyyy-MM-dd') };
}
