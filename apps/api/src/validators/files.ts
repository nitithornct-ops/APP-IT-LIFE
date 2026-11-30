import { z } from 'zod';

/** เท่าที่ต้องใช้จริงตอนนี้ (เอกสาร/รูปภาพประกอบงานทั่วไป) — เพิ่มชนิดไฟล์ได้ภายหลังตามความจำเป็นของแต่ละโมดูล */
export const ALLOWED_FILE_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'text/plain',
] as const;

export const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB — ตรงกับ file_size_limit ของ bucket

/** คู่ module/table ที่ API รู้วิธีตรวจ ownership/permission เท่านั้น */
export const uploadFileMetaSchema = z.discriminatedUnion('module', [
  z.object({ module: z.literal('ticket'), targetTable: z.literal('tickets'), targetId: z.string().guid() }),
  z.object({ module: z.literal('service_request'), targetTable: z.literal('service_requests'), targetId: z.string().guid() }),
  z.object({ module: z.literal('asset'), targetTable: z.literal('assets'), targetId: z.string().guid() }),
  z.object({ module: z.literal('asset_verification'), targetTable: z.literal('asset_verifications'), targetId: z.string().guid() }),
  z.object({ module: z.literal('contract'), targetTable: z.literal('contracts'), targetId: z.string().guid() }),
  z.object({ module: z.literal('employee_assignment'), targetTable: z.literal('employee_assignments'), targetId: z.string().guid() }),
  z.object({
    module: z.literal('asset_loan'),
    targetTable: z.literal('asset_loans'),
    targetId: z.string().guid(),
    stage: z.enum(['before', 'after']),
  }),
]);

export const signedUrlQuerySchema = z.object({
  expiresIn: z.coerce.number().int().min(60).max(3600).default(300),
  download: z.enum(['true', 'false']).optional(),
});
