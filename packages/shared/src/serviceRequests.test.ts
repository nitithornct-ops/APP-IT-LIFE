import { describe, expect, it } from 'vitest';
import { serviceRequestFormSchema, validateServiceRequestAnswers, type ServiceRequestFormField } from './serviceRequests';

const fields: ServiceRequestFormField[] = [
  { key: 'purpose', label: 'วัตถุประสงค์', type: 'textarea', required: true },
  { key: 'quantity', label: 'จำนวน', type: 'number', required: true },
  { key: 'date', label: 'วันที่', type: 'date', required: true },
  { key: 'system', label: 'ระบบ', type: 'select', options: ['ERP', 'Email'], required: true },
  { key: 'confirmed', label: 'รับทราบเงื่อนไข', type: 'checkbox', required: true },
  { key: 'optional', label: 'ตัวเลือกเสริม', type: 'checkbox' },
];
const valid = { purpose: ' ขอใช้ระบบ ', quantity: '0', date: '2028-02-29', system: 'ERP', confirmed: true, optional: false };

describe('service request form answers', () => {
  it('requires all configured mandatory fields, including whitespace and unchecked consent', () => {
    const result = validateServiceRequestAnswers(fields, { purpose: '  ', confirmed: false });
    expect(result.errors.map((error) => error.field)).toEqual(['purpose', 'quantity', 'date', 'system', 'confirmed']);
  });
  it('normalizes valid answers without discarding zero or optional false', () => {
    expect(validateServiceRequestAnswers(fields, valid)).toEqual({
      errors: [], answers: { ...valid, purpose: 'ขอใช้ระบบ', quantity: 0 },
    });
  });
  it('rejects tampered choices, impossible dates, wrong types and unknown keys', () => {
    const result = validateServiceRequestAnswers(fields, {
      ...valid, purpose: {}, quantity: 'Infinity', date: '2026-02-29', system: 'Admin', confirmed: 'true', extra: 'injected',
    });
    expect(result.errors.map((error) => error.field)).toEqual(['extra', 'purpose', 'quantity', 'date', 'system', 'confirmed']);
  });
  it('omits empty optional inputs and accepts finite decimal numbers', () => {
    expect(validateServiceRequestAnswers([
      { key: 'note', label: 'หมายเหตุ', type: 'text' },
      { key: 'amount', label: 'จำนวน', type: 'number' },
    ], { note: '', amount: '12.5' })).toEqual({ errors: [], answers: { amount: 12.5 } });
  });
  it('rejects ambiguous catalog definitions before they can collect answers', () => {
    expect(serviceRequestFormSchema.safeParse([fields[0], fields[0]]).success).toBe(false);
    expect(serviceRequestFormSchema.safeParse([{ key: 'choice', label: 'เลือก', type: 'select' }]).success).toBe(false);
  });
});
