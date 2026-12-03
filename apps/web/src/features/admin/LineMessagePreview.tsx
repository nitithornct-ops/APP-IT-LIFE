import { buildTicketFlexMessage, buildUserNotificationFlexMessage } from '@itlife/shared';
import { Send } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';

interface PreviewNode {
  type: string;
  contents?: PreviewNode[];
  text?: string;
  layout?: string;
  flex?: number;
  spacing?: string;
  margin?: string;
  size?: string;
  color?: string;
  weight?: string;
  align?: CSSProperties['textAlign'];
  alignItems?: CSSProperties['alignItems'];
  wrap?: boolean;
  maxLines?: number;
  paddingAll?: string;
  paddingTop?: string;
  paddingStart?: string;
  paddingEnd?: string;
  backgroundColor?: string;
  background?: { angle: string; startColor: string; endColor: string };
  cornerRadius?: string;
  borderWidth?: string;
  borderColor?: string;
  action?: { label: string };
}

const SPACING: Record<string, number> = { none: 0, xs: 4, sm: 8, md: 12, lg: 16 };
const FONT_SIZE: Record<string, number> = { xxs: 10, xs: 12, sm: 14, md: 16, lg: 20 };

/* Render the shared outgoing payload so the example keeps its actual content,
   colours and hierarchy when the LINE templates change. */
function FlexNode({ node }: { node: PreviewNode }) {
  const common: CSSProperties = {
    minWidth: 0,
    flex: node.flex === undefined ? undefined : node.flex === 0 ? '0 0 auto' : `${node.flex} 1 0%`,
    marginTop: node.margin ? SPACING[node.margin] ?? node.margin : undefined,
  };
  if (node.type === 'text') return <span style={{
    ...common, display: node.maxLines ? '-webkit-box' : 'block', fontSize: FONT_SIZE[node.size ?? 'md'] ?? node.size,
    color: node.color, fontWeight: node.weight === 'bold' ? 700 : 400, lineHeight: 1.55, textAlign: node.align,
    whiteSpace: node.wrap ? 'pre-wrap' : 'nowrap', overflowWrap: 'anywhere',
    ...(node.maxLines ? { WebkitLineClamp: node.maxLines, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : {}),
  }}>{node.text}</span>;
  if (node.type === 'separator') return <div style={{ ...common, borderTop: `1px solid ${node.color ?? '#E8EEF5'}` }} />;
  if (node.type === 'button') return <div style={{ ...common, borderRadius: 10, background: node.color, padding: '10px 12px', color: '#FFFFFF', textAlign: 'center', fontSize: 14, fontWeight: 600 }}>{node.action?.label}</div>;
  return <div style={{
    ...common, display: 'flex', flexDirection: node.layout === 'vertical' ? 'column' : 'row',
    alignItems: node.layout === 'baseline' ? 'baseline' : node.alignItems,
    gap: SPACING[node.spacing ?? 'none'] ?? node.spacing,
    paddingTop: node.paddingTop ?? node.paddingAll, paddingBottom: node.paddingAll,
    paddingLeft: node.paddingStart ?? node.paddingAll, paddingRight: node.paddingEnd ?? node.paddingAll,
    borderRadius: node.cornerRadius,
    backgroundColor: node.backgroundColor,
    backgroundImage: node.background ? `linear-gradient(${node.background.angle}, ${node.background.startColor}, ${node.background.endColor})` : undefined,
    border: node.borderWidth ? `${node.borderWidth} solid ${node.borderColor}` : undefined,
  }}>{node.contents?.map((child, index) => <FlexNode key={index} node={child} />)}</div>;
}

const EXAMPLES = [
  { key: 'assigned', label: 'มอบหมายงาน', status: 'รับเรื่องแล้ว', eyebrow: 'ทีม IT รับเรื่องแล้ว' },
  { key: 'working', label: 'กำลังดำเนินการ', status: 'กำลังดำเนินการ', eyebrow: 'อัปเดตงานแจ้งซ่อม' },
  { key: 'closed', label: 'เสร็จสิ้น', status: 'เสร็จสิ้น', eyebrow: 'ดำเนินการเรียบร้อยแล้ว' },
  { key: 'approval', label: 'รออนุมัติ', status: '', eyebrow: '' },
];

export function LineMessagePreview() {
  const [selected, setSelected] = useState('working');
  const example = EXAMPLES.find(item => item.key === selected) ?? EXAMPLES[1];
  const message = selected === 'approval' ? buildUserNotificationFlexMessage({
    type: 'workflow_approval', title: 'มีคำขอสิทธิ์รออนุมัติ', body: 'กรุณาตรวจสอบขอบเขตสิทธิ์และเหตุผลประกอบก่อนอนุมัติ',
    fields: [{ label: 'เลขที่เอกสาร', value: 'AR-2569-014' }, { label: 'ผู้ขอ', value: 'สมชาย ใจดี' }],
    url: 'https://example.com/access-requests/example', buttonLabel: 'ตรวจสอบคำขอ',
  }) : buildTicketFlexMessage({
    eyebrow: example.eyebrow, title: 'เครื่องพิมพ์ชั้น 3 ไม่ทำงาน', ticketNo: 'TCK-2569-001', status: example.status,
    previousStatus: selected === 'closed' ? 'กำลังดำเนินการ' : undefined,
    priority: 'สูง', requesterName: 'สมชาย ใจดี', fields: [{ label: 'ผู้รับผิดชอบ', value: 'ทีม IT Support' }, { label: 'สถานที่', value: 'ชั้น 3 · ฝ่ายบัญชี' }],
    detailLabel: selected === 'closed' ? 'สรุปการแก้ไข' : 'อัปเดตล่าสุด',
    detail: selected === 'closed' ? 'เปลี่ยนชุดดรัมและทดสอบพิมพ์เรียบร้อยแล้ว กรุณาตรวจรับงานและประเมินความพึงพอใจ' : 'เจ้าหน้าที่กำลังตรวจสอบการเชื่อมต่อและชุดพิมพ์ จะแจ้งความคืบหน้าให้ทราบอีกครั้ง',
    url: 'https://example.com/line?ticket=example', buttonLabel: selected === 'closed' ? 'ประเมินและตรวจรับงาน' : 'เปิดดูใบงาน', footnote: 'LIFE IT · แจ้งเตือนความคืบหน้าของงาน',
  });
  const bubble = message.contents as { header: PreviewNode; body: PreviewNode; footer?: PreviewNode };

  return <Card className="mx-auto w-full max-w-xl overflow-hidden" data-testid="line-message-preview">
    <CardHeader className="flex items-center gap-2"><Send className="h-4 w-4 text-primary-600" aria-hidden="true" />ตัวอย่างข้อความ LINE</CardHeader>
    <CardBody className="space-y-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="รูปแบบตัวอย่างแจ้งเตือน LINE">
        {EXAMPLES.map(item => <Button key={item.key} size="sm" variant={item.key === selected ? 'primary' : 'outline'} aria-pressed={item.key === selected} onClick={() => setSelected(item.key)}>{item.label}</Button>)}
      </div>
      <div className="flex justify-center rounded-2xl bg-[#DFEAF4] p-4 sm:p-6">
        <div className="w-full max-w-[320px] overflow-hidden rounded-[20px] bg-white shadow-lg" aria-label={`ตัวอย่างการ์ด LINE ${example.label}`}>
          <FlexNode node={bubble.header} />
          <FlexNode node={bubble.body} />
          {bubble.footer && <div style={{ borderTop: '1px solid #E8EEF5' }}><FlexNode node={bubble.footer} /></div>}
        </div>
      </div>
      <p className="text-xs text-ink-secondary">ข้อมูลตัวอย่าง · เลือกสถานะเพื่อดูรูปแบบการ์ดแจ้งเตือน</p>
    </CardBody>
  </Card>;
}
