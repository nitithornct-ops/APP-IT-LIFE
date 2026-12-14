import type { ServiceCatalogItem } from '../../src/types/serviceCatalog';
import type { ServiceRequestDetail, ServiceRequestSummary } from '../../src/types/serviceRequests';

export const serviceCatalog: ServiceCatalogItem = {
  id: '00000000-0000-4000-8000-000000000003', service_code: 'SR-ERP', service_name: 'ขอใช้ระบบ ERP',
  category: 'ระบบงาน', description: 'ขอสิทธิ์ใช้งานระบบสำหรับปฏิบัติงาน', audience: 'พนักงาน', eligibility: null,
  form_schema: [
    { key: 'quantity', label: 'จำนวนที่ขอ', type: 'number', required: true },
    { key: 'system', label: 'ระบบที่ขอ', type: 'select', options: ['ERP', 'Email'], required: true },
    { key: 'consent', label: 'รับทราบเงื่อนไข', type: 'checkbox', required: true },
  ],
  attachment_required: false, sla_hours: 8, approval_mode: 'none', approval_group_id: null, fulfillment_group_id: null,
  checklist: [{ name: 'ตรวจสอบสิทธิ์', isRequired: true }], auto_assign: false, auto_create_task: false, estimated_cost: null,
  dependencies: [], suggested_knowledge: [], close_mode: 'requester_confirms', close_condition: null,
  status: 'active', version: 2, published_at: '2026-11-25T00:00:00Z', owner_id: null, documentation_url: null,
  effective_date: '2026-01-01', review_date: null, notes: null, created_at: '2026-11-25T00:00:00Z',
};
export const serviceSummary: ServiceRequestSummary = {
  visibleTotal: 145, mineTotal: 120, openMine: 102, pendingApproval: 2, actionTotal: 105, overdue: 3, availableCatalog: 125,
};
export const serviceDetail: ServiceRequestDetail = {
  id: '00000000-0000-4000-8000-000000000004', service_code: 'SR-ERP', service_name: serviceCatalog.service_name,
  summary: 'ขอใช้งาน ERP ฝ่ายคลังสินค้า', requester_id: 'requester-1', priority: 'ปานกลาง', status: 'กำลังดำเนินการ',
  approval_status: 'not_required', assignee_id: 'staff-1', assigned_group_id: null, service_owner_id: null, fulfillment_task_id: null,
  fulfillment_started_at: '2026-11-25T01:00:00Z', due_at: '2026-11-25T08:00:00Z', sla_paused_at: null, sla_paused_minutes: 0,
  estimated_cost: null, created_at: '2026-11-25T00:00:00Z', catalog_id: serviceCatalog.id, catalog_version: 2,
  form_schema_snapshot: [
    { key: 'quantity', label: 'จำนวนที่ขอ', type: 'number', required: true },
    { key: 'system', label: 'ระบบที่ขอ', type: 'select', options: ['ERP', 'Email'] },
    { key: 'consent', label: 'รับทราบเงื่อนไข', type: 'checkbox' },
  ],
  request_details: { quantity: 0, system: 'ERP', consent: false }, requested_for: null, business_justification: null,
  impact: 'ปานกลาง', sla_hours: 8, approval_mode: 'none', approval_group_id: null, approved_by: null, approved_at: null,
  close_mode: 'requester_confirms', fulfillment_notes: null, completion_evidence: null, requester_confirmed_at: null,
  requester_confirmation: null, completed_at: null, closed_at: null, cancel_reason: null, notes: null,
  service_catalog: { service_name: serviceCatalog.service_name, category: serviceCatalog.category },
  requester: { full_name: 'ผู้ขอทดสอบ', email: 'requester@example.test' }, assignee: { full_name: 'เจ้าหน้าที่ IT', email: 'staff@example.test' },
  service_owner: null, approval_group: null, history: [], attachments: [], sla_pause_reason: null,
  tasks: [{ id: 'check-1', request_id: '00000000-0000-4000-8000-000000000004', sequence: 1, task_name: 'ตรวจสอบสิทธิ์', task_type: null,
    owner_group_id: null, assignee_id: 'staff-1', is_required: true, status: 'รอดำเนินการ', due_at: null,
    completed_at: null, completed_by: null, evidence_link: null, notes: null }],
  cycle_time: { approvalMinutes: 0, fulfillmentMinutes: null },
  permissions: { canApprove: false, canUpdate: false, canAssign: false, canClose: false, canUpdateTasks: false, canConfirm: false, canCancel: false, canUpload: false },
};
