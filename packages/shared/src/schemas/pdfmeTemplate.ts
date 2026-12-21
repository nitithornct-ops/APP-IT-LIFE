import { z } from 'zod';

// Match the designer/generator plugin registry; keep embedded assets portable and bounded.
const dimension = z.number().finite().min(0).max(2000);
const fontName = z.enum(['Sarabun', 'SarabunBold', 'SarabunItalic', 'SarabunBoldItalic']);
const base = z.object({
  name: z.string().trim().min(1).max(100),
  dataKey: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,100}$/).optional(),
  position: z.object({ x: dimension, y: dimension }),
  width: dimension.positive(), height: dimension.positive(),
  readOnly: z.boolean().optional(),
}).passthrough();
const text = base.extend({
  type: z.literal('text'),
  content: z.string().max(100_000).optional(),
  fontName: fontName.optional(),
  fontSize: z.number().finite().min(1).max(200).optional(),
  lineHeight: z.number().finite().min(0.1).max(10).optional(),
  overflow: z.enum(['expand', 'visible']).optional(),
  alignment: z.enum(['left', 'center', 'right', 'justify']).optional(),
  verticalAlignment: z.enum(['top', 'middle', 'bottom']).optional(),
  fontColor: z.string().regex(/^#?(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/).optional(),
  backgroundColor: z.string().max(20).optional(),
  rotation: z.number().finite().min(-360).max(360).optional(),
  opacity: z.number().min(0).max(1).optional(),
  characterSpacing: z.number().finite().min(-100).max(100).optional(),
  strikethrough: z.boolean().optional(), underline: z.boolean().optional(),
  textFormat: z.enum(['plain', 'inline-markdown']).optional(),
  fontVariants: z.object({ bold: fontName.optional(), italic: fontName.optional(), boldItalic: fontName.optional(), code: fontName.optional() }).optional(),
  fontVariantFallback: z.enum(['synthetic', 'plain', 'error']).optional(),
  // Older layouts saved null, which crashes pdfme when selecting an editable block.
  dynamicFontSize: z.object({ min: z.number().min(1).max(200), max: z.number().min(1).max(200), fit: z.enum(['horizontal', 'vertical']) })
    .nullable().transform(value => value ?? undefined).optional(),
}).passthrough();

const list = text.extend({
  type: z.literal('list'),
  content: z.string().max(1_000_000).refine((value) => {
    try { return z.array(z.string().max(100_000)).max(1000).safeParse(JSON.parse(value)).success; }
    catch { return false; }
  }, 'รายการต้องเป็นชุดข้อความ').optional(),
  listStyle: z.enum(['bullet', 'ordered']),
  markerWidth: dimension, markerGap: dimension,
  indentSize: dimension.optional(), itemSpacing: dimension,
});

const image = base.extend({
  type: z.literal('image'),
  content: z.string().max(2_000_000).refine((value) => value === '' || /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(value), 'รูปภาพต้องเป็น PNG หรือ JPEG ที่ฝังในแม่แบบ').optional(),
  objectFit: z.enum(['contain', 'cover']).optional(),
  objectPosition: z.enum(['left top', 'center top', 'right top', 'left center', 'center center', 'right center', 'left bottom', 'center bottom', 'right bottom']).optional(),
});
const tableBody = z.string().max(1_000_000).refine((value) => {
  try { return z.array(z.array(z.string().max(100_000)).max(50)).max(1000).safeParse(JSON.parse(value)).success; }
  catch { return false; }
}, 'ข้อมูลตารางต้องเป็นแถวและคอลัมน์ข้อความ');
const cellStyle = z.object({ fontName: fontName.optional() }).passthrough();
const table = base.extend({
  type: z.literal('table'), content: tableBody.optional(),
  showHead: z.boolean(), head: z.array(z.string().max(1000)).min(1).max(50),
  headWidthPercentages: z.array(z.number().finite().positive().max(100)).min(1).max(50),
  repeatHead: z.boolean().optional(),
  tableStyles: z.object({ borderColor: z.string().max(20), borderWidth: z.number().finite().min(0).max(100) }).passthrough(),
  headStyles: cellStyle, bodyStyles: cellStyle,
  columnStyles: z.record(z.string(), z.unknown()),
});
const signature = image.extend({ type: z.literal('signature') });
const checkbox = base.extend({ type: z.literal('checkbox'), content: z.enum(['true', 'false', '']).optional() });
const line = base.extend({ type: z.literal('line'), width: dimension, height: dimension, content: z.string().max(100).optional() });
const rectangle = base.extend({ type: z.literal('rectangle'), content: z.string().max(100).optional() });
const ellipse = base.extend({ type: z.literal('ellipse'), content: z.string().max(100).optional() });
const qrcode = base.extend({ type: z.literal('qrcode'), content: z.string().max(4096).optional() });

// pdfme treats bare Base64 as a URL in browsers. Normalize legacy backgrounds
// at the template boundary so the designer and both renderers use embedded data.
const embeddedPdf = z.string().max(6_000_000)
  .refine((value) => /^(?:data:application\/pdf;base64,)?JVBERi0[A-Za-z0-9+/]*={0,2}$/.test(value), 'ไฟล์พื้นหลังต้องเป็น PDF ที่ฝังในแม่แบบ')
  .transform((value) => value.startsWith('data:application/pdf;base64,') ? value : `data:application/pdf;base64,${value}`);

export const pdfmeTemplateSchema = z.object({
  backgroundTextConverted: z.boolean().optional(),
  basePdf: z.union([z.object({
    width: dimension.positive(), height: dimension.positive(),
    padding: z.tuple([dimension, dimension, dimension, dimension]),
  }), embeddedPdf]),
  pageSizes: z.array(z.object({ width: dimension.positive(), height: dimension.positive() })).max(20).optional(),
  schemas: z.array(z.array(z.discriminatedUnion('type', [text, list, image, table, signature, checkbox, line, rectangle, ellipse, qrcode])).max(200)).min(1).max(20),
}).superRefine((template, ctx) => {
  const names = template.schemas.flat().map((field) => field.name);
  if (new Set(names).size !== names.length) ctx.addIssue({ code: 'custom', message: 'ชื่อช่องข้อมูล pdfme ซ้ำกันไม่ได้' });
  if (JSON.stringify(template).length > 8_000_000) ctx.addIssue({ code: 'custom', message: 'แม่แบบ pdfme มีขนาดใหญ่เกิน 8 MB กรุณาลดจำนวนหรือขนาดรูปภาพและ PDF พื้นหลัง' });
});

export type PdfmeTemplate = z.infer<typeof pdfmeTemplateSchema>;
