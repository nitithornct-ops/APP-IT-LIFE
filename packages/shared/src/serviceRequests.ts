import { z } from 'zod';

export const SERVICE_REQUEST_PRIORITIES = ['ต่ำ', 'ปานกลาง', 'สูง', 'วิกฤต'] as const;
export const SERVICE_REQUEST_STATUSES = [
  'รออนุมัติ', 'รอมอบหมาย', 'กำลังดำเนินการ', 'รอผู้ใช้งาน', 'รอผู้ให้บริการ',
  'รอยืนยันผล', 'ปิดงาน', 'ปฏิเสธ', 'ยกเลิก',
] as const;
export const SERVICE_REQUEST_OPEN_STATUSES = SERVICE_REQUEST_STATUSES.slice(0, 6);
export const SERVICE_REQUEST_WORK_STATUSES = ['รอมอบหมาย', 'กำลังดำเนินการ', 'รอผู้ใช้งาน', 'รอผู้ให้บริการ'] as const;
export const SERVICE_REQUEST_SLA_STATUSES = ['รออนุมัติ', ...SERVICE_REQUEST_WORK_STATUSES] as const;

export const serviceRequestFormFieldSchema = z.object({
  key: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200),
  type: z.enum(['text', 'textarea', 'number', 'date', 'select', 'checkbox']),
  required: z.boolean().optional(),
  options: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
});

export const serviceRequestFormSchema = z.array(serviceRequestFormFieldSchema).max(50).superRefine((fields, ctx) => {
  const keys = new Set<string>();
  fields.forEach((field, index) => {
    if (keys.has(field.key)) ctx.addIssue({ code: 'custom', path: [index, 'key'], message: 'รหัสช่องกรอกต้องไม่ซ้ำกัน' });
    keys.add(field.key);
    if (field.type === 'select' && !field.options?.length) {
      ctx.addIssue({ code: 'custom', path: [index, 'options'], message: 'ช่องเลือกต้องมีตัวเลือกอย่างน้อย 1 รายการ' });
    }
  });
});

export type ServiceRequestFormField = z.infer<typeof serviceRequestFormFieldSchema>;
export type ServiceRequestAnswer = string | number | boolean;

/** The browser and API validate against the same catalog definition. Zero is a valid required number. */
export function validateServiceRequestAnswers(fields: ServiceRequestFormField[], input: Record<string, unknown> = {}) {
  const errors: Array<{ field: string; message: string }> = [];
  const entries: Array<[string, ServiceRequestAnswer]> = [];
  const knownKeys = new Set(fields.map((field) => field.key));
  for (const key of Object.keys(input)) {
    if (!knownKeys.has(key)) errors.push({ field: key, message: 'ไม่พบช่องนี้ในแบบฟอร์มบริการ' });
  }
  for (const field of fields) {
    const value = Object.hasOwn(input, field.key) ? input[field.key] : undefined;
    const missing = value == null || (typeof value === 'string' && !value.trim());
    const invalid = (message: string) => errors.push({ field: field.key, message: `${field.label}: ${message}` });
    if (missing) {
      if (field.required) invalid('กรุณากรอกข้อมูล');
      continue;
    }
    if (field.type === 'checkbox') {
      if (typeof value !== 'boolean') invalid('กรุณาระบุค่าการเลือกให้ถูกต้อง');
      else if (field.required && !value) invalid('กรุณายืนยันช่องนี้');
      else entries.push([field.key, value]);
    } else if (field.type === 'number') {
      const numeric = typeof value === 'number' ? value
        : typeof value === 'string' && /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) ? Number(value) : NaN;
      if (!Number.isFinite(numeric)) invalid('กรุณากรอกตัวเลขที่ถูกต้อง');
      else entries.push([field.key, numeric]);
    } else if (typeof value !== 'string') {
      invalid('กรุณากรอกข้อความ');
    } else {
      const text = value.trim();
      if (text.length > 10000) invalid('ข้อมูลต้องไม่เกิน 10,000 ตัวอักษร');
      else if (field.type === 'select' && !field.options?.includes(text)) invalid('กรุณาเลือกจากตัวเลือกที่กำหนด');
      else if (field.type === 'date') {
        const date = new Date(`${text}T00:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== text) {
          invalid('กรุณากรอกวันที่ที่ถูกต้อง');
        } else entries.push([field.key, text]);
      } else entries.push([field.key, text]);
    }
  }
  return { answers: Object.fromEntries(entries), errors };
}
