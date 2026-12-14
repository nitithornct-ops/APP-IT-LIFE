import { describe, expect, it } from 'vitest';
import { GOVERNANCE_DOMAINS } from './governanceConfig';
import { governanceFormBody, governanceStatusTone } from './governanceForms';

describe('Governance form values and status meanings', () => {
  it.each([['data-classification','data-assets','retentionDays'],['awareness','training-plans','passingScore'],['evidence','control-tests','sampleSize']])('omits an empty optional number in %s/%s', (domain, entity, key) => {
    const form = GOVERNANCE_DOMAINS.find((item) => item.domain === domain)!.forms.find((item) => item.entity === entity)!;
    expect(governanceFormBody(form, { [key]: '', notes: 'Keep this note' })).toEqual({ notes: 'Keep this note' });
    expect(governanceFormBody(form, { [key]: '0' })).toEqual({ [key]: 0 });
  });
  it.each([['ไม่สอดคล้อง','danger'],['ไม่ผ่าน','danger'],['รออนุมัติ','warning'],['สอดคล้องบางส่วน','warning'],['เปิด','warning'],['อนุมัติแล้ว รอดำเนินการ','warning'],['สอดคล้อง','success'],['ปิด','success']])('represents %s as %s', (status, tone) => {
    expect(governanceStatusTone(status)).toBe(tone);
  });
});
