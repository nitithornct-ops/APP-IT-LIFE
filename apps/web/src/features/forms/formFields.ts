import type { FormFieldDefinition } from '../../types/forms';

export function isFormValueMissing(field: FormFieldDefinition, value: unknown): boolean {
  if (field.type === 'checkbox') return value !== true;
  if (field.type === 'table') return !Array.isArray(value) || !value.some((row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim()));
  return value == null || String(value).trim() === '';
}

export function isFormFieldVisible(field: FormFieldDefinition, values: Record<string, unknown>): boolean {
  if (!field.condition) return true;
  const actual = values[field.condition.fieldKey] == null ? '' : String(values[field.condition.fieldKey]);
  const expected = field.condition.value ?? '';
  if (field.condition.operator === 'equals') return actual === expected;
  if (field.condition.operator === 'not_equals') return actual !== expected;
  if (field.condition.operator === 'contains') return actual.toLowerCase().includes(expected.toLowerCase());
  return actual.trim().length > 0;
}
