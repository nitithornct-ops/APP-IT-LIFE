import { listQuerySchema, normalizeBangkokDateTime, ticketRatingDetailsSchema } from '@itlife/shared';
import { z } from 'zod';

const ticketPriorityEnum = z.enum(['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต']);

export const createTicketSchema = z.object({
  intake: z.object({
    id: z.string().guid(),
    version: z.number().int().positive(),
    values: z.record(z.string().regex(/^request_[a-zA-Z0-9_]{1,73}$/), z.union([z.string().max(3000), z.boolean()]))
      .refine(values => new TextEncoder().encode(JSON.stringify(values)).length <= 90000),
  }).optional(),
  title: z.string().trim().min(1, 'กรุณากรอกหัวข้อปัญหา').max(200),
  categoryId: z.string().guid('กรุณาเลือกหมวดหมู่ Ticket'),
  priority: ticketPriorityEnum.optional(),
  description: z.string().trim().min(1, 'กรุณากรอกรายละเอียด').max(3000),
  location: z.string().trim().max(160).optional(),
  requesterPhone: z.string().trim().max(40).optional(),
  incidentAt: z.string().trim().refine((value) => !Number.isNaN(new Date(value).getTime()), 'วันที่และเวลาที่พบปัญหาไม่ถูกต้อง').optional(),
  erpModule: z.string().trim().max(120).optional(),
  assetId: z.string().guid().optional(),
  isSecurity: z.boolean().optional(),
});

export const ticketFormCheckmarksSchema = z.object({
  templateId: z.string().guid(),
  templateVersion: z.number().int().positive(),
  indices: z.array(z.number().int().min(0).max(199)).max(200)
    .transform((indices) => [...new Set(indices)].sort((left, right) => left - right)),
  textValues: z.record(z.string(), z.string().trim().max(1000)).refine(
    (values) => Object.keys(values).length <= 200 && Object.keys(values).every((key) => /^(?:0|[1-9]\d{0,2})$/.test(key) && Number(key) < 200),
    'ข้อมูลช่องกรอกในแบบฟอร์มไม่ถูกต้อง',
  ),
});

/**
 * เอกสารแบบฟอร์มที่ผู้ใช้จัดรูปเองแล้วบันทึกทับเฉพาะ Ticket ใบนั้น
 * เพดาน 300k ตรงกับ contentHtml ของ Form Studio และตรงกับ check constraint ในฐานข้อมูล
 */
export const ticketFormContentSchema = z.object({
  contentHtml: z.string().trim().min(1, 'แบบฟอร์มต้องมีเนื้อหา').max(300_000, 'เนื้อหาแบบฟอร์มมีขนาดใหญ่เกินไป'),
});

export type CreateTicketInput = z.infer<typeof createTicketSchema>;

export const listTicketsQuerySchema = listQuerySchema.extend({
  status: z.string().trim().max(80).optional(),
  categoryId: z.string().guid().optional(),
  priority: ticketPriorityEnum.optional(),
  search: z.string().trim().max(120).optional(),
  assigneeId: z.string().guid().optional(),
  mine: z.enum(['true', 'false']).optional(),
  queue: z.enum(['unassigned', 'near_sla', 'overdue', 'waiting_follow_up', 'awaiting_acceptance', 'paused']).optional(),
});

export type ListTicketsQuery = z.infer<typeof listTicketsQuerySchema>;

/**
 * สถานะที่เปลี่ยนแบบทีละหลายใบได้ — จงใจไม่รวมปิดงาน/ยกเลิก/ส่งต่อ Outsource/ยกระดับ
 * เพราะแต่ละอย่างต้องการข้อมูลเฉพาะใบ (ผลการแก้ไข เหตุผลยกเลิก ชื่อผู้ให้บริการ)
 * ถ้าให้กรอกครั้งเดียวแล้วใช้กับทุกใบ จะได้ข้อมูลที่ดูเหมือนครบแต่ไม่ตรงกับงานจริง
 */
export const BULK_TICKET_STATUSES = ['รับเรื่องแล้ว', 'กำลังดำเนินการ'] as const;

export const bulkUpdateTicketsSchema = z
  .object({
    ids: z.array(z.string().guid()).min(1, 'กรุณาเลือกอย่างน้อย 1 รายการ').max(50, 'ทำได้ครั้งละไม่เกิน 50 รายการ'),
    status: z.enum(BULK_TICKET_STATUSES).optional(),
    assigneeId: z.string().guid().nullable().optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .refine((body) => body.status !== undefined || body.assigneeId !== undefined, {
    message: 'กรุณาระบุสถานะหรือผู้รับผิดชอบที่ต้องการเปลี่ยน',
  });

export type BulkUpdateTicketsInput = z.infer<typeof bulkUpdateTicketsSchema>;


/**
 * Endpoint เดียวรองรับทั้ง triage/รับเรื่อง/บันทึกการดำเนินงาน/ส่งต่อ Outsource/ปิดงาน/ยกเลิก/
 * เปิดงานซ้ำ — เพราะทุก action ของระบบเดิม (acknowledgeTicket/triageTicket/updateTicketWork/
 * forwardTicketToOutsource/closeTicket/cancelTicket/reopenTicket) ที่จริงคือ "เปลี่ยนสถานะ + patch
 * บาง field + บันทึก worklog" แบบเดียวกัน ต่างกันแค่ status ปลายทางและ field ที่บังคับ ดู
 * routes/tickets.ts สำหรับ validation ตาม state machine และสิทธิ์ต่อประเภทการเปลี่ยนแปลง
 */
export const updateTicketSchema = z.object({
  status: z.string().trim().max(80).optional(),
  categoryId: z.string().guid().optional(),
  priority: ticketPriorityEnum.optional(),
  assigneeId: z.string().guid().nullable().optional(),
  isSecurity: z.boolean().optional(),
  location: z.string().trim().max(160).optional(),
  note: z.string().trim().max(2000).optional(),
  minutesSpent: z.coerce.number().nonnegative().optional(),
  resolution: z.string().trim().max(2000).optional(),
  /** สาเหตุที่แท้จริงของปัญหา — คนละอย่างกับ resolution ซึ่งเป็นสิ่งที่ทำไปเพื่อแก้ */
  rootCause: z.string().trim().max(500).optional(),
  /** รหัสสาเหตุจากทะเบียนกลาง ใช้จัดกลุ่มสถิติ ส่วนรายละเอียดยังอยู่ใน rootCause เหมือนเดิม */
  causeCodeId: z.string().guid().nullable().optional(),
  outsourceName: z.string().trim().max(200).optional(),
  outsourceVendorId: z.union([z.string().guid(), z.literal('')]).optional(),
  outsourceIssueNo: z.string().trim().max(120).optional(),
  waitingReason: z.string().trim().max(1000).optional(),
  waitingOwnerId: z.string().guid().optional(),
  waitingFollowUpAt: z.string().trim().transform((value, context) => {
    const normalized = normalizeBangkokDateTime(value);
    if (normalized) return normalized;
    context.addIssue({ code: 'custom', message: 'วันติดตามไม่ถูกต้อง' });
    return z.NEVER;
  }).optional(),
});

export const requesterReopenTicketSchema = z.object({
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผลที่ยังใช้งานไม่ได้').max(2000),
});

export const linkTicketMaintenancePlanSchema = z.object({
  maintenancePlanId: z.string().guid(),
  relationship: z.enum(['root_cause', 'related', 'follow_up']).default('root_cause'),
  notes: z.string().trim().max(1000).optional(),
});

export type UpdateTicketInput = z.infer<typeof updateTicketSchema>;

export const addTicketConversationSchema = z.object({
  message: z.string().trim().min(1, 'กรุณากรอกข้อความ').max(2000),
  visibility: z.enum(['public', 'internal']).default('public'),
});

export type AddTicketConversationInput = z.infer<typeof addTicketConversationSchema>;

export const submitTicketFeedbackSchema = z.object({
  ratings: ticketRatingDetailsSchema,
  feedback: z.string().trim().max(2000).optional(),
});

export type SubmitTicketFeedbackInput = z.infer<typeof submitTicketFeedbackSchema>;
