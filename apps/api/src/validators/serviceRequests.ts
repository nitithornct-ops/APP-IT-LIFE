import { paginationQuerySchema, SERVICE_REQUEST_PRIORITIES, SERVICE_REQUEST_STATUSES } from '@itlife/shared';
import { z } from 'zod';

const priorityEnum = z.enum(SERVICE_REQUEST_PRIORITIES);

export const submitServiceRequestSchema = z.object({
  catalogId: z.string().guid('กรุณาเลือกบริการ'),
  requestedFor: z.string().trim().max(200).optional(),
  summary: z.string().trim().max(300).optional(),
  answers: z.record(z.string(), z.unknown()).optional(),
  businessJustification: z.string().trim().max(2000).optional(),
  priority: priorityEnum.optional(),
  impact: priorityEnum.optional(),
  idempotencyKey: z.string().trim().max(160).optional(),
});

export type SubmitServiceRequestInput = z.infer<typeof submitServiceRequestSchema>;

export const listServiceRequestsQuerySchema = paginationQuerySchema.extend({
  status: z.enum(SERVICE_REQUEST_STATUSES).optional(),
  priority: priorityEnum.optional(),
  search: z.string().trim().max(200).optional(),
  scope: z.enum(['mine', 'action', 'all']).optional(),
  assigneeId: z.string().guid().optional(),
  mine: z.enum(['true', 'false']).optional(),
  pendingMyApproval: z.enum(['true', 'false']).optional(),
});

export type ListServiceRequestsQuery = z.infer<typeof listServiceRequestsQuerySchema>;

/**
 * Endpoint เดียวรองรับทั้ง มอบหมาย/บันทึกการดำเนินงาน/ส่งรอผู้ใช้-ผู้ให้บริการ/ส่งรอยืนยันผล/
 * ปิดงาน/ผู้ขอยืนยันผล-ส่งกลับแก้ไข/ยกเลิก — ดู routes/serviceRequests.ts สำหรับ state machine
 * และสิทธิ์ต่อประเภทการเปลี่ยนแปลง (แนวทางเดียวกับ routes/tickets.ts ใน Module 4)
 */
export const updateServiceRequestSchema = z.object({
  status: z.enum(SERVICE_REQUEST_STATUSES).optional(),
  assigneeId: z.string().guid().nullable().optional(),
  assignedGroupId: z.string().guid().nullable().optional(),
  priority: priorityEnum.optional(),
  note: z.string().trim().max(2000).optional(),
  fulfillmentNotes: z.string().trim().max(2000).optional(),
  completionEvidence: z.string().trim().max(1000).optional(),
  cancelReason: z.string().trim().max(1000).optional(),
});

export type UpdateServiceRequestInput = z.infer<typeof updateServiceRequestSchema>;

export const approveServiceRequestSchema = z.object({
  approved: z.boolean(),
  comment: z.string().trim().max(1000).optional(),
});

export type ApproveServiceRequestInput = z.infer<typeof approveServiceRequestSchema>;

export const updateServiceRequestTaskSchema = z.object({
  status: z.enum(['รอดำเนินการ', 'กำลังดำเนินการ', 'เสร็จสิ้น', 'ข้าม']),
  assigneeId: z.string().guid().nullable().optional(),
  evidenceLink: z.string().trim().max(1000).optional(),
  notes: z.string().trim().max(1000).optional(),
});

export type UpdateServiceRequestTaskInput = z.infer<typeof updateServiceRequestTaskSchema>;
