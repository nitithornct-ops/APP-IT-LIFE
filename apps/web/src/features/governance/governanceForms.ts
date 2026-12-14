import type { GovernanceForm } from './governanceConfig';

export function governanceFormBody(form: GovernanceForm, values: Record<string, string | boolean>) {
  const body: Record<string, string | boolean | number> = {};
  for (const [key, value] of Object.entries(values)) {
    const field = form.fields.find((item) => item.key === key);
    if (field?.type === 'number' && value === '') continue;
    body[key] = field?.type === 'number' ? Number(value) : value;
  }
  return body;
}

export function governanceStatusTone(status: string): 'secondary' | 'success' | 'danger' | 'warning' {
  const normalized = status.trim().toLocaleLowerCase('th');
  if (/ไม่สอดคล้อง|ไม่ผ่าน|ไม่พร้อม|ปฏิเสธ|ล้มเหลว|หมดอายุ|error|dead|^fail(ed)?$/.test(normalized)) return 'danger';
  if (/รอ|กำลัง|บางส่วน|ทบทวน|ต้องแก้ไข|pending|processing|^เปิด$|^วางแผน$|^ร่าง$/.test(normalized)) return 'warning';
  return new Set(['ปิด', 'เสร็จสิ้น', 'สอดคล้อง', 'ผ่าน', 'อนุมัติ', 'ใช้งาน', 'ยืนยันแล้ว', 'พร้อมตรวจ', 'รับทราบแล้ว', 'ทำลายแล้ว', 'completed', 'pass']).has(normalized) ? 'success' : 'secondary';
}
