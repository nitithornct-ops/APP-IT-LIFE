const BRAND_LABEL = 'LIFE IT SERVICE';
const DEFAULT_ACCENT = '#0F766E';
const NOTIFICATION_ACCENT = '#087F5B';
const MUTED_COLOR = '#64748B';
const VALUE_COLOR = '#1E293B';


export interface LineMessagePayload {
  type: string;
  [key: string]: unknown;
}

/** แถว "หัวข้อ — ค่า" ในการ์ด ผู้เรียกส่ง null ได้เลยเมื่อใบงานไม่มีค่านั้น แถวจะถูกตัดทิ้งให้เอง */
export interface LineFlexField {
  label: string;
  value?: string | number | null;
}

export interface TicketFlexMessageInput {
  eyebrow: string;
  title: string;
  ticketNo?: string | null;
  status?: string | null;
  /** สถานะก่อนหน้า — แสดงเป็น "เดิม → ใหม่" ให้ผู้อ่านเห็นทิศทางของงานโดยไม่ต้องเปิดใบ */
  previousStatus?: string | null;
  priority?: string | null;
  requesterName?: string | null;
  fields?: readonly (LineFlexField | null | undefined)[];
  detail?: string | null;
  detailLabel?: string;
  rating?: number | null;
  footnote?: string | null;
  url?: string | null;
  accentColor?: string;
  buttonLabel?: string;
}

export interface UserNotificationFlexMessageInput {
  title: string;
  body?: string | null;
  url?: string | null;
  /** ชนิดการแจ้งเตือนจากตาราง notifications — กำหนดป้ายหมวดหมู่และสีประจำการ์ด */
  type?: string | null;
  fields?: readonly (LineFlexField | null | undefined)[];
  footnote?: string | null;
  buttonLabel?: string;
}

const TICKET_STATUS_COLORS: Record<string, string> = {
  'ใหม่': '#0F766E',
  'รับเรื่องแล้ว': '#0E7490',
  'กำลังดำเนินการ': '#2563EB',
  'รออะไหล่': '#B45309',
  'รอผู้ใช้งาน': '#B45309',
  'ส่งต่อ Outsource': '#7C3AED',
  'เสร็จสิ้น': '#138A5B',
  'ปิดงาน': '#138A5B',
  'ยกเลิก': '#64748B',
  'ยกระดับเป็น Incident': '#B91C1C',
};

const TICKET_PRIORITY_COLORS: Record<string, string> = {
  'ต่ำ': '#64748B',
  'ปานกลาง': '#2563EB',
  'สูง': '#B45309',
  'วิกฤต': '#DC2626',
};

/**
 * ป้ายหมวดหมู่และสีของการ์ดแจ้งเตือนทั่วไป อิงคอลัมน์ notifications.type ที่มีอยู่แล้ว
 * ผู้รับจึงรู้ตั้งแต่บรรทัดแรกว่าเป็นเรื่องอะไร แทนที่จะเห็นคำว่า "การแจ้งเตือน" เหมือนกันทุกใบ
 */
const NOTIFICATION_PRESETS: Record<string, { label: string; color: string }> = {
  ticket_assigned: { label: 'ได้รับมอบหมายงานแจ้งซ่อม', color: '#2563EB' },
  ticket_status_changed: { label: 'อัปเดตสถานะแจ้งซ่อม', color: '#2563EB' },
  ticket_comment: { label: 'ข้อความใหม่ในใบงาน', color: '#0E7490' },
  ticket_closed: { label: 'ปิดงานเรียบร้อย', color: '#138A5B' },
  ticket_escalated: { label: 'ยกระดับเป็น Incident', color: '#B91C1C' },
  ticket_outsource_response: { label: 'Outsource ตอบกลับ', color: '#7C3AED' },
  response_warning: { label: 'ใกล้ผิด Response SLA', color: '#D97706' },
  response_breached: { label: 'ผิด Response SLA แล้ว', color: '#DC2626' },
  resolution_warning: { label: 'ใกล้ผิด Resolution SLA', color: '#D97706' },
  resolution_breached: { label: 'ผิด Resolution SLA แล้ว', color: '#DC2626' },
  task_reminder: { label: 'เตือนงานของฉัน', color: '#0891B2' },
  workflow_approval: { label: 'มีเอกสารรออนุมัติ', color: '#7C3AED' },
  workflow_result: { label: 'ผลการอนุมัติเอกสาร', color: '#7C3AED' },
  access_request_approval_needed: { label: 'คำขอสิทธิ์รออนุมัติ', color: '#7C3AED' },
  access_request_pending_it: { label: 'คำขอสิทธิ์รอ IT ดำเนินการ', color: '#0E7490' },
  change_requested: { label: 'คำขอเปลี่ยนแปลงระบบ', color: '#7C3AED' },
  change_approval_result: { label: 'ผลอนุมัติการเปลี่ยนแปลง', color: '#7C3AED' },
  change_deployed: { label: 'ติดตั้งการเปลี่ยนแปลงแล้ว', color: '#138A5B' },
  incident_assigned: { label: 'ได้รับมอบหมาย Incident', color: '#DC2626' },
  incident_closed: { label: 'ปิด Incident แล้ว', color: '#138A5B' },
  incident_dpo_screening: { label: 'คัดกรองข้อมูลส่วนบุคคล', color: '#B91C1C' },
  vulnerability_assigned: { label: 'ได้รับมอบหมายช่องโหว่', color: '#DC2626' },
  vulnerability_status: { label: 'อัปเดตสถานะช่องโหว่', color: '#D97706' },
  license_expiry: { label: 'ลิขสิทธิ์ใกล้หมดอายุ', color: '#D97706' },
  contract_expiry: { label: 'สัญญาใกล้หมดอายุ', color: '#D97706' },
  backup_problem: { label: 'ปัญหาการสำรองข้อมูล', color: '#DC2626' },
};


function ticketStatusColor(status?: string | null): string {
  return (status ? TICKET_STATUS_COLORS[status] : null) ?? DEFAULT_ACCENT;
}

function trimmed(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

/** LINE รับสีเฉพาะรูปแบบ #RRGGBB / #RRGGBBAA — สีผิดรูปทำให้ทั้งการ์ดไม่ render จึงต้อง normalize ก่อน */
function normalizeAccent(color: string | undefined, fallback: string): string {
  const value = (color ?? '').trim().toUpperCase();
  return /^#[0-9A-F]{6}$/.test(value) ? value : fallback;
}

/** ปลายไล่เฉดของแถบหัวการ์ด ทำให้หัวการ์ดมีมิติแทนที่จะเป็นสีแบนสีเดียว */
function darkenAccent(hex: string, ratio = 0.68): string {
  const channels = [1, 3, 5]
    .map((index) => Math.round(parseInt(hex.slice(index, index + 2), 16) * ratio))
    .map((channel) => channel.toString(16).padStart(2, '0').toUpperCase());
  return `#${channels.join('')}`;
}

function ratingStars(rating?: number | null): string | null {
  if (typeof rating !== 'number' || !Number.isFinite(rating) || rating <= 0) return null;
  const filled = Math.max(1, Math.min(5, Math.round(rating)));
  return `${'★'.repeat(filled)}${'☆'.repeat(5 - filled)}  ${rating.toFixed(1)}/5`;
}

function flexInfoRow(label: string, value: string, valueColor = VALUE_COLOR): Record<string, unknown> {
  return {
    type: 'box', layout: 'baseline', spacing: 'sm',
    contents: [
      { type: 'text', text: label, color: MUTED_COLOR, size: 'xs', flex: 4, wrap: true },
      { type: 'text', text: value, color: valueColor, size: 'sm', flex: 8, wrap: true, weight: 'bold' },
    ],
  };
}

/** จำกัด 10 แถวเพื่อให้ข้อมูลสรุปบนมือถือกระชับและอยู่ในงบ 30KB ต่อ bubble ของ LINE */
function toInfoRows(fields?: readonly (LineFlexField | null | undefined)[]): Record<string, unknown>[] {
  return (fields ?? [])
    .map((field) => {
      const value = field ? trimmed(field.value, 160) : null;
      return field && value ? flexInfoRow(field.label, value) : null;
    })
    .filter((row): row is Record<string, unknown> => Boolean(row))
    .slice(0, 10);
}

/**
 * แถบสถานะพื้นสีอ่อน อ่านออกตั้งแต่ยังไม่ทันอ่านตัวหนังสือ
 * ใช้แถบเต็มความกว้างแทนป้ายที่หดตามข้อความ เพราะสถานะที่เปลี่ยนแบบยาวสุด
 * ("กำลังดำเนินการ → ยกระดับเป็น Incident") จะถูกตัดหายไปถ้าปล่อยให้ป้ายกว้างเท่าเนื้อหา
 */
function flexStatusPill(text: string, color: string): Record<string, unknown> {
  return {
    type: 'box', layout: 'vertical', margin: 'lg', spacing: 'xs',
    backgroundColor: `${color}0D`, cornerRadius: '12px', borderWidth: '1px', borderColor: `${color}24`,
    paddingAll: '12px',
    contents: [
      { type: 'text', text: 'สถานะล่าสุด', size: 'xxs', color: MUTED_COLOR },
      { type: 'text', text, size: 'sm', color: darkenAccent(color, 0.8), weight: 'bold', wrap: true },
    ],
  };
}

/** ข้อความยาว (รายละเอียดปัญหา / ข้อความสนทนา) อยู่ในกล่องพื้นเทา แยกจากข้อมูลสรุปอย่างชัดเจน */
function flexDetailBlock(label: string, text: string): Record<string, unknown> {
  return {
    type: 'box', layout: 'vertical', spacing: 'sm', margin: 'lg',
    backgroundColor: '#F8FAFC', cornerRadius: '12px', paddingAll: '14px',
    contents: [
      { type: 'text', text: label, size: 'xs', color: MUTED_COLOR, weight: 'bold' },
      { type: 'text', text, size: 'sm', color: '#334155', wrap: true, maxLines: 8 },
    ],
  };
}

function flexHeader(accent: string, eyebrow: string, badge: string | null): Record<string, unknown> {
  return {
    type: 'box', layout: 'vertical', spacing: 'md', paddingAll: '20px',
    // backgroundColor เป็นค่าสำรองให้ LINE รุ่นเก่าที่ยังไม่รองรับ background แบบไล่เฉด
    backgroundColor: accent,
    background: { type: 'linearGradient', angle: '125deg', startColor: darkenAccent(accent, 0.56), endColor: accent },
    contents: [
      {
        type: 'box', layout: 'horizontal', spacing: 'md', alignItems: 'center',
        contents: [
          { type: 'text', text: BRAND_LABEL, color: '#FFFFFFCC', size: 'xxs', weight: 'bold', flex: 1, wrap: true },
          ...(badge ? [{ type: 'box', layout: 'vertical', backgroundColor: '#FFFFFF20', cornerRadius: '8px', paddingAll: '6px', flex: 1, contents: [{ type: 'text', text: badge, color: '#FFFFFF', size: 'xxs', weight: 'bold', align: 'center', wrap: true }] }] : []),
        ],
      },
      { type: 'text', text: eyebrow, color: '#FFFFFF', size: 'lg', weight: 'bold', wrap: true },
    ],
  };
}

function flexFooter(accent: string, url: string | null, buttonLabel: string, footnote: string | null): Record<string, unknown> | null {
  const contents: Record<string, unknown>[] = [];
  if (url) {
    contents.push({
      type: 'button', style: 'primary', height: 'sm', color: darkenAccent(accent, 0.85),
      action: { type: 'uri', label: buttonLabel.slice(0, 40), uri: url },
    });
  }
  if (footnote) {
    contents.push({
      type: 'text', text: footnote, size: 'xxs', color: MUTED_COLOR,
      align: 'center', wrap: true, margin: url ? 'md' : 'none',
    });
  }
  return contents.length
    ? { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '20px', paddingTop: '16px', contents }
    : null;
}

function flexBubble(
  altText: string,
  header: Record<string, unknown>,
  body: Record<string, unknown>[],
  footer: Record<string, unknown> | null,
): LineMessagePayload {
  return {
    type: 'flex',
    altText: altText.slice(0, 400),
    contents: {
      type: 'bubble', size: 'mega',
      header,
      body: { type: 'box', layout: 'vertical', paddingAll: '20px', contents: body },
      ...(footer ? { footer, styles: { footer: { separator: true, separatorColor: '#E8EEF5' } } } : {}),
    },
  };
}

/**
 * การ์ดมาตรฐานของงานแจ้งซ่อม ใช้ร่วมกันทั้งห้อง LINE ของทีม IT และแชทของผู้แจ้ง
 * ทุกช่องเป็น optional เพราะแต่ละเหตุการณ์รู้ข้อมูลไม่เท่ากัน — ช่องที่ไม่มีค่าจะหายไปทั้งแถว
 * ไม่ทิ้งหัวข้อว่างไว้ให้ผู้อ่านเดา
 */
export function buildTicketFlexMessage(input: TicketFlexMessageInput): LineMessagePayload {
  const status = trimmed(input.status, 60);
  const previousStatus = trimmed(input.previousStatus, 60);
  const priority = trimmed(input.priority, 40);
  const accent = normalizeAccent(input.accentColor, ticketStatusColor(status));
  const eyebrow = trimmed(input.eyebrow, 120) ?? 'แจ้งเตือนงานแจ้งซ่อม';
  const title = trimmed(input.title, 200) ?? 'ไม่ระบุหัวข้อ';
  const ticketNo = trimmed(input.ticketNo, 40);
  const detail = trimmed(input.detail, 900);
  const stars = ratingStars(input.rating);

  const rows = [
    ...(priority ? [flexInfoRow('ความเร่งด่วน', priority, normalizeAccent(TICKET_PRIORITY_COLORS[priority], MUTED_COLOR))] : []),
    ...toInfoRows([{ label: 'ผู้แจ้ง', value: input.requesterName }, ...(input.fields ?? [])]),
    ...(stars ? [flexInfoRow('ผลประเมิน', stars, '#D97706')] : []),
  ];

  return flexBubble(
    [eyebrow, ticketNo ? `[${ticketNo}]` : null, title, status ? `สถานะ: ${status}` : null]
      .filter((part): part is string => Boolean(part)).join(' · '),
    flexHeader(accent, eyebrow, ticketNo),
    [
      { type: 'text', text: title, color: '#111827', size: 'lg', weight: 'bold', wrap: true },
      ...(status ? [flexStatusPill(previousStatus && previousStatus !== status ? `${previousStatus} → ${status}` : status, accent)] : []),
      ...(rows.length ? [
        { type: 'separator', color: '#E5E9F0', margin: 'lg' },
        { type: 'box', layout: 'vertical', spacing: 'sm', margin: 'lg', contents: rows },
      ] : []),
      ...(detail ? [flexDetailBlock(input.detailLabel ?? 'รายละเอียด', detail)] : []),
    ],
    flexFooter(accent, input.url ?? null, input.buttonLabel ?? 'ดูรายละเอียด Ticket', trimmed(input.footnote, 160)),
  );
}

/** การ์ดแจ้งเตือนทั่วไปสำหรับผู้ใช้ในระบบที่ผูกบัญชี LINE สถานะ Active ไว้แล้ว */
export function buildUserNotificationFlexMessage(input: UserNotificationFlexMessageInput): LineMessagePayload {
  const preset = NOTIFICATION_PRESETS[trimmed(input.type, 80) ?? ''] ?? { label: 'การแจ้งเตือน', color: NOTIFICATION_ACCENT };
  const accent = normalizeAccent(preset.color, NOTIFICATION_ACCENT);
  const title = trimmed(input.title, 300) ?? 'มีการแจ้งเตือนใหม่';
  const body = trimmed(input.body, 900);
  const rows = toInfoRows(input.fields);

  return flexBubble(
    `LIFE IT · ${preset.label}: ${title}`,
    flexHeader(accent, preset.label, null),
    [
      { type: 'text', text: title, color: '#111827', size: 'md', weight: 'bold', wrap: true },
      ...(rows.length ? [
        { type: 'separator', color: '#E5E9F0', margin: 'lg' },
        { type: 'box', layout: 'vertical', spacing: 'sm', margin: 'lg', contents: rows },
      ] : []),
      ...(body ? [flexDetailBlock('รายละเอียด', body)] : []),
    ],
    flexFooter(accent, input.url ?? null, input.buttonLabel ?? 'เปิดดูในระบบ', trimmed(input.footnote, 160)),
  );
}

