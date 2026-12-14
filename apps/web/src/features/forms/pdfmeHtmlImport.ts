import type { Schema, Template } from '@pdfme/common';
import { pdfFontVariants, pdfHtmlToInline, pdfListItems } from './pdfTextFormatting';

interface PaperSettings { size?: string; orientation?: string; marginMm?: number }

/** Import editable blocks once. The legacy HTML and already issued versions stay intact. */
export function importHtmlPdfLayout(html: string, title: string, tableDefault: Schema, settings: PaperSettings = {}): { template: Template; warnings: string[] } {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, iframe, object').forEach((element) => element.remove());
  const landscape = settings.orientation === 'landscape';
  const size = settings.size === 'Letter' ? [215.9, 279.4] : [210, 297];
  const [width, height] = landscape ? [size[1], size[0]] : size;
  const margin = Math.max(5, Math.min(settings.marginMm ?? 20, 50));
  const usable = width - 2 * margin;
  const pages: Schema[][] = [[]];
  const warnings: string[] = [];
  const textNodes = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  let hasLegacyCheckbox = false;
  while (textNodes.nextNode()) {
    const node = textNodes.currentNode;
    const text = node.textContent ?? '';
    if (/[□☐☑]/.test(text)) {
      node.textContent = text.replace(/[□☐]/g, '[ ]').replace(/☑/g, '[x]');
      hasLegacyCheckbox = true;
    }
  }
  if (hasLegacyCheckbox) warnings.push('ช่องทำเครื่องหมายในข้อความเดิมใช้ [ ] และ [x] เพิ่มช่องเลือกจากข้อมูลได้เมื่อต้องการเติมค่าอัตโนมัติ');
  let y = margin;
  let counter = 0;
  const nextPage = () => { if (pages.length >= 20) throw new Error('เนื้อหาเดิมเกิน 20 หน้า กรุณาแบ่งเอกสารก่อนออกแบบ'); pages.push([]); y = margin; };
  const append = (schema: Schema) => {
    if (y + schema.height > height - margin && pages[pages.length - 1].length) nextPage();
    schema.position.y = y;
    schema.height = Math.min(schema.height, height - 2 * margin);
    schema.name = `import_${++counter}`;
    pages[pages.length - 1].push(schema);
    y += schema.height + 3;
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
    const plain = element.textContent ?? '';
    const approximateLines = Math.max(1, ...plain.split('\n').map((line) => Math.ceil(Array.from(line).filter((char) => !/[\u0e31\u0e34-\u0e3a\u0e47-\u0e4e]/.test(char)).length * fontSize * 0.3528 * 0.48 / usable)));
    return { name: '', type, position: { x: margin, y }, width: usable,
      height: Math.max(7, approximateLines * fontSize * 0.3528 * lineHeight + 2),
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
    append({ name: '', type: 'image', content: src, readOnly: true, objectFit: 'contain', position: { x: center ? (width - imageWidth) / 2 : margin, y }, width: imageWidth, height: Math.min(imageHeight, 80) });
  };
  const visit = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.textContent?.trim()) { const paragraph = doc.createElement('p'); paragraph.textContent = node.textContent; visit(paragraph); }
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.matches('[data-page-break], .form-page-break') || ['always', 'page'].includes(node.style.breakBefore || node.style.pageBreakBefore)) {
      if (pages[pages.length - 1].length) nextPage();
      if (node.matches('[data-page-break], .form-page-break')) return;
    }
    if (node instanceof HTMLImageElement) { addImage(node); return; }
    if (node.tagName === 'TABLE') {
      const rows = Array.from((node as HTMLTableElement).rows).map((row) => Array.from(row.cells).map((cell) => cell.textContent?.trim() ?? ''));
      if (!rows.length) return;
      const columns = Math.max(...rows.map((row) => row.length));
      const showHead = Boolean(node.querySelector('tr:first-child th'));
      const body = (showHead ? rows.slice(1) : rows).map((row) => Array.from({ length: columns }, (_, index) => row[index] ?? ''));
      const base = structuredClone(tableDefault);
      append({ ...base, name: '', type: 'table', readOnly: true, position: { x: margin, y }, width: usable, height: Math.min(60, Math.max(18, rows.length * 9)),
        content: JSON.stringify(body), head: showHead ? rows[0] : Array.from({ length: columns }, (_, index) => `คอลัมน์ ${index + 1}`),
        showHead, headWidthPercentages: Array.from({ length: columns }, () => 100 / columns), repeatHead: true,
        headStyles: { ...(base.headStyles as object), fontName: 'SarabunBold', fontSize: 16 }, bodyStyles: { ...(base.bodyStyles as object), fontName: 'Sarabun', fontSize: 16 },
      });
      return;
    }
    if (['UL', 'OL'].includes(node.tagName)) {
      const holder = doc.createElement('div'); holder.append(node.cloneNode(true));
      const items = pdfListItems(holder);
      append({ ...baseText(node, JSON.stringify(items), 'list'), height: Math.max(10, items.length * 9), listStyle: node.tagName === 'OL' ? 'ordered' : 'bullet', markerWidth: 6, markerGap: 2, indentSize: 6, itemSpacing: 1 });
      return;
    }
    if (node.querySelector('p, div, h1, h2, h3, table, ul, ol')) { Array.from(node.childNodes).forEach(visit); return; }
    node.querySelectorAll('img').forEach(addImage);
    const content = pdfHtmlToInline(node).trim();
    if (content) append(baseText(node, content));
  };
  Array.from(doc.body.childNodes).forEach(visit);
  if (!counter) { const paragraph = doc.createElement('h1'); paragraph.textContent = title; visit(paragraph); }
  return { template: { basePdf: { width, height, padding: [margin, margin, margin, margin] }, schemas: pages }, warnings: [...new Set(warnings)] };
}
