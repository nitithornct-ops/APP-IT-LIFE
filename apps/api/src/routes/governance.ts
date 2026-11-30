import type { Context } from 'hono';
import { csvCell } from '@itlife/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '../lib/supabase';
import { requireAuth } from '../middleware/auth';
import { writeAuditLog } from '../services/auditService';
import { evaluateHealthSnapshot } from '../services/governanceHealth';
import { executePersonnelLifecycle, personnelMutationFailure } from '../services/personnelService';
import type { AppEnv } from '../types';
import { dbFailJson } from '../utils/dbError';
import { fail, ok } from '../utils/response';
import { randomCodeSuffix } from '../utils/recordCode';
import { IncompleteRowsError, loadReportPages } from '../utils/completeRows';
import { governanceActionSchema, governanceCreateSchemas, governanceDpiaFieldsSchema, governanceDpiaUpdateSchema } from '../validators/governance';

type Row = Record<string, unknown>;
type EntityConfig = {
  entity: string;
  table: string;
  code: string;
  prefix: string;
  title: string;
  status: string;
  owner?: string;
  due?: string;
  score?: string;
};

type DomainConfig = {
  view: string;
  manage?: string;
  act?: string;
  /**
   * สิทธิ์ที่ใช้ตัดสินใจ approve/reject ของโดเมนนี้โดยเฉพาะ — ต้องประกาศแยกทุกโดเมน
   * ห้ามใช้ key ร่วมกันข้ามโดเมน มิฉะนั้นผู้ที่อนุมัติเรื่องหนึ่งได้จะอนุมัติทุกเรื่องได้
   * โดเมนที่ไม่ประกาศ = ไม่มีใครอนุมัติผ่าน endpoint นี้ได้ (fail-closed)
   */
  approve?: string;
  entities: EntityConfig[];
};

const DOMAINS: Record<string, DomainConfig> = {
  'data-classification': {
    view: 'data_class.view', manage: 'data_class.manage', act: 'data_class.approve', approve: 'data_class.approve',
    entities: [
      { entity: 'data-assets', table: 'governance_data_assets', code: 'data_code', prefix: 'DAT', title: 'data_name', status: 'status', owner: 'data_owner', due: 'next_review_date' },
      { entity: 'destruction-requests', table: 'data_destruction_requests', code: 'request_code', prefix: 'DST', title: 'data_name', status: 'status', owner: 'requester_email' },
    ],
  },
  compliance: {
    view: 'compliance.view', manage: 'compliance.manage',
    entities: [
      { entity: 'laws', table: 'legal_register', code: 'law_code', prefix: 'LAW', title: 'law_name', status: 'status', owner: 'owner', due: 'next_review_date' },
      { entity: 'obligations', table: 'compliance_obligations', code: 'obligation_code', prefix: 'OBL', title: 'requirement', status: 'status', owner: 'control_owner', due: 'due_date' },
      { entity: 'assessments', table: 'compliance_assessments', code: 'assessment_code', prefix: 'ASM', title: 'control_description', status: 'result', due: 'next_review_due' },
      { entity: 'corrective-actions', table: 'compliance_corrective_actions', code: 'action_code', prefix: 'CAP', title: 'title', status: 'status', owner: 'owner', due: 'due_date' },
      { entity: 'annual-attestations', table: 'governance_annual_attestations', code: 'attestation_code', prefix: 'ATT', title: 'scope', status: 'status', owner: 'attestor_email' },
    ],
  },
  privacy: {
    view: 'privacy.view', manage: 'privacy.manage', act: 'privacy.manage',
    entities: [
      { entity: 'ropa', table: 'privacy_ropa', code: 'ropa_code', prefix: 'ROPA', title: 'process_name', status: 'status', owner: 'data_owner', due: 'review_date' },
      { entity: 'consents', table: 'privacy_consents', code: 'consent_code', prefix: 'CNS', title: 'purpose', status: 'status' },
      { entity: 'dsr', table: 'privacy_dsr', code: 'request_code', prefix: 'DSR', title: 'request_type', status: 'status', owner: 'owner', due: 'due_date' },
      { entity: 'dpia', table: 'privacy_dpia_assessments', code: 'dpia_code', prefix: 'DPIA', title: 'processing_description', status: 'status', owner: 'owner', due: 'due_date' },
    ],
  },
  risk: {
    view: 'risk.view', manage: 'risk.manage', act: 'risk.accept', approve: 'risk.accept',
    entities: [
      { entity: 'risks', table: 'governance_risks', code: 'risk_code', prefix: 'RSK', title: 'title', status: 'status', owner: 'owner', due: 'due_date', score: 'risk_score' },
      { entity: 'risk-acceptances', table: 'governance_risk_acceptances', code: 'acceptance_code', prefix: 'RAK', title: 'rationale', status: 'status', owner: 'requested_by_email', due: 'expires_at' },
    ],
  },
  'ai-cloud': {
    view: 'ai_cloud.view', manage: 'ai_cloud.manage',
    entities: [
      { entity: 'ai-tools', table: 'governance_ai_tools', code: 'tool_code', prefix: 'AIT', title: 'tool_name', status: 'status', owner: 'owner' },
      { entity: 'cloud-services', table: 'governance_cloud_services', code: 'service_code', prefix: 'CLD', title: 'service_name', status: 'status', owner: 'owner', due: 'contract_expiry' },
    ],
  },
  awareness: {
    view: 'awareness.view', manage: 'awareness.manage', act: 'awareness.participate',
    entities: [
      { entity: 'training-plans', table: 'governance_training_plans', code: 'plan_code', prefix: 'TRN', title: 'topic', status: 'status', owner: 'responsible', due: 'planned_date' },
      { entity: 'acknowledgements', table: 'policy_acknowledgements', code: 'ack_code', prefix: 'ACK', title: 'policy_name', status: 'status', owner: 'acknowledger_email' },
      { entity: 'training-records', table: 'governance_training_records', code: 'record_code', prefix: 'REC', title: 'course_title', status: 'status', owner: 'participant_email' },
    ],
  },
  evidence: {
    view: 'evidence.view', manage: 'evidence.manage', act: 'audit_management.verify',
    entities: [
      { entity: 'controls', table: 'governance_controls', code: 'control_code', prefix: 'CTL', title: 'title', status: 'status', owner: 'owner', due: 'next_review_date' },
      { entity: 'evidence-items', table: 'governance_evidence_items', code: 'evidence_code', prefix: 'EVD', title: 'title', status: 'status', owner: 'owner', due: 'expires_at' },
      { entity: 'control-tests', table: 'governance_control_tests', code: 'test_code', prefix: 'TST', title: 'test_procedure', status: 'status', owner: 'tester_email', due: 'test_date' },
    ],
  },
  'audit-management': {
    view: 'audit_management.view', manage: 'audit_management.manage', act: 'audit_management.verify',
    entities: [
      { entity: 'audits', table: 'audit_engagements', code: 'audit_code', prefix: 'AUD', title: 'title', status: 'status', owner: 'lead_auditor', due: 'planned_end' },
      { entity: 'findings', table: 'audit_findings', code: 'finding_code', prefix: 'FND', title: 'title', status: 'status', owner: 'owner', due: 'due_date' },
    ],
  },
  documents: {
    view: 'governance_document.view', manage: 'governance_document.manage',
    entities: [{ entity: 'documents', table: 'governance_documents', code: 'document_code', prefix: 'DOC', title: 'title', status: 'status', owner: 'owner', due: 'review_date' }],
  },
  operations: {
    view: 'operations.view', manage: 'operations.manage',
    entities: [
      { entity: 'employee-lifecycle', table: 'employee_lifecycle_events', code: 'lifecycle_code', prefix: 'JML', title: 'employee_name', status: 'status', owner: 'requested_by_email', due: 'effective_date' },
      { entity: 'calendar-events', table: 'governance_calendar_events', code: 'event_code', prefix: 'CAL', title: 'title', status: 'status', owner: 'owner', due: 'start_date' },
      { entity: 'retention-runs', table: 'governance_retention_runs', code: 'run_code', prefix: 'RET', title: 'mode', status: 'status', owner: 'requested_by_email' },
      { entity: 'operational-checks', table: 'governance_operational_checks', code: 'check_code', prefix: 'OPS', title: 'check_name', status: 'status', owner: 'checked_by_email' },
    ],
  },
  integrations: {
    view: 'integration.view', manage: 'integration.manage',
    entities: [
      { entity: 'outbox', table: 'integration_outbox', code: 'integration_code', prefix: 'INT', title: 'event_type', status: 'status', owner: 'target_module', due: 'next_attempt_at' },
      { entity: 'record-links', table: 'record_links', code: 'link_code', prefix: 'LNK', title: 'link_type', status: 'status', owner: 'source_module' },
    ],
  },
};

const DETAIL_LABELS: Record<string, string> = {
  classification: 'ชั้นข้อมูล', system_name: 'ระบบ', retention_period: 'ระยะเก็บรักษา', law_name: 'กฎหมาย',
  category: 'หมวด', lawful_basis: 'ฐานกฎหมาย', request_type: 'ประเภทคำขอ', likelihood: 'โอกาส', impact: 'ผลกระทบ',
  residual_score: 'คะแนนคงเหลือ', vendor: 'ผู้ให้บริการ', provider: 'ผู้ให้บริการ', year: 'ปี', quarter: 'ไตรมาส',
  policy_version: 'เวอร์ชัน', audit_type: 'ประเภท Audit', finding_type: 'ประเภทข้อค้นพบ', version: 'เวอร์ชัน',
  event_type: 'เหตุการณ์', effective_date: 'วันที่มีผล', mode: 'โหมด', attempt_count: 'จำนวนครั้ง', source_module: 'โมดูลต้นทาง',
  expires_at: 'Evidence Expiry', test_date: 'วันที่ทดสอบ', screening_result: 'ผลคัดกรอง DPIA', risk_level: 'ระดับความเสี่ยง',
  start_date: 'วันที่เริ่ม', end_date: 'วันที่สิ้นสุด', attestation_year: 'ปีที่รับรอง',
};

const IGNORED_DETAILS = new Set([
  'id', 'created_at', 'updated_at', 'created_by', 'updated_by', 'deleted_at', 'legacy_id', 'payload',
  'result_payload', 'metadata', 'design_schema', 'verified_by', 'approved_by_id', 'requested_by_id',
  'law_id', 'obligation_id', 'assessment_id', 'data_asset_id', 'control_id', 'control_test_id', 'finding_id',
  'risk_id', 'change_request_id', 'audit_id', 'ropa_id', 'employee_id', 'related_record_id',
]);

export const governanceRoute = new Hono<AppEnv>();
governanceRoute.use('*', requireAuth);

async function hasPermission(c: Context<AppEnv>, key?: string): Promise<boolean> {
  if (!key) return false;
  const { data, error } = await c.get('supabase').rpc('has_permission', { permission_key_input: key });
  return !error && data === true;
}

function code(prefix: string): string {
  const now = new Date();
  const date = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}${String(now.getUTCDate()).padStart(2, '0')}`;
  return `${prefix}-${date}-${randomCodeSuffix()}`;
}

function camelToSnake(value: string): string { return value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`); }
function snakeBody(body: Row): Row { return Object.fromEntries(Object.entries(body).map(([key, value]) => [camelToSnake(key), value === '' ? null : value])); }
function textValue(value: unknown, fallback = '—'): string { return value === null || value === undefined || value === '' ? fallback : String(value); }

function actionsFor(domain: string, entity: string, row: Row, canManage: boolean, canAct: boolean, actorEmail: string): string[] {
  const status = textValue(row.status, '').toLocaleLowerCase('th');
  const actions: string[] = [];
  if (domain === 'data-classification' && entity === 'data-assets' && canManage && !/ยกเลิก|ทำลาย/.test(status)) actions.push('request-destruction');
  if (domain === 'data-classification' && entity === 'destruction-requests') {
    if (status === 'รออนุมัติ' && canAct) actions.push('approve', 'reject');
    if (status === 'อนุมัติแล้ว รอดำเนินการ' && canManage) actions.push('confirm-destroyed');
  }
  if (domain === 'risk' && entity === 'risk-acceptances') {
    if (status === 'รออนุมัติ' && canAct && String(row.requested_by_email ?? '').toLowerCase() !== actorEmail.toLowerCase()) actions.push('approve-acceptance', 'reject-acceptance');
  }
  if (domain === 'privacy' && entity === 'consents' && canManage && status === 'ใช้งาน') actions.push('withdraw');
  if (domain === 'privacy' && entity === 'dsr' && canManage && !/เสร็จสิ้น|ปฏิเสธ/.test(status)) actions.push('complete');
  if (domain === 'privacy' && entity === 'dpia') {
    if (['ร่าง', 'ต้องแก้ไข'].includes(status) && canManage) actions.push('edit-dpia', 'submit-dpia');
    if (status === 'รอตรวจ' && canAct) actions.push('approve-dpia', 'reject-dpia');
  }
  if (domain === 'awareness' && entity === 'training-plans' && canManage && !/เสร็จสิ้น|ยกเลิก/.test(status)) actions.push('complete');
  if (domain === 'compliance' && entity === 'corrective-actions' && canManage && status === 'รอตรวจสอบ' && String(row.owner ?? '').toLowerCase() !== actorEmail.toLowerCase()) actions.push('verify');
  if (domain === 'audit-management' && entity === 'findings' && canAct && status === 'รอตรวจยืนยัน' && String(row.owner ?? '').toLowerCase() !== actorEmail.toLowerCase()) actions.push('verify');
  if (domain === 'evidence' && entity === 'control-tests' && canAct && status === 'รอตรวจยืนยัน' && String(row.tester_email ?? '').toLowerCase() !== actorEmail.toLowerCase()) actions.push('verify-test');
  if (domain === 'compliance' && entity === 'annual-attestations') {
    if (status === 'ร่าง' && canManage) actions.push('submit-attestation');
    if (status === 'ส่งตรวจ' && canManage && String(row.attestor_email ?? '').toLowerCase() !== actorEmail.toLowerCase()) actions.push('approve-attestation', 'reject-attestation');
  }
  if (domain === 'integrations' && entity === 'outbox' && canManage) {
    if (/error|dead/.test(status)) actions.push('retry');
    if (/pending|error/.test(status) && !row.result_record_id) actions.push('cancel');
  }
  if (domain === 'operations' && entity === 'operational-checks' && canManage) actions.push('health-check');
  if (domain === 'operations' && entity === 'retention-runs' && canManage) actions.push('retention-preview');
  if (domain === 'operations' && entity === 'retention-runs' && canManage && row.mode === 'PREVIEW' && row.status === 'COMPLETED') actions.push('retention-apply');
  return actions;
}

function normalize(entity: EntityConfig, row: Row, domain: string, canManage: boolean, canAct: boolean, actorEmail: string): Row {
  const structural = new Set([entity.code, entity.title, entity.status, entity.owner ?? '', entity.due ?? '', entity.score ?? '']);
  const details = Object.entries(row)
    .filter(([key, value]) => !IGNORED_DETAILS.has(key) && !structural.has(key) && value !== null && typeof value !== 'object')
    .slice(0, 8)
    .map(([key, value]) => ({ label: DETAIL_LABELS[key] ?? key.replaceAll('_', ' '), value }));
  return {
    id: String(row.id), entity: entity.entity, code: textValue(row[entity.code], entity.prefix),
    title: textValue(row[entity.title]), subtitle: row.notes ? String(row.notes) : null,
    status: textValue(row[entity.status], 'ไม่ระบุ'), owner: entity.owner ? textValue(row[entity.owner], '') || null : null,
    due_date: entity.due && row[entity.due] ? String(row[entity.due]) : null,
    score: entity.score && row[entity.score] !== null && row[entity.score] !== undefined ? Number(row[entity.score]) : null,
    details, actions: actionsFor(domain, entity.entity, row, canManage, canAct, actorEmail),
    updatedAt: row.updated_at ?? null,
    ...(domain === 'privacy' && entity.entity === 'dpia' && canManage && ['ร่าง', 'ต้องแก้ไข'].includes(String(row.status)) ? {
      editValues: Object.fromEntries(Object.keys(governanceDpiaFieldsSchema.shape).map((key) => [key, row[camelToSnake(key)] ?? ''])),
      reviewComment: row.approval_comment ?? null,
    } : {}),
  };
}

async function loadDomain(client: SupabaseClient, domain: string, config: DomainConfig, canManage: boolean, canAct: boolean, actorEmail: string) {
  const results = await Promise.all(config.entities.map(async (entity) => {
    const data = await loadReportPages(entity.entity, (start, end) => client.from(entity.table)
      .select('*', { count: 'exact' })
      .order('created_at', { ascending: false }).order('id', { ascending: false }).range(start, end));
    return { entity, data };
  }));
  const rows = results.flatMap((result) => result.data.map((row) => normalize(result.entity, row, domain, canManage, canAct, actorEmail)));
  const today = Date.now();
  const terminal = /ปิด|เสร็จสิ้น|ยกเลิก|ปฏิเสธ|ทำลายแล้ว|ใช้งาน|compliant|completed|cancelled/i;
  const reviewTerminal = /ปิด|เสร็จสิ้น|ยกเลิก|ปฏิเสธ|ทำลายแล้ว|compliant|completed|cancelled/i;
  const reviewEntities = new Set(config.entities.filter((entity) => ['review_date', 'next_review_date', 'next_review_due'].includes(entity.due ?? '')).map((entity) => entity.entity));
  const dateParts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(today));
  const datePart = (type: Intl.DateTimeFormatPartTypes) => dateParts.find((part) => part.type === type)?.value ?? '';
  const bangkokDate = `${datePart('year')}-${datePart('month')}-${datePart('day')}`;
  const open = rows.filter((row) => !terminal.test(String(row.status))).length;
  const overdue = rows.filter((row) => {
    if (!row.due_date) return false;
    const review = reviewEntities.has(String(row.entity));
    const due = String(row.due_date);
    const passed = review && /^\d{4}-\d{2}-\d{2}$/.test(due) ? due < bangkokDate : new Date(due).getTime() < today;
    return passed && !(review ? reviewTerminal : terminal).test(String(row.status));
  }).length;
  const highRisk = rows.filter((row) => Number(row.score ?? 0) >= 16).length;
  return {
    records: rows,
    metrics: [
      { label: 'รายการทั้งหมด', value: rows.length, tone: 'primary' },
      { label: 'รายการที่ต้องติดตาม', value: open, tone: open ? 'amber' : 'teal' },
      { label: 'เกินกำหนด', value: overdue, tone: overdue ? 'danger' : 'gray' },
      { label: domain === 'risk' ? 'ความเสี่ยงสูง/วิกฤต' : 'พร้อมตรวจสอบ', value: domain === 'risk' ? highRisk : rows.length - open, tone: highRisk ? 'danger' : 'teal' },
    ],
  };
}

async function loadDomainPage(client: SupabaseClient, domain: string, config: DomainConfig, canManage: boolean, canAct: boolean, actorEmail: string, page: number, search: string, calendarMonth?: string) {
  const { data, error } = await client.rpc('governance_domain_page', { domain_input: domain, search_input: search, page_input: page, page_size_input: 25, calendar_month_input: calendarMonth ? `${calendarMonth}-01` : null });
  if (error) throw error;
  const result = data as { records: Array<{ entity: string; record: Row }>; total: number; allRows: number; openRows: number; overdueRows: number; highRiskRows: number };
  const records = result.records.map((item) => {
    const entity = config.entities.find((candidate) => candidate.entity === item.entity);
    if (!entity) throw new Error('Unknown governance entity');
    return normalize(entity, item.record, domain, canManage, canAct, actorEmail);
  });
  return { records, pagination: { page, pageSize: 25, total: result.total }, metrics: [
    { label: 'รายการทั้งหมด', value: result.allRows, tone: 'primary' },
    { label: 'รายการที่ต้องติดตาม', value: result.openRows, tone: result.openRows ? 'amber' : 'teal' },
    { label: 'เกินกำหนด', value: result.overdueRows, tone: result.overdueRows ? 'danger' : 'gray' },
    { label: domain === 'risk' ? 'ความเสี่ยงสูง/วิกฤต' : 'พร้อมตรวจสอบ', value: domain === 'risk' ? result.highRiskRows : result.allRows - result.openRows, tone: result.highRiskRows ? 'danger' : 'teal' },
  ] };
}

function domainOrNull(value: string): DomainConfig | null { return Object.prototype.hasOwnProperty.call(DOMAINS, value) ? DOMAINS[value] : null; }
function entityOrNull(config: DomainConfig, value: string): EntityConfig | null { return config.entities.find((item) => item.entity === value) ?? null; }

governanceRoute.get('/references', async (c) => {
  const requestId = c.get('requestId');
  const client = c.get('supabase');
  const [dataAssets, laws, obligations, assessments, controls, evidenceItems, controlTests, audits, findings, risks, capas, changes, ropa, employees] = await Promise.all([
    client.from('governance_data_assets').select('id,data_code,data_name,system_name,classification,status').order('data_name').limit(500),
    client.from('legal_register').select('id,law_code,law_name,short_name,status').order('law_name').limit(500),
    client.from('compliance_obligations').select('id,obligation_code,law_id,clause,requirement,status').order('obligation_code').limit(500),
    client.from('compliance_assessments').select('id,assessment_code,obligation_id,result,assessment_date').order('assessment_date', { ascending: false }).limit(500),
    client.from('governance_controls').select('id,control_code,domain,title,status,owner').order('control_code').limit(500),
    client.from('governance_evidence_items').select('id,evidence_code,control_id,title,status,expires_at').order('created_at', { ascending: false }).limit(500),
    client.from('governance_control_tests').select('id,test_code,control_id,test_date,result,status').order('test_date', { ascending: false }).limit(500),
    client.from('audit_engagements').select('id,audit_code,title,status').order('updated_at', { ascending: false }).limit(500),
    client.from('audit_findings').select('id,finding_code,title,status,owner').order('updated_at', { ascending: false }).limit(500),
    client.from('governance_risks').select('id,risk_code,title,status,risk_score').order('updated_at', { ascending: false }).limit(500),
    client.from('compliance_corrective_actions').select('id,action_code,title,status,owner').order('updated_at', { ascending: false }).limit(500),
    client.from('change_requests').select('id,change_number,title,status').order('updated_at', { ascending: false }).limit(500),
    client.from('privacy_ropa').select('id,ropa_code,process_name,status').order('updated_at', { ascending: false }).limit(500),
    client.from('employees').select('id,employee_code,first_name_th,last_name_th,email,status').order('employee_code').limit(500),
  ]);
  const rows = <T>(result: { data: T[] | null; error: unknown }): T[] => result.error ? [] : result.data ?? [];
  const references = {
    dataAssets: rows(dataAssets).map((item) => ({ id: item.id, label: `${item.data_code} · ${item.data_name}`, description: `${item.system_name} · ${item.classification} · ${item.status}` })),
    laws: rows(laws).map((item) => ({ id: item.id, label: `${item.law_name}${item.short_name ? ` (${item.short_name})` : ''}`, description: `${item.law_code} · ${item.status}` })),
    obligations: rows(obligations).map((item) => ({ id: item.id, label: `${item.obligation_code} · ${item.clause || 'ไม่ระบุมาตรา'}`, description: `${item.requirement} · ${item.status}` })),
    assessments: rows(assessments).map((item) => ({ id: item.id, label: `${item.assessment_code} · ${item.result}`, description: `${item.assessment_date} · obligation ที่ผูกไว้` })),
    controls: rows(controls).map((item) => ({ id: item.id, label: `${item.control_code} · ${item.title}`, description: `${item.domain} · Owner: ${item.owner || 'ไม่ระบุ'} · ${item.status}` })),
    evidenceItems: rows(evidenceItems).map((item) => ({ id: item.id, label: `${item.evidence_code} · ${item.title}`, description: `${item.status}${item.expires_at ? ` · หมดอายุ ${item.expires_at}` : ''}` })),
    controlTests: rows(controlTests).map((item) => ({ id: item.id, label: `${item.test_code} · ${item.result}`, description: `${item.test_date} · ${item.status}` })),
    audits: rows(audits).map((item) => ({ id: item.id, label: `${item.audit_code} · ${item.title}`, description: item.status })),
    findings: rows(findings).map((item) => ({ id: item.id, label: `${item.finding_code} · ${item.title}`, description: `${item.status} · Owner: ${item.owner || 'ไม่ระบุ'}` })),
    risks: rows(risks).map((item) => ({ id: item.id, label: `${item.risk_code} · ${item.title}`, description: `Score ${item.risk_score} · ${item.status}` })),
    capas: rows(capas).map((item) => ({ id: item.id, label: `${item.action_code} · ${item.title}`, description: `${item.status} · Owner: ${item.owner || 'ไม่ระบุ'}` })),
    changes: rows(changes).map((item) => ({ id: item.id, label: `${item.change_number} · ${item.title}`, description: item.status })),
    ropa: rows(ropa).map((item) => ({ id: item.id, label: `${item.ropa_code} · ${item.process_name}`, description: item.status })),
    employees: rows(employees).map((item) => ({ id: item.id, label: `${item.employee_code} · ${item.first_name_th} ${item.last_name_th}`.trim(), description: `${item.email || 'ไม่มีอีเมล'} · ${item.status}` })),
  };
  const referenceTypeLabels: Record<string, string> = {
    dataAssets: 'Data Asset', laws: 'กฎหมาย', obligations: 'ข้อกำหนด', assessments: 'Compliance Assessment',
    controls: 'Control', evidenceItems: 'Evidence', controlTests: 'Control Test', audits: 'Audit', findings: 'Finding',
    risks: 'Risk', capas: 'CAPA', changes: 'Change', ropa: 'RoPA', employees: 'พนักงาน',
  };
  const allRecords = Object.entries(references).flatMap(([type, options]) => options.map((option) => ({ ...option, label: `${referenceTypeLabels[type] ?? type} · ${option.label}` })));
  return c.json(ok(requestId, { ...references, allRecords }));
});

governanceRoute.get('/:domain', async (c) => {
  const requestId = c.get('requestId'); const domain = c.req.param('domain'); const config = domainOrNull(domain);
  if (!config) return c.json(fail(requestId, 'GOVERNANCE_DOMAIN_NOT_FOUND', 'ไม่พบโมดูล Governance ที่ระบุ'), 404);
  if (!(await hasPermission(c, config.view))) return c.json(fail(requestId, 'FORBIDDEN', 'ไม่มีสิทธิ์เข้าถึงโมดูลนี้'), 403);
  const page = Number(c.req.query('page') ?? 1);
  const search = (c.req.query('search') ?? '').trim();
  const calendarMonth = c.req.query('calendarMonth');
  if (calendarMonth && (domain !== 'operations' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(calendarMonth))) return c.json(fail(requestId, 'GOVERNANCE_PAGE_INVALID', 'Invalid calendar month'), 400);
  if (!Number.isSafeInteger(page) || page < 1 || page > 1_000_000 || search.length > 200) return c.json(fail(requestId, 'GOVERNANCE_PAGE_INVALID', 'เงื่อนไขค้นหาหรือเลขหน้าไม่ถูกต้อง'), 400);
  const [canManage, canAct] = await Promise.all([hasPermission(c, config.manage), hasPermission(c, config.act)]);
  try {
    const record = c.req.query('record');
    if (record !== undefined) {
      const recordId = z.string().uuid().safeParse(record);
      const entity = entityOrNull(config, c.req.query('entity') ?? '');
      if (!recordId.success || !entity) return c.json(fail(requestId, 'GOVERNANCE_RECORD_INVALID', 'รายการหรือประเภทข้อมูลที่ระบุไม่ถูกต้อง'), 400);
      const { data, error } = await c.get('supabase').from(entity.table).select('*').eq('id', recordId.data).maybeSingle();
      if (error) return dbFailJson(c, 'GOVERNANCE_RECORD_LOAD_FAILED', error, 'โหลดรายละเอียดรายการไม่สำเร็จ');
      if (!data) return c.json(fail(requestId, 'GOVERNANCE_RECORD_NOT_FOUND', 'ไม่พบรายการที่ระบุหรือไม่มีสิทธิ์เข้าถึง'), 404);
      return c.json(ok(requestId, { domain, records: [normalize(entity, data, domain, canManage, canAct, c.get('userEmail'))], metrics: [], canManage, canAct, generatedAt: new Date().toISOString() }));
    }
    const result = await loadDomainPage(c.get('supabase'), domain, config, canManage, canAct, c.get('userEmail'), page, search, calendarMonth);
    return c.json(ok(requestId, { domain, ...result, canManage, canAct, generatedAt: new Date().toISOString() }));
  } catch (error) {
    if (error instanceof IncompleteRowsError) return c.json(fail(requestId, 'GOVERNANCE_INCOMPLETE', error.message), 400);
    return dbFailJson(c, 'GOVERNANCE_LOAD_FAILED', error instanceof Error ? error : { message: String(error) }, 'โหลดข้อมูลโมดูลนี้ไม่สำเร็จ');
  }
});

governanceRoute.post('/:domain/exports/csv', async (c) => {
  const requestId = c.get('requestId'); const domain = c.req.param('domain'); const config = domainOrNull(domain);
  if (!config) return c.json(fail(requestId, 'GOVERNANCE_DOMAIN_NOT_FOUND', 'ไม่พบโมดูล Governance ที่ระบุ'), 404);
  if (!(await hasPermission(c, 'evidence.export'))) return c.json(fail(requestId, 'FORBIDDEN', 'ไม่มีสิทธิ์ Export Evidence'), 403);
  try {
    const result = await loadDomain(c.get('supabase'), domain, config, false, false, c.get('userEmail'));
    const lines = ['domain,entity,code,title,status,owner,due_date,score'];
    for (const record of result.records) lines.push([domain, record.entity, record.code, record.title, record.status, record.owner, record.due_date, record.score].map(csvCell).join(','));
    await writeAuditLog(c.env, { actorId: c.get('userId'), actorEmail: c.get('userEmail'), action: 'EXPORT_CSV', module: 'governance', detail: { domain, rows: result.records.length }, requestId });
    return c.json(ok(requestId, { filename: `governance-${domain}-${new Date().toISOString().slice(0, 10)}.csv`, csv: lines.join('\r\n') }));
  } catch (error) {
    if (error instanceof IncompleteRowsError) return c.json(fail(requestId, 'GOVERNANCE_INCOMPLETE', error.message), 400);
    return dbFailJson(c, 'GOVERNANCE_EXPORT_FAILED', error instanceof Error ? error : { message: String(error) }, 'Export ข้อมูลไม่สำเร็จ');
  }
});

governanceRoute.post('/:domain/:entity', async (c) => {
  const requestId = c.get('requestId'); const actorId = c.get('userId'); const actorEmail = c.get('userEmail');
  const domain = c.req.param('domain'); const entityName = c.req.param('entity'); const config = domainOrNull(domain); const entity = config ? entityOrNull(config, entityName) : null;
  if (!config || !entity) return c.json(fail(requestId, 'GOVERNANCE_ENTITY_NOT_FOUND', 'ไม่พบประเภทรายการ Governance ที่ระบุ'), 404);
  const requiredPermission = domain === 'awareness' && entityName === 'acknowledgements' ? 'awareness.participate'
    : domain === 'operations' && entityName === 'employee-lifecycle' ? 'employee.manage' : config.manage;
  if (!(await hasPermission(c, requiredPermission))) return c.json(fail(requestId, 'FORBIDDEN', 'ไม่มีสิทธิ์เพิ่มรายการนี้'), 403);
  const schema = governanceCreateSchemas[`${domain}/${entityName}`];
  if (!schema) return c.json(fail(requestId, 'GOVERNANCE_CREATE_DISABLED', 'รายการประเภทนี้สร้างผ่าน workflow ของระบบเท่านั้น'), 405);
  let json: unknown;
  try { json = await c.req.json(); } catch { return c.json(fail(requestId, 'VALIDATION_ERROR', 'JSON ไม่ถูกต้อง'), 400); }
  const parsed = schema.safeParse(json);
  if (!parsed.success) return c.json(fail(requestId, 'VALIDATION_ERROR', 'ข้อมูลไม่ถูกต้อง', parsed.error.issues), 400);
  if (domain === 'operations' && entityName === 'employee-lifecycle') {
    const { employeeId, ...payload } = parsed.data as Row;
    const { data: event, error } = await createAdminClient(c.env).rpc('request_employee_lifecycle', {
      employee_id_input: employeeId, payload_input: payload, actor_id_input: actorId, actor_email_input: actorEmail,
    });
    if (error) return personnelMutationFailure(c, 'EMPLOYEE_LIFECYCLE_CREATE_FAILED', error);
    const result = await executePersonnelLifecycle(c.env, event.id);
    return c.json(ok(requestId, result), result.event.status === 'FAILED' ? 207 : 201);
  }
  const admin = createAdminClient(c.env); const body = snakeBody(parsed.data as Row); const now = new Date().toISOString();
  const insert: Row = { ...body, [entity.code]: entity.code === 'document_code' ? body.document_code : code(entity.prefix), created_by: actorId, updated_by: actorId };
  if (domain === 'risk' && entityName === 'risks') {
    insert.risk_score = Number(insert.likelihood) * Number(insert.impact);
    insert.residual_score = insert.residual_likelihood && insert.residual_impact ? Number(insert.residual_likelihood) * Number(insert.residual_impact) : null;
    insert.identified_date = now.slice(0, 10);
  }
  if (domain === 'privacy' && entityName === 'consents') insert.status = 'ใช้งาน';
  if (domain === 'privacy' && entityName === 'dsr') { insert.received_at = now; insert.due_date = insert.due_date || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10); }
  if (domain === 'privacy' && entityName === 'dpia') {
    const [{ data: ropa }, { data: dataAsset }] = await Promise.all([
      admin.from('privacy_ropa').select('id').eq('id', insert.ropa_id).maybeSingle(),
      insert.data_asset_id ? admin.from('governance_data_assets').select('id').eq('id', insert.data_asset_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    if (!ropa) return c.json(fail(requestId, 'ROPA_NOT_FOUND', 'ไม่พบ RoPA ที่เลือก'), 404);
    if (insert.data_asset_id && !dataAsset) return c.json(fail(requestId, 'DATA_ASSET_NOT_FOUND', 'ไม่พบชุดข้อมูลที่เลือก'), 404);
    insert.status = 'ร่าง';
  }
  if (domain === 'risk' && entityName === 'risk-acceptances') {
    const { data: risk } = await admin.from('governance_risks').select('id').eq('id', insert.risk_id).maybeSingle();
    if (!risk) return c.json(fail(requestId, 'RISK_NOT_FOUND', 'ไม่พบความเสี่ยงที่เลือก'), 404);
    insert.requested_by_id = actorId; insert.requested_by_email = actorEmail; insert.requested_at = now; insert.status = 'รออนุมัติ';
  }
  if (domain === 'evidence' && entityName === 'control-tests') {
    insert.tester_id = actorId; insert.tester_email = actorEmail; insert.status = 'รอตรวจยืนยัน';
  }
  if (domain === 'compliance' && entityName === 'annual-attestations') {
    insert.attestor_id = actorId; insert.attestor_email = actorEmail; insert.status = 'ร่าง';
  }
  if (domain === 'awareness' && entityName === 'acknowledgements') {
    insert.acknowledger_id = actorId; insert.acknowledger_email = actorEmail; insert.acknowledger_name = insert.signature_name;
    insert.acknowledged_at = now; insert.status = 'รับทราบแล้ว';
  }
  if (domain === 'compliance' && entityName === 'assessments') { insert.assessor_id = actorId; insert.assessor_email = actorEmail; }
  if (domain === 'data-classification' && entityName === 'destruction-requests') {
    const { data: asset } = await admin.from('governance_data_assets').select('id,data_name,classification').eq('id', insert.data_asset_id).maybeSingle();
    if (!asset) return c.json(fail(requestId, 'DATA_ASSET_NOT_FOUND', 'ไม่พบชุดข้อมูลที่ขอทำลาย'), 404);
    insert.data_name = asset.data_name; insert.classification = asset.classification; insert.requester_id = actorId; insert.requester_email = actorEmail; insert.requested_at = now; insert.status = 'รออนุมัติ';
  }
  const { data, error } = await admin.from(entity.table).insert(insert).select('*').single();
  if (error) return dbFailJson(c, 'GOVERNANCE_CREATE_FAILED', error);
  await writeAuditLog(c.env, { actorId, actorEmail, action: 'CREATE', module: `governance.${domain}`, targetTable: entity.table, targetId: data.id, detail: { entity: entityName, code: data[entity.code] }, requestId });
  const [canManage, canAct] = await Promise.all([hasPermission(c, config.manage), hasPermission(c, config.act)]);
  return c.json(ok(requestId, normalize(entity, data as Row, domain, canManage, canAct, actorEmail)), 201);
});

function dpiaFailure(c: Context<AppEnv>, error: { message?: string; code?: string }) {
  const messages: Record<string, string> = {
    DPIA_VERSION_CONFLICT: 'รายการมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุดก่อนดำเนินการ',
    DPIA_NOT_EDITABLE: 'แก้ไขได้เฉพาะ DPIA ที่เป็นร่างหรือถูกส่งกลับแก้ไข',
    DPIA_INVALID_TRANSITION: 'สถานะรายการเปลี่ยนไปแล้ว กรุณาโหลดข้อมูลล่าสุด',
    DPIA_SEGREGATION_OF_DUTIES: 'ผู้จัดทำหรือผู้ส่ง DPIA ไม่สามารถตรวจอนุมัติรายการของตนเองได้',
    DPIA_REJECTION_REASON_REQUIRED: 'กรุณาระบุเหตุผลที่ส่งกลับแก้ไข DPIA',
  };
  if (error.message && messages[error.message]) return c.json(fail(c.get('requestId'), error.message, messages[error.message]), 409);
  return dbFailJson(c, 'DPIA_SAVE_FAILED', error, 'บันทึก DPIA ไม่สำเร็จ');
}

governanceRoute.patch('/privacy/dpia/:id', async (c) => {
  const requestId = c.get('requestId');
  if (!(await hasPermission(c, 'privacy.manage'))) return c.json(fail(requestId, 'FORBIDDEN', 'ไม่มีสิทธิ์แก้ไข DPIA'), 403);
  let json: unknown;
  try { json = await c.req.json(); } catch { return c.json(fail(requestId, 'VALIDATION_ERROR', 'JSON ไม่ถูกต้อง'), 400); }
  const parsed = governanceDpiaUpdateSchema.safeParse(json);
  if (!parsed.success || !z.string().uuid().safeParse(c.req.param('id')).success) return c.json(fail(requestId, 'VALIDATION_ERROR', 'ข้อมูล DPIA ไม่ถูกต้อง'), 400);
  const { expectedUpdatedAt, ...payload } = parsed.data;
  const { data, error } = await c.get('supabase').rpc('save_governance_dpia', {
    record_id_input: c.req.param('id'), payload_input: payload, expected_updated_at_input: expectedUpdatedAt,
  });
  if (error) return dpiaFailure(c, error);
  return c.json(ok(requestId, normalize(DOMAINS.privacy.entities.find((item) => item.entity === 'dpia')!, data as Row, 'privacy', true, true, c.get('userEmail'))));
});

governanceRoute.post('/:domain/:entity/:id/actions/:action', async (c) => {
  const requestId = c.get('requestId'); const actorId = c.get('userId'); const actorEmail = c.get('userEmail');
  const domain = c.req.param('domain'); const entityName = c.req.param('entity'); const id = c.req.param('id'); const action = c.req.param('action');
  const config = domainOrNull(domain); const entity = config ? entityOrNull(config, entityName) : null;
  if (!config || !entity) return c.json(fail(requestId, 'GOVERNANCE_ENTITY_NOT_FOUND', 'ไม่พบประเภทรายการ Governance ที่ระบุ'), 404);
  // สิทธิ์ต้องมาจากโดเมนที่กำลังทำรายการเสมอ — ห้าม hard-code key ของโดเมนใดโดเมนหนึ่ง
  const actionPermission =
    action === 'approve' || action === 'reject' || action === 'approve-acceptance' || action === 'reject-acceptance'
      ? config.approve
      : action === 'verify' && domain === 'audit-management'
        ? 'audit_management.verify'
        : action === 'verify-test' && domain === 'evidence'
          ? 'audit_management.verify'
          : action === 'approve-dpia' || action === 'reject-dpia'
            ? config.act
            : action === 'approve-attestation' || action === 'reject-attestation'
              ? config.manage
        : config.manage;
  if (!(await hasPermission(c, actionPermission))) return c.json(fail(requestId, 'FORBIDDEN', 'ไม่มีสิทธิ์ดำเนินการนี้'), 403);
  let json: unknown = {};
  try { json = await c.req.json(); } catch { /* an empty body is valid for parameterless actions */ }
  const parsed = governanceActionSchema.safeParse(json);
  if (!parsed.success) return c.json(fail(requestId, 'VALIDATION_ERROR', 'ข้อมูล action ไม่ถูกต้อง', parsed.error.issues), 400);
  const admin = createAdminClient(c.env); const { data: current } = await admin.from(entity.table).select('*').eq('id', id).maybeSingle();
  if (!current) return c.json(fail(requestId, 'GOVERNANCE_RECORD_NOT_FOUND', 'ไม่พบรายการที่ระบุ'), 404);
  const body = parsed.data; const update: Row = { updated_by: actorId }; const now = new Date().toISOString();
  if (domain === 'privacy' && entityName === 'dpia' && ['submit-dpia', 'approve-dpia', 'reject-dpia'].includes(action)) {
    const { data, error } = await c.get('supabase').rpc('transition_governance_dpia', {
      record_id_input: id, action_input: action, expected_updated_at_input: body.expectedUpdatedAt ?? current.updated_at, comment_input: body.comment ?? null,
    });
    if (error) return dpiaFailure(c, error);
    return c.json(ok(requestId, normalize(entity, data as Row, domain, await hasPermission(c, config.manage), await hasPermission(c, config.act), actorEmail)));
  }
  if (action === 'request-destruction' && domain === 'data-classification' && entityName === 'data-assets') {
    const requestEntity = config.entities.find((item) => item.entity === 'destruction-requests')!;
    const requestInsert = { request_code: code('DST'), data_asset_id: id, data_name: current.data_name, classification: current.classification, reason: 'คำขอจากหน้า Data Classification', requester_id: actorId, requester_email: actorEmail, requested_at: now, status: 'รออนุมัติ', created_by: actorId, updated_by: actorId };
    const { data, error } = await admin.from(requestEntity.table).insert(requestInsert).select('*').single();
    if (error) return dbFailJson(c, 'DESTRUCTION_REQUEST_FAILED', error);
    await writeAuditLog(c.env, { actorId, actorEmail, action: 'REQUEST_DESTRUCTION', module: 'governance.data-classification', targetTable: requestEntity.table, targetId: data.id, detail: { dataAssetId: id }, requestId });
    return c.json(ok(requestId, normalize(requestEntity, data as Row, domain, true, false, actorEmail)), 201);
  }
  if (action === 'approve-acceptance' && domain === 'risk' && entityName === 'risk-acceptances' && current.status === 'รออนุมัติ') {
    if (current.requested_by_id === actorId) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้ขอ Risk Acceptance ไม่สามารถอนุมัติคำขอของตนเองได้'), 409);
    Object.assign(update, { status: 'อนุมัติ', approved_by_id: actorId, approved_by_email: actorEmail, approved_at: now });
  } else if (action === 'reject-acceptance' && domain === 'risk' && entityName === 'risk-acceptances' && current.status === 'รออนุมัติ') {
    if (!body.comment?.trim()) return c.json(fail(requestId, 'REJECTION_REASON_REQUIRED', 'กรุณาระบุเหตุผลที่ปฏิเสธ'), 400);
    if (current.requested_by_id === actorId) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้ขอ Risk Acceptance ไม่สามารถปฏิเสธคำขอของตนเองได้'), 409);
    Object.assign(update, { status: 'ปฏิเสธ', approval_comment: body.comment, approved_by_id: actorId, approved_by_email: actorEmail, approved_at: now });
  } else if (action === 'submit-attestation' && domain === 'compliance' && entityName === 'annual-attestations' && current.status === 'ร่าง') {
    Object.assign(update, { status: 'ส่งตรวจ', submitted_at: now });
  } else if (action === 'approve-attestation' && domain === 'compliance' && entityName === 'annual-attestations' && current.status === 'ส่งตรวจ') {
    if (current.attestor_id === actorId) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้ลงนาม Attestation ไม่สามารถอนุมัติของตนเองได้'), 409);
    Object.assign(update, { status: 'อนุมัติ', reviewed_by: actorId, reviewed_by_email: actorEmail, reviewed_at: now });
  } else if (action === 'reject-attestation' && domain === 'compliance' && entityName === 'annual-attestations' && current.status === 'ส่งตรวจ') {
    if (!body.comment?.trim()) return c.json(fail(requestId, 'REJECTION_REASON_REQUIRED', 'กรุณาระบุเหตุผลที่ปฏิเสธ Attestation'), 400);
    if (current.attestor_id === actorId) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้ลงนาม Attestation ไม่สามารถปฏิเสธของตนเองได้'), 409);
    Object.assign(update, { status: 'ปฏิเสธ', review_comment: body.comment, reviewed_by: actorId, reviewed_by_email: actorEmail, reviewed_at: now });
  } else if (action === 'verify-test' && domain === 'evidence' && entityName === 'control-tests' && current.status === 'รอตรวจยืนยัน') {
    if (current.created_by === actorId || current.tester_id === actorId || String(current.tester_email ?? '').toLowerCase() === actorEmail.toLowerCase()) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้ทดสอบไม่สามารถตรวจยืนยันผลทดสอบของตนเองได้'), 409);
    if (!body.evidenceUrl) return c.json(fail(requestId, 'VERIFICATION_EVIDENCE_REQUIRED', 'กรุณาระบุหลักฐานการตรวจยืนยันแบบ HTTPS'), 400);
    Object.assign(update, { status: 'ยืนยันแล้ว', verified_by: actorId, verified_by_email: actorEmail, verified_at: now, verification_evidence_url: body.evidenceUrl || null });
  } else if (action === 'approve' && current.status === 'รออนุมัติ') Object.assign(update, { status: 'อนุมัติแล้ว รอดำเนินการ', approved_by_id: actorId, approved_by_email: actorEmail, approved_at: now });
  else if (action === 'reject' && current.status === 'รออนุมัติ') {
    if (!body.comment?.trim()) return c.json(fail(requestId, 'REJECTION_REASON_REQUIRED', 'กรุณาระบุเหตุผลที่ปฏิเสธ'), 400);
    Object.assign(update, { status: 'ปฏิเสธ', approval_comment: body.comment, approved_by_id: actorId, approved_by_email: actorEmail, approved_at: now });
  } else if (action === 'confirm-destroyed' && current.status === 'อนุมัติแล้ว รอดำเนินการ') {
    if (!body.method?.trim() || !body.evidenceUrl) return c.json(fail(requestId, 'DESTRUCTION_EVIDENCE_REQUIRED', 'กรุณาระบุวิธีทำลายและ Evidence URL แบบ HTTPS'), 400);
    Object.assign(update, { status: 'ทำลายแล้ว', destruction_method: body.method, evidence_url: body.evidenceUrl, destroyed_by_id: actorId, destroyed_by_email: actorEmail, destroyed_at: now });
    await admin.from('governance_data_assets').update({ status: 'ทำลายแล้ว', updated_by: actorId }).eq('id', current.data_asset_id);
  } else if (action === 'withdraw' && current.status === 'ใช้งาน') Object.assign(update, { status: 'ถอนแล้ว', withdrawn_at: now, withdrawn_by_id: actorId });
  else if (action === 'complete' && domain === 'privacy') Object.assign(update, { status: 'เสร็จสิ้น', completed_at: now });
  else if (action === 'complete' && domain === 'awareness') Object.assign(update, { status: 'เสร็จสิ้น', completed_at: now });
  else if (action === 'verify' && ['รอตรวจสอบ', 'รอตรวจยืนยัน'].includes(String(current.status))) {
    if (current.created_by === actorId || String(current.owner ?? '').toLowerCase() === actorEmail.toLowerCase()) return c.json(fail(requestId, 'SEGREGATION_OF_DUTIES', 'ผู้สร้างหรือเจ้าของรายการไม่สามารถตรวจยืนยันงานของตนเองได้'), 409);
    Object.assign(update, { status: domain === 'audit-management' ? 'ปิด' : 'เสร็จสิ้น', verified_by: actorId, verified_by_email: actorEmail, verified_at: now, verification_evidence_url: body.evidenceUrl || null });
  } else if (action === 'retry' && ['ERROR', 'DEAD'].includes(String(current.status))) Object.assign(update, { status: 'PENDING', next_attempt_at: now, last_error: null });
  else if (action === 'cancel' && ['PENDING', 'ERROR'].includes(String(current.status)) && !current.result_record_id) Object.assign(update, { status: 'CANCELLED', cancelled_at: now, cancelled_by: actorId });
  else if (action === 'health-check' && domain === 'operations') {
    // ผลการตรวจต้องมาจากการอ่านสถานะจริงเสมอ ห้ามบันทึก PASS ตายตัว — แถวในตารางนี้ถูกใช้เป็น
    // หลักฐานการควบคุมให้ผู้ตรวจสอบภายนอก การแต่งผลขึ้นมาจึงเป็นการสร้างหลักฐานเท็จ
    const snapshot = await c.get('supabase').rpc('governance_health_snapshot');
    const detail = evaluateHealthSnapshot(snapshot.data, snapshot.error?.message);
    const { data, error } = await admin.from('governance_operational_checks').insert({
      check_code: code('OPS'),
      check_name: 'Database and governance controls',
      check_type: 'AUTOMATED',
      status: detail.status,
      detail: detail.evidence,
      checked_by_id: actorId,
      checked_by_email: actorEmail,
      checked_at: now,
      created_by: actorId,
      updated_by: actorId,
    }).select('*').single();
    if (error) return dbFailJson(c, 'HEALTH_CHECK_FAILED', error);
    return c.json(ok(requestId, data));
  } else if (action === 'retention-preview' && domain === 'operations') {
    const { data, error } = await admin.rpc('run_governance_retention', { apply_changes: false, preview_run_id_input: null, requested_by_input: actorId, requested_by_email_input: actorEmail });
    if (error) return dbFailJson(c, 'RETENTION_PREVIEW_FAILED', error);
    return c.json(ok(requestId, data));
  } else if (action === 'retention-apply' && domain === 'operations') {
    if (current.mode !== 'PREVIEW' || current.status !== 'COMPLETED') return c.json(fail(requestId, 'RETENTION_PREVIEW_REQUIRED', 'ต้องเลือก Preview ที่เสร็จสมบูรณ์ก่อน Run Retention'), 409);
    const { data, error } = await admin.rpc('run_governance_retention', { apply_changes: true, preview_run_id_input: id, requested_by_input: actorId, requested_by_email_input: actorEmail });
    if (error) return dbFailJson(c, 'RETENTION_APPLY_FAILED', error);
    return c.json(ok(requestId, data));
  } else return c.json(fail(requestId, 'INVALID_STATE_TRANSITION', 'สถานะปัจจุบันไม่รองรับ action นี้'), 409);
  const { data, error } = await admin.from(entity.table).update(update).eq('id', id).select('*').single();
  if (error) return dbFailJson(c, 'GOVERNANCE_ACTION_FAILED', error);
  await writeAuditLog(c.env, { actorId, actorEmail, action: action.toUpperCase().replaceAll('-', '_'), module: `governance.${domain}`, targetTable: entity.table, targetId: id, detail: { from: current.status, to: data[entity.status] }, requestId });
  const [canManage, canAct] = await Promise.all([hasPermission(c, config.manage), hasPermission(c, config.act)]);
  return c.json(ok(requestId, normalize(entity, data as Row, domain, canManage, canAct, actorEmail)));
});
