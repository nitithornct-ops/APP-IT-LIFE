import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveFormModuleTemplate } from './formModuleService';
import { formFieldSchema } from '../validators/forms';

export async function publishedTicketIntake(admin: SupabaseClient) {
  const binding = await resolveFormModuleTemplate<{ id: string; current_version: number }>(
    admin, 'ticket', 'id, current_version', true,
  );
  if (binding.error) throw binding.error;
  if (!binding.data) return null;
  const { id, current_version: version } = binding.data;
  const { data, error } = await admin.from('form_template_versions')
    .select('name, content_html, page_settings, field_schema')
    .eq('template_id', id).eq('version', version).single();
  if (error) throw error;
  return { id, version, name: data.name as string, html: data.content_html as string,
    settings: data.page_settings ?? {}, fields: requesterFields(data.field_schema ?? []) };
}

// Only explicitly designated requester inputs can be filled before a ticket exists.
export function requesterFields(schema: unknown[]) {
  return schema.flatMap(raw => {
    const result = formFieldSchema.safeParse(raw);
    if (!result.success) return [];
    const field = result.data;
    return /^request_[a-zA-Z0-9_]+$/.test(field.key)
      && ['text', 'textarea', 'number', 'date', 'checkbox', 'select'].includes(field.type)
      && (!field.condition || field.condition.fieldKey.startsWith('request_')) ? [field] : [];
  });
}

export function validateIntake(fields: ReturnType<typeof requesterFields>, input: Record<string, string | boolean>) {
  const values: Record<string, string | boolean> = {};
  for (const field of fields) {
    const rule = field.condition;
    if (rule) {
      const actual = String(input[rule.fieldKey] ?? '');
      const expected = rule.value ?? '';
      const visible = rule.operator === 'equals' ? actual === expected
        : rule.operator === 'not_equals' ? actual !== expected
        : rule.operator === 'contains' ? actual.toLowerCase().includes(expected.toLowerCase()) : !!actual.trim();
      if (!visible) continue;
    }
    const value = input[field.key];
    if (value == null || String(value).trim() === '' || (field.type === 'checkbox' && value === false)) {
      if (field.required) return { error: field.label };
      if (field.type === 'checkbox') values[field.key] = false;
      continue;
    }
    if ((field.type === 'checkbox') !== (typeof value === 'boolean')
      || (field.type === 'select' && !field.options?.includes(String(value)))
      || (field.type === 'number' && !Number.isFinite(Number(value)))
      || (field.type === 'date' && (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || !Number.isFinite(Date.parse(String(value)))))) {
      return { error: field.label };
    }
    values[field.key] = value;
  }
  return { values };
}
