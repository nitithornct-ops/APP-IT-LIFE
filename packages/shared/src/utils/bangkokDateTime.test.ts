import { describe, expect, it } from 'vitest';
import { normalizeBangkokDateTime, toBangkokDateTimeInput } from './bangkokDateTime';

describe('Thai appointment times', () => {
  it('treats unzoned legacy values as Bangkok time and preserves explicit offsets', () => {
    for (const input of ['2026-11-26T09:00', '2026-11-26T09:00:00+07:00', '2026-11-26T02:00:00Z']) {
      expect(normalizeBangkokDateTime(input)).toBe('2026-11-26T02:00:00.000Z');
    }
    expect(normalizeBangkokDateTime('2026-11-26')).toBe('2026-11-25T17:00:00.000Z');
    expect(normalizeBangkokDateTime('2026-11-26T02:00:00.123456+00:00')).toBe('2026-11-26T02:00:00.123Z');
  });
  it('displays the Thai calendar and clock regardless of the host timezone', () => {
    expect(toBangkokDateTimeInput('2026-11-25T23:30:00Z')).toBe('2026-11-26T06:30');
    expect(toBangkokDateTimeInput(new Date('2026-11-26T02:00:00Z'))).toBe('2026-11-26T09:00');
  });
  it('rejects impossible dates and invalid times instead of shifting the appointment', () => {
    for (const input of ['', 'not-a-date', '2026-02-30T09:00', '2026-11-26T24:00', '2026-11-26T09:60', '2026-11-26T09:00+25:00']) {
      expect(normalizeBangkokDateTime(input)).toBeNull();
      expect(toBangkokDateTimeInput(input)).toBe('');
    }
  });
});
