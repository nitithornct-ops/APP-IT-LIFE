import type { Font, Schema, Template } from '@pdfme/common';
import { getDynamicLayoutForSchema } from '@pdfme/schemas/dynamicLayout';
import { pdfFontVariants, pdfHtmlToInline, pdfListItems } from './pdfTextFormatting';

interface PaperSettings { size?: string; orientation?: string; marginMm?: number }

/** Import editable blocks once. The legacy HTML and already issued versions stay intact. */
export async function importHtmlPdfLayout(html: string, title: string, tableDefault: Schema, font: Font, settings: PaperSettings = {}): Promise<{ template: Template; warnings: string[] }> {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object').forEach((element) => element.remove());
  const landscape = settings.orientation === 'landscape';
  const size = settings.size === 'Letter' ? [215.9, 279.4] : [210, 297];
  const [width, height] = landscape ? [size[1], size[0]] : size;
  const margin = Math.max(5, Math.min(settings.marginMm ?? 20, 50));
  const usable = width - 2 * margin;
  const basePdf: Template['basePdf'] = { width, height, padding: [margin, margin, margin, margin] };
  const blocks: Array<Schema | null> = [];
  const warnings: string[] = [];
  const textNodes = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let hasLegacyCheckbox = false;
  while (textNodes.nextNode()) {
    const node = textNodes.currentNode;
    // HTML source often contains a newline immediately after <br>. Only the
    // actual break should produce a new line on paper.
    if (!node.parentElement?.closest('pre') && !node.parentElement?.style.whiteSpace.startsWith('pre')) {
      node.textContent = (node.textContent ?? '').replace(/[ \t\r\n\f]+/g, ' ');
      if (node.previousSibling?.nodeName === 'BR') node.textContent = node.textContent.replace(/^ /, '');
    }
    const text = node.textContent ?? '';
    if (/[□☐☑]/.test(text)) {
      node.textContent = text.replace(/[□☐]/g, '[ ]').replace(/☑/g, '[x]');
      hasLegacyCheckbox = true;
    }
  }
  if (hasLegacyCheckbox) warnings.push('ช่องทำเครื่องหมายในข้อความเดิมใช้ [ ] และ [x] เพิ่มช่องเลือกจากข้อมูลได้เมื่อต้องการเติมค่าอัตโนมัติ');
  let counter = 0;
  const append = (schema: Schema) => {
    schema.name = `import_${++counter}`;
    blocks.push(schema);
  };
  const baseText = (element: HTMLElement, content: string, type = 'text'): Schema => {
    let current: HTMLElement | null = element;
    let fontSize = 16;
    let alignment = 'left';
    let lineHeight = 1.3;
    const isHeading = /^H[1-6]$/.test(element.tagName);
    if (isHeading) fontSize = element.tagName === 'H1' ? 22 : 18;
    const ancestry: HTMLElement[] = [];
    while (current) { ancestry.unshift(current); current = current.parentElement; }
    for (const parent of ancestry) {
      const style = parent.style;
      if (style.fontSize) fontSize = parseFloat(style.fontSize) * (style.fontSize.endsWith('px') ? 0.75 : 1);
      if (style.textAlign) alignment = style.textAlign;
      if (style.lineHeight && !/[a-z%]/i.test(style.lineHeight)) lineHeight = parseFloat(style.lineHeight);
    }
    if (!['left', 'center', 'right', 'justify'].includes(alignment)) alignment = 'left';
    return { name: '', type, position: { x: margin, y: margin }, width: usable, height: 7,
      content, readOnly: true, fontName: isHeading ? 'SarabunBold' : 'Sarabun', fontSize, lineHeight,
      alignment, verticalAlignment: 'top', textFormat: 'inline-markdown', fontVariants: pdfFontVariants,
      overflow: 'expand', fontColor: '#000000', characterSpacing: 0,
    };
  };
  const addImage = (element: HTMLImageElement) => {
    const src = element.getAttribute('src') ?? '';
    if (!/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(src)) { warnings.push('รูปจากลิงก์ภายนอกยังไม่ถูกนำเข้า ใช้ปุ่มเพิ่มรูปภาพเพื่อแนบรูปต้นฉบับ'); return; }
    const imageWidth = Math.min(usable, parseFloat(element.style.width || element.getAttribute('width') || '100') * 25.4 / 96);
    const imageHeight = parseFloat(element.style.height || element.getAttribute('height') || '100') * 25.4 / 96;
    const center = element.parentElement?.style.textAlign === 'center' || element.style.margin.includes('auto');
    append({ name: '', type: 'image', content: src, readOnly: true, objectFit: 'contain', position: { x: center ? (width - imageWidth) / 2 : margin, y: margin }, width: imageWidth, height: Math.min(imageHeight, 80) });
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent?.trim()) { const paragraph = doc.createElement('p'); paragraph.textContent = node.textContent; visit(paragraph); }
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.matches('[data-page-break], .form-page-break') || ['always', 'page'].includes(node.style.breakBefore || node.style.pageBreakBefore)) {
      if (blocks.at(-1)) blocks.push(null);
      if (node.matches('[data-page-break], .form-page-break')) return;
    }
    if (node instanceof HTMLImageElement) { addImage(node); return; }
    if (node.tagName === 'TABLE') {
      node.querySelectorAll('br').forEach((br) => br.replaceWith('\n'));
      const rows = Array.from((node as HTMLTableElement).rows).map((row) => Array.from(row.cells).map((cell) => cell.textContent?.trim() ?? ''));
      if (!rows.length) return;
      const columns = Math.max(...rows.map((row) => row.length));
      const showHead = Boolean(node.querySelector('tr:first-child th'));
      const body = (showHead ? rows.slice(1) : rows).map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ''));
      const base = structuredClone(tableDefault);
      append({ ...base, name: '', type: 'table', readOnly: true, position: { x: margin, y: margin }, width: usable,
        content: JSON.stringify(body), head: showHead ? rows[0] : Array.from({ length: columns }, (_, index) => `คอลัมน์ ${index + 1}`),
        showHead, headWidthPercentages: Array.from({ length: columns }, () => 100 / columns), repeatHead: true,
        headStyles: { ...(base.headStyles as object), fontName: 'SarabunBold', fontSize: 16 }, bodyStyles: { ...(base.bodyStyles as object), fontName: 'Sarabun', fontSize: 16 },
      });
      return;
    }
    if (['UL', 'OL'].includes(node.tagName)) {
      const holder = doc.createElement('div'); holder.append(node.cloneNode(true));
      const items = pdfListItems(holder);
      append({ ...baseText(node, JSON.stringify(items), 'list'), listStyle: node.tagName === 'OL' ? 'ordered' : 'bullet', markerWidth: 6, markerGap: 2, indentSize: 6, itemSpacing: 1 });
      return;
    }
    if (node.querySelector('p, div, h1, h2, h3, table, ul, ol')) { Array.from(node.childNodes).forEach(visit); return; }
    node.querySelectorAll('img').forEach(addImage);
    const content = pdfHtmlToInline(node).trim();
    if (content) append(baseText(node, content));
  };
  Array.from(doc.body.childNodes).forEach(visit);
  if (!counter) { const paragraph = doc.createElement('h1'); paragraph.textContent = title; visit(paragraph); }
  // The designer positions blocks absolutely. Measure each with the generator's
  // Thai fonts, wrapping, cell padding and list rules before placing the next one.
  const pages: Schema[][] = [[]];
  const cache = new Map<string | number, unknown>();
  let y = margin;
  let breakBefore = false;
  for (const schema of blocks) {
    if (!schema) { breakBefore = true; continue; }
    if (schema.type !== 'image') {
      const layout = await getDynamicLayoutForSchema(schema.content ?? '', { schema, basePdf, options: { font }, _cache: cache });
      const heights = Array.isArray(layout) ? layout : layout.heights;
      const measured = heights.reduce((sum, row) => sum + row, 0);
      schema.height = Math.min(height - 2 * margin, Math.max(7, measured + (schema.type === 'text' ? 2 : 0)));
    }
    if (breakBefore || (y + schema.height > height - margin && pages[pages.length - 1].length)) {
      if (pages.length >= 20) throw new Error('เนื้อหาเดิมเกิน 20 หน้า กรุณาแบ่งเอกสารก่อนออกแบบ');
      pages.push([]);
      y = margin;
      breakBefore = false;
    }
    schema.position.y = y;
    pages[pages.length - 1].push(schema);
    y += schema.height + 3;
  }
  return { template: { basePdf, schemas: pages }, warnings: [...new Set(warnings)] };
}
