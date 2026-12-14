import { afterEach, expect, it, vi } from 'vitest';
import { bangkokDateTimeInputToIso, toBangkokDateTimeInput } from './date';

afterEach(() => vi.unstubAllEnvs());
it.each(['UTC', 'Asia/Bangkok', 'America/New_York'])('round trips the actual Bangkok instant with a device in %s', (zone) => {
  vi.stubEnv('TZ', zone);
  const instant = new Date('2026-11-27T02:00:00Z');
  expect(toBangkokDateTimeInput(instant)).toBe('2026-11-27T09:00');
  expect(bangkokDateTimeInputToIso('2026-11-27T09:00')).toBe(instant.toISOString());
  expect(toBangkokDateTimeInput(new Date('2026-12-31T20:30:00Z'))).toBe('2027-01-01T03:30');
});
it('rejects an invalid or normalized calendar date', () => {
  expect(() => bangkokDateTimeInputToIso('invalid')).toThrow();
  expect(() => bangkokDateTimeInputToIso('2026-02-30T09:00')).toThrow();
});
