/** Use exactly the same plugins when designing and generating a saved document. */
import type { Font, Plugin, PropPanelWidgetProps } from '@pdfme/common';
import type { TextSchema } from '@pdfme/schemas/types';
import type { PdfTextEditRequest } from './PdfTextEditor';
import { pdfFontVariants } from './pdfTextFormatting';
import regularUrl from '../../assets/fonts/th-sarabun-new-regular.woff?url';
import boldUrl from '../../assets/fonts/th-sarabun-new-bold.woff?url';
import italicUrl from '../../assets/fonts/th-sarabun-new-italic.woff?url';
import boldItalicUrl from '../../assets/fonts/th-sarabun-new-bold-italic.woff?url';

export async function loadPdfmeFonts(signal?: AbortSignal): Promise<Font> {
  const variants = [['Sarabun', regularUrl], ['SarabunBold', boldUrl], ['SarabunItalic', italicUrl], ['SarabunBoldItalic', boldItalicUrl]];
  return Object.fromEntries(await Promise.all(variants.map(async ([name, url]) => {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('โหลดฟอนต์ภาษาไทยไม่สำเร็จ');
    return [name, { data: await response.arrayBuffer(), fallback: name === 'Sarabun' }];
  })));
}

function panelEditRequest({ activeSchema, changeSchemas, basePdf }: Pick<PropPanelWidgetProps, 'activeSchema' | 'changeSchemas' | 'basePdf'>): PdfTextEditRequest {
  return { schema: activeSchema, value: activeSchema.content ?? '', canExpand: typeof basePdf === 'object' && 'width' in basePdf,
    apply: (changes) => changeSchemas(changes.map((change) => ({ ...change, schemaId: activeSchema.id }))), cancel: () => undefined };
}

function withTextEditor<T extends TextSchema>(plugin: Plugin<T>, onEdit?: (request: PdfTextEditRequest) => void, onPrepareEdit?: (request: PdfTextEditRequest) => void): Plugin<T> {
  return {
    ...plugin,
    propPanel: {
      ...plugin.propPanel,
      defaultSchema: { ...plugin.propPanel.defaultSchema, content: plugin.propPanel.defaultSchema.type === 'list' ? '["รายการที่ 1","รายการที่ 2"]' : 'พิมพ์ข้อความที่นี่', fontName: 'Sarabun', fontSize: 16, lineHeight: 1.3, textFormat: 'inline-markdown', fontVariants: pdfFontVariants, overflow: 'expand', readOnly: true },
      schema: (props) => {
        if (onPrepareEdit) { const request = panelEditRequest(props); queueMicrotask(() => onPrepareEdit(request)); }
        return {
          ...(onEdit ? { lifeTextEditor: { type: 'string', widget: 'LifeTextEditor' } } : {}),
          ...(typeof plugin.propPanel.schema === 'function' ? plugin.propPanel.schema(props) : plugin.propPanel.schema),
        };
      },
      widgets: {
        ...plugin.propPanel.widgets,
        LifeTextEditor: ({ rootElement, activeSchema, changeSchemas, basePdf }) => {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = 'แก้ไขข้อความและรายการ';
          button.style.cssText = 'min-height:40px;width:100%;padding:8px;border:1px solid var(--color-primary-600,#2563eb);border-radius:8px;color:var(--color-primary-600,#2563eb);cursor:pointer;background:var(--color-surface,#fff)';
          button.onclick = () => onEdit?.(panelEditRequest({ activeSchema, changeSchemas, basePdf }));
          rootElement.append(button);
        },
      },
    },
    ui: async (props) => {
      if (onEdit && props.mode === 'designer') {
        await plugin.ui({ ...props, mode: 'viewer' });
        if (props.rootElement.isConnected) onEdit({ schema: props.schema, value: props.value, canExpand: typeof props.basePdf === 'object' && 'width' in props.basePdf,
          apply: (changes) => { props.onChange?.(changes); props.stopEditing?.(); }, cancel: () => props.stopEditing?.() });
      } else await plugin.ui(props);
    },
  };
}

export async function loadPdfmePlugins(onEditText?: (request: PdfTextEditRequest) => void, onPrepareTextEdit?: (request: PdfTextEditRequest) => void) {
  const { text, list, image, table, signature, checkbox, line, rectangle, ellipse, barcodes } = await import('@pdfme/schemas');
  return { Text: withTextEditor(text, onEditText, onPrepareTextEdit), List: withTextEditor(list, onEditText, onPrepareTextEdit), Image: image, Table: table, Signature: signature, Checkbox: checkbox, Line: line, Rectangle: rectangle, Ellipse: ellipse, QR: barcodes.qrcode };
}

/** Embed local images so saved templates never depend on expiring file URLs. */
export async function preparePdfmeImage(file: File): Promise<string> {
  return encodeDocumentImage(file);
}

export async function organizationLogoData(blob: Blob) {
  return encodeDocumentImage(blob, true);
}

async function encodeDocumentImage(file: Blob, branding = false): Promise<string> {
  if (!(branding && file.type === 'image/webp') && !['image/png', 'image/jpeg'].includes(file.type)) throw new Error('กรุณาเลือกรูป PNG หรือ JPEG');
  if (file.size > 10 * 1024 * 1024) throw new Error('รูปต้นฉบับต้องมีขนาดไม่เกิน 10 MB');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('อ่านรูปภาพไม่ได้ กรุณาเลือกไฟล์ PNG หรือ JPEG ที่สมบูรณ์'); });
  try {
    const canvas = document.createElement('canvas');
    let scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    for (let attempt = 0; attempt < 12; attempt += 1) {
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('เบราว์เซอร์นี้ไม่รองรับการเตรียมรูปภาพ');
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL(file.type === 'image/webp' ? 'image/png' : file.type, 0.85);
      if (data.length <= 1_800_000) return data;
      scale *= 0.8;
    }
    throw new Error('รูปภาพมีขนาดใหญ่เกินไป กรุณาลดขนาดก่อนเพิ่ม');
  } finally {
    bitmap.close();
  }
}
