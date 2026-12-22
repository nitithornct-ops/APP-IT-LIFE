import { ticketFormValues } from './ticketFormDocument';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { FormModuleKey } from './formModuleService';

// Read through the caller's RLS context, using an explicit projection for every module.
const sources = {
  ticket: ['tickets', 'id,ticket_no,title,description,status,priority,requester_name_snapshot,department_name_snapshot,requester_phone,location,erp_module,requester_position_snapshot,incident_at,intake_template_id,intake_template_version,intake_values', 'ticket_no', 'title'],
  incident: ['incidents', 'id,incident_number,title,status', 'incident_number', 'title'],
  change: ['change_requests', 'id,change_number,title,status', 'change_number', 'title'],
  contract: ['contracts', 'id,contract_number,name,status', 'contract_number', 'name'],
  audit: ['audit_engagements', 'id,audit_code,title,status', 'audit_code', 'title'],
  risk: ['governance_risks', 'id,risk_code,title,status', 'risk_code', 'title'],
  service_request: ['service_requests', 'id,service_code,service_name,summary,status', 'service_code', 'service_name'],
  asset_borrow: ['asset_loans', 'id,status,borrowed_at,due_at,purpose,returned_at,condition_before,condition_after,companion_equipment', 'id', 'purpose'],
} as const;

export const FORM_SOURCE_KEYS = new Set([...Object.values(sources).flatMap((source) => source[1].split(',')), 'source_code', 'record_title', 'requester_name', 'department', 'phone', 'issue_detail']);

export function replaceFormSourceValues(previous: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
  return { ...Object.fromEntries(Object.entries(previous).filter(([key]) => !FORM_SOURCE_KEYS.has(key) && !(key.startsWith('request_') && previous.ticket_no))), ...source };
}

export async function loadFormSourceValues(client: SupabaseClient, module: FormModuleKey, id?: string | null): Promise<Record<string, unknown>> {
  if (!id || module === 'custom') return {};
  const [table, projection, numberKey, titleKey] = sources[module];
  const result = await client.from(table).select(projection).eq('id', id).maybeSingle();
  if (result.error || !result.data) throw new Error('ไม่พบรายการต้นทาง หรือคุณไม่มีสิทธิ์อ่านข้อมูลของรายการนี้');
  const record = result.data as unknown as Record<string, unknown>;
  const { intake_values, ...columns } = record;
  const intake = Object.fromEntries(Object.entries(intake_values ?? {}).filter(([key, value]) =>
    /^request_[a-zA-Z0-9_]+$/.test(key) && ['boolean', 'string', 'number'].includes(typeof value)));
  const values = { ...columns, source_code: record[numberKey], record_title: record[titleKey] };
  if (module === 'ticket') return { ...values, ...ticketFormValues(record), ...intake, position: record.requester_position_snapshot, requester_name: record.requester_name_snapshot, department: record.department_name_snapshot, phone: record.requester_phone, issue_detail: [record.title, record.description].filter(Boolean).join('\n') };
  return values;
}
