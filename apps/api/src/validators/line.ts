import { createTicketSchema } from './tickets';
import { ticketRatingDetailsSchema } from '@itlife/shared';
import { z } from 'zod';
import { LINE_NOTIFICATION_TYPES } from '../services/lineNotificationPreferences';
import { passwordSchema } from './users';

export const lineLoginRequestSchema = z.object({
  returnMode: z.enum(['report', 'status', 'kb', 'link', 'link_login']).optional(),
  turnstileToken: z.string().trim().min(1).max(2048),
  browserProofHash: z.string().regex(/^[a-f0-9]{64}$/),
});

export const lineLoginStartQuerySchema = z.object({
  returnMode: z.enum(['report', 'status', 'kb', 'link', 'link_login']).optional(),
  challenge: z.string().regex(/^[a-f0-9]{64}$/i),
  browser: z.string().regex(/^[a-f0-9]{64}$/),
});

export const lineProfileSchema = z.object({
  fullName: z.string().trim().min(2, 'กรุณากรอกชื่อ–นามสกุล').max(160)
    .refine((value) => value.split(/\s+/).length >= 2, 'กรุณากรอกทั้งชื่อและนามสกุล'),
});

const englishName = z.string().trim().min(1).max(80)
  .regex(/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/, 'กรุณากรอกชื่อภาษาอังกฤษ');

export const lineRegistrationSchema = z.object({
  fullName: z.string().trim().min(2).max(160)
    .refine((value) => value.split(/\s+/).length >= 2, 'กรุณากรอกทั้งชื่อและนามสกุล'),
  firstNameEn: englishName,
  lastNameEn: englishName,
  department: z.string().trim().max(160).optional().default(''),
  employeeCode: z.string().trim().max(50).optional().default(''),
  phone: z.string().trim().max(30).regex(/^[0-9+\-() ]*$/, 'รูปแบบเบอร์โทรศัพท์ไม่ถูกต้อง').optional().default(''),
  password: passwordSchema,
  consent: z.literal(true, { error: 'กรุณายืนยันการใช้ LINE เข้าสู่ระบบ' }),
});

const ticketPriorityEnum = z.enum(['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต']);

const optionalRequesterPhoneSchema = z.preprocess(
  (value) => typeof value === 'string' && value.trim() === '' ? undefined : value,
  z.string().trim().max(40).optional(),
);

export const lineSubmitTicketSchema = z.object({
  intake: createTicketSchema.shape.intake,
  title: z.string().trim().min(1, 'กรุณากรอกหัวข้อปัญหา').max(200),
  categoryId: z.string().guid('กรุณาเลือกหมวดหมู่ Ticket'),
  priority: ticketPriorityEnum.optional(),
  description: z.string().trim().min(1, 'กรุณากรอกรายละเอียด').max(3000),
  requesterPhone: optionalRequesterPhoneSchema,
  requesterPosition: z.string().trim().max(160).optional(),
  department: z.string().trim().max(160).optional(),
  incidentAt: z.string().trim().refine((value) => !Number.isNaN(new Date(value).getTime()), 'วันที่และเวลาที่พบปัญหาไม่ถูกต้อง').optional(),
  erpModule: z.string().trim().max(120).optional(),
  location: z.string().trim().max(160).optional(),
  assetCode: z.string().trim().max(80).optional(),
  privacyConsent: z.literal(true, { error: 'กรุณายอมรับประกาศการใช้ข้อมูลส่วนบุคคลก่อนส่ง Ticket' }),
  isSecurity: z.boolean().optional(),
});

/** ข้อความที่ผู้แจ้งส่งถึงทีม IT จากหน้า Ticket — เก็บเป็น worklog สาธารณะของใบนั้น */
export const lineTicketMessageSchema = z.object({
  message: z.string().trim().min(1, 'กรุณาพิมพ์ข้อความก่อนส่ง').max(1000, 'ข้อความยาวได้ไม่เกิน 1000 ตัวอักษร'),
});

export const lineTicketReopenSchema = z.object({
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผลที่ยังใช้งานไม่ได้').max(1000),
});

export const lineLinkConsentSchema = z.object({
  acknowledged: z.literal(true, { error: 'กรุณายืนยันการยอมรับการเชื่อมบัญชี LINE ก่อนดำเนินการ' }),
});

export const lineNotificationPreferencesSchema = z.object({
  disabledTypes: z.array(z.enum(LINE_NOTIFICATION_TYPES)).max(50),
});

export const lineTicketFeedbackSchema = z.object({
  ratings: ticketRatingDetailsSchema,
  comment: z.string().trim().max(1000).optional(),
});

export const lineAdminListQuerySchema = z.object({
  status: z.enum(['Pending', 'Active', 'Suspended', 'Unlinked']).optional(),
  linkState: z.enum(['Linked', 'Unlinked']).optional(),
});

export const lineAdminUpdateStatusSchema = z.object({
  status: z.enum(['Active', 'Suspended']),
});

export const lineAdminUpdateLinkSchema = z.object({
  userId: z.string().guid('ผู้ใช้ที่เลือกไม่ถูกต้อง').nullable(),
  consentAcknowledged: z.literal(true, { error: 'กรุณายืนยันการรับทราบการเชื่อมบัญชี LINE ก่อนบันทึก' }),
});
