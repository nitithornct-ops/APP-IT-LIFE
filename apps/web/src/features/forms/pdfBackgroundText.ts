import { PDFArray, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream, popGraphicsState, pushGraphicsState } from 'pdf-lib';
import type { Schema, Template, Font } from '@pdfme/common';
import { pdfmeTemplateSchema, type PdfmeTemplate } from '@itlife/shared';
import { pdfFontVariants } from './pdfTextFormatting';

const PT_MM = 25.4 / 72;
const space = (byte: number) => [0, 9, 10, 12, 13, 32].includes(byte);
const delimiter = (byte: number) => space(byte) || [40, 41, 60, 62, 91, 93, 123, 125, 47, 37].includes(byte);

/** Remove text-show operands and operators, leaving vector graphics and images intact. */
export function removePdfTextOperators(bytes: Uint8Array): { bytes: Uint8Array; removed: number } {
  let index = 0;
  let operandsStart = 0;
  let textMode = 0;
  let lastNumber = 0;
  const modes: number[] = [];
  const removals: Array<[number, number]> = [];
  const skipValue = (): void => {
    const open = bytes[index++];
    if (open === 40) {
      let depth = 1;
      while (index < bytes.length && depth) {
        const byte = bytes[index++];
        if (byte === 92) index += 1;
        else if (byte === 40) depth += 1;
        else if (byte === 41) depth -= 1;
      }
      if (depth) throw new Error('อ่านโครงสร้างข้อความใน PDF ไม่สำเร็จ');
    } else if (open === 60 && bytes[index] !== 60) {
      while (index < bytes.length && bytes[index] !== 62) index += 1;
      index += 1;
    } else {
      const dictionary = open === 60;
      if (dictionary) index += 1;
      while (index < bytes.length) {
        if ((!dictionary && bytes[index] === 93) || (dictionary && bytes[index] === 62 && bytes[index + 1] === 62)) { index += dictionary ? 2 : 1; return; }
        if (bytes[index] === 37) { while (index < bytes.length && ![10, 13].includes(bytes[index])) index += 1; }
        else if ([40, 60, 91].includes(bytes[index])) skipValue();
        else index += 1;
      }
      throw new Error('อ่านโครงสร้าง PDF ไม่สำเร็จ');
    }
  };
  while (index < bytes.length) {
    const byte = bytes[index];
    if (space(byte)) { index += 1; continue; }
    if (byte === 37) { while (index < bytes.length && ![10, 13].includes(bytes[index])) index += 1; continue; }
    if ([40, 60, 91].includes(byte)) { skipValue(); continue; }
    if (byte === 47) { index += 1; while (index < bytes.length && !delimiter(bytes[index])) index += 1; continue; }
    const start = index++;
    if (![34, 39].includes(byte)) while (index < bytes.length && !delimiter(bytes[index])) index += 1;
    const token = String.fromCharCode(...bytes.subarray(start, Math.min(index, start + 128)));
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(token)) { lastNumber = Number(token); continue; }
    if (['true', 'false', 'null'].includes(token)) continue;
    if (token === 'BI') throw new Error('PDF นี้มีภาพแบบฝังในชุดคำสั่งที่ยังแยกข้อความไม่ได้ กรุณาใช้ไฟล์ต้นฉบับของแบบฟอร์ม');
    if (token === 'q') modes.push(textMode);
    if (token === 'Q') textMode = modes.pop() ?? 0;
    if (token === 'Tr') textMode = lastNumber;
    if (['Tj', 'TJ', "'", '"'].includes(token)) {
      if (textMode === 3) throw new Error('PDF นี้มีข้อความ OCR ซ้อนบนภาพสแกน จึงยังแยกพื้นหลังให้แก้ข้อความไม่ได้ กรุณาใช้ไฟล์ต้นฉบับ');
      if (textMode >= 4) throw new Error('PDF นี้ใช้ตัวอักษรเป็นกรอบตัดภาพ จึงยังแยกข้อความอย่างปลอดภัยไม่ได้');
      removals.push([operandsStart, index]);
    }
    operandsStart = index;
  }
  const length = bytes.length - removals.reduce((sum, [start, end]) => sum + end - start - 1, 0);
  const result = new Uint8Array(length);
  let source = 0;
  let target = 0;
  for (const [start, end] of removals) {
    result.set(bytes.subarray(source, start), target); target += start - source;
    result[target++] = 10; source = end;
  }
  result.set(bytes.subarray(source), target);
  return { bytes: result, removed: removals.length };
}

export interface BackgroundTextRun {
  text: string; x: number; baseline: number; width: number; fontSize: number;
  fontName: 'Sarabun' | 'SarabunBold' | 'SarabunItalic' | 'SarabunBoldItalic';
}

export function backgroundTextSchema(run: BackgroundTextRun, name: string, characterSpacing = 0): Schema {
  // Baseline offsets of the bundled TH Sarabun New fonts (ascent / unitsPerEm).
  const ascent = run.fontName.includes('Bold') ? 2644 / 2048 : 2619 / 2048;
  return { name, type: 'text', readOnly: true, content: run.text.replace(/[□☐]/g, '[ ]').replace(/☑/g, '[x]'),
    position: { x: Math.max(0, run.x * PT_MM), y: Math.max(0, (run.baseline - ascent * run.fontSize) * PT_MM) },
    width: Math.max(5, run.width * PT_MM + 0.8), height: Math.max(3, run.fontSize * 1.6 * PT_MM),
    fontName: run.fontName, fontSize: run.fontSize, fontVariants: pdfFontVariants,
    fontColor: '#000000', lineHeight: 1, alignment: 'left', verticalAlignment: 'top',
    overflow: 'visible', textFormat: 'plain', characterSpacing,
  };
}

export function isCoveredByExistingField(text: Schema, fields: readonly Schema[]): boolean {
  const area = text.width * text.height;
  return fields.some((field) => {
    // Keep labels beneath empty/bound fields and transparent images. Only omit a
    // duplicate static text block that is already represented by an editable box.
    if (field.type !== 'text' || !field.readOnly || field.content?.trim() !== text.content?.trim()) return false;
    const width = Math.max(0, Math.min(text.position.x + text.width, field.position.x + field.width) - Math.max(text.position.x, field.position.x));
    const height = Math.max(0, Math.min(text.position.y + text.height, field.position.y + field.height) - Math.max(text.position.y, field.position.y));
    return width * height / area >= 0.8;
  });
}

export interface BackgroundConversionResult {
  template: PdfmeTemplate; textCount: number; preservedFieldCount: number; pageCount: number;
}

/** Local conversion: strip PDF text, retain vector artwork, add editable native text schemas. */
export async function convertPdfBackgroundText(template: Template, fonts: Font, options: { signal?: AbortSignal; onProgress?: (message: string) => void } = {}): Promise<BackgroundConversionResult> {
  if (typeof template.basePdf !== 'string') throw new Error('แม่แบบนี้ไม่ได้ใช้ PDF เป็นพื้นหลัง');
  const { default: workerUrl } = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const encoded = template.basePdf.replace(/^data:application\/pdf;base64,/, '');
  const originalBytes = Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
  const task = pdfjs.getDocument({ data: originalBytes.slice(), disableAutoFetch: true });
  const abort = () => { void task.destroy(); };
  options.signal?.addEventListener('abort', abort, { once: true });
  const faces: FontFace[] = [];
  const checkAbort = () => { if (options.signal?.aborted) throw new DOMException('ยกเลิกการแปลง', 'AbortError'); };
  try {
    checkAbort();
    for (const name of ['Sarabun', 'SarabunBold', 'SarabunItalic', 'SarabunBoldItalic']) {
      const data = fonts[name]?.data;
      if (!data || typeof data === 'string') throw new Error('ฟอนต์สำหรับแปลงข้อความยังไม่พร้อม');
      const buffer = data instanceof ArrayBuffer ? data.slice(0) : Uint8Array.from(data).buffer;
      const face = new FontFace(`LIFE_Convert_${name}`, buffer as ArrayBuffer);
      await face.load(); document.fonts.add(face); faces.push(face);
    }
    const measure = document.createElement('canvas').getContext('2d');
    if (!measure) throw new Error('เบราว์เซอร์นี้ไม่รองรับการแปลงข้อความ');
    const source = await task.promise;
    if (template.schemas.slice(source.numPages).some((page) => page.length > 0)) throw new Error('แม่แบบมีช่องข้อมูลในหน้าที่เกิน PDF พื้นหลัง กรุณาตรวจจำนวนหน้าก่อนแปลง');
    const names = new Set(template.schemas.flat().map((field) => field.name));
    const schemas: Schema[][] = [];
    const pageSizes: Array<{ width: number; height: number }> = [];
    let textCount = 0;
    for (let pageIndex = 0; pageIndex < source.numPages; pageIndex += 1) {
      checkAbort(); options.onProgress?.(`กำลังแยกข้อความ หน้า ${pageIndex + 1} / ${source.numPages}`);
      const page = await source.getPage(pageIndex + 1);
      try {
        const viewport = page.getViewport({ scale: 1 });
        if (viewport.rotation !== 0 || page.userUnit !== 1) throw new Error('PDF นี้มีหน้าที่หมุนไว้หรือใช้สเกลพิเศษ กรุณาใช้ไฟล์ต้นฉบับที่วางหน้าตรงก่อนแปลงข้อความ');
        pageSizes.push({ width: viewport.width * PT_MM, height: viewport.height * PT_MM });
        const content = await page.getTextContent();
        const operators = await page.getOperatorList();
        if (operators.fnArray.some((operation, index) => operation === pdfjs.OPS.setTextRenderingMode && Number(operators.argsArray[index]?.[0]) >= 3)) throw new Error('PDF นี้มีข้อความซ่อนหรือใช้ตัวอักษรตัดภาพ จึงยังแยกข้อความอย่างปลอดภัยไม่ได้ กรุณาใช้ไฟล์ต้นฉบับของแบบฟอร์ม');
        const existing = structuredClone(template.schemas[pageIndex] ?? []);
        const converted: Schema[] = [];
        let previous: BackgroundTextRun | null = null;
        const commit = () => {
          if (!previous) return;
          const run = previous; previous = null;
          let suffix = converted.length + 1;
          while (names.has(`pdf_text_${pageIndex + 1}_${suffix}`)) suffix += 1;
          const name = `pdf_text_${pageIndex + 1}_${suffix}`; names.add(name);
          const text = backgroundTextSchema(run, name);
          if (isCoveredByExistingField(text, existing)) return;
          const literal = text.content ?? '';
          measure.font = `${run.fontSize}px "LIFE_Convert_${run.fontName}"`;
          const count = Array.from(new Intl.Segmenter('th', { granularity: 'grapheme' }).segment(literal)).length;
          text.characterSpacing = count > 1 ? Math.max(-run.fontSize * 0.2, Math.min(run.fontSize * 0.2, (run.width - measure.measureText(literal).width) / (count - 1))) : 0;
          converted.push(text);
        };
        for (const item of content.items) {
          if (!('str' in item)) continue;
          if (!item.str.trim()) { if (item.hasEOL) commit(); continue; }
          const transform = pdfjs.Util.transform(viewport.transform, item.transform);
          const fontSize = Math.hypot(transform[2], transform[3]);
          if (fontSize < 1 || fontSize > 200 || Math.abs(transform[1]) > 0.1 || Math.abs(transform[2]) > 0.1 || transform[0] <= 0 || transform[3] >= 0 || content.styles[item.fontName]?.vertical) throw new Error('PDF นี้มีข้อความหมุนหรือขนาดที่ยังไม่รองรับ กรุณาใช้ไฟล์ต้นฉบับของแบบฟอร์ม');
          const info: unknown = page.commonObjs.has(item.fontName) ? page.commonObjs.get(item.fontName) : null;
          const fontInfo = info && typeof info === 'object' ? info as Record<string, unknown> : {};
          if (fontInfo.isType3Font) throw new Error('PDF นี้ใช้ฟอนต์วาดรูปที่ยังแปลงเป็นข้อความแก้ไขไม่ได้');
          const family = String(fontInfo.name ?? content.styles[item.fontName]?.fontFamily ?? '');
          const bold = fontInfo.bold === true || /bold|black|heavy/i.test(family);
          const italic = fontInfo.italic === true || /italic|oblique/i.test(family);
          const fontName: BackgroundTextRun['fontName'] = bold ? italic ? 'SarabunBoldItalic' : 'SarabunBold' : italic ? 'SarabunItalic' : 'Sarabun';
          const run: BackgroundTextRun = { text: item.str, x: transform[4], baseline: transform[5], width: item.width, fontSize, fontName };
          const gap = previous ? run.x - previous.x - previous.width : Infinity;
          if (previous && previous.fontName === fontName && Math.abs(previous.fontSize - fontSize) < 0.2 && Math.abs(previous.baseline - run.baseline) < 0.8 && gap >= -0.5 && gap < fontSize * 0.5) {
            previous.text += gap > fontSize * 0.12 && !previous.text.endsWith(' ') ? ` ${run.text}` : run.text;
            previous.width = run.x + run.width - previous.x;
          } else { commit(); previous = run; }
          if (item.hasEOL) commit();
        }
        commit();
        if (converted.length + existing.length > 200) throw new Error(`หน้า ${pageIndex + 1} มีกล่องเกิน 200 รายการ กรุณาแบ่งหน้าหรือใช้ต้นฉบับแบบฟอร์ม`);
        textCount += converted.length;
        schemas.push([...converted, ...existing]);
      } finally { page.cleanup(); }
    }
    if (!textCount) throw new Error('ไม่พบข้อความที่แยกได้ในพื้นหลัง ไฟล์อาจเป็นภาพสแกน หรือข้อความถูกแยกเป็นกล่องไว้แล้ว');
    checkAbort(); options.onProgress?.('กำลังแยกพื้นหลังกราฟิกและตรวจเอกสาร');
    const pdf = await PDFDocument.load(originalBytes);
    const streams = new Set<PDFRawStream>();
    for (const page of pdf.getPages()) {
      const contents = page.node.Contents();
      if (contents instanceof PDFRawStream) streams.add(contents);
      else if (contents instanceof PDFArray) for (let index = 0; index < contents.size(); index += 1) { const stream = contents.lookup(index); if (stream instanceof PDFRawStream) streams.add(stream); }
    }
    for (const [, object] of pdf.context.enumerateIndirectObjects()) if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) streams.add(object);
    const replacements = new Map<PDFRawStream, PDFRawStream>();
    for (const stream of streams) {
      const stripped = removePdfTextOperators(decodePDFRawStream(stream).decode());
      if (!stripped.removed) continue;
      const dictionary = stream.dict.clone(pdf.context);
      dictionary.delete(PDFName.of('Filter')); dictionary.delete(PDFName.of('DecodeParms'));
      replacements.set(stream, PDFRawStream.of(dictionary, stripped.bytes));
    }
    for (const [reference, object] of pdf.context.enumerateIndirectObjects()) if (object instanceof PDFRawStream && replacements.has(object)) pdf.context.assign(reference, replacements.get(object)!);
    // Normalize crop boxes into clean, static PDF pages; no annotations or actions are copied.
    const graphics = await PDFDocument.create();
    for (const page of pdf.getPages()) {
      const crop = page.getCropBox();
      const targetPage = graphics.addPage([crop.width, crop.height]);
      // pdfme embeds every background page, including blank ones. An empty
      // graphics stream makes blank pages embeddable without painting anything.
      targetPage.pushOperators(pushGraphicsState(), popGraphicsState());
      if (page.node.Contents()) {
        const embedded = await graphics.embedPage(page, { left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height });
        targetPage.drawPage(embedded, { x: 0, y: 0 });
      }
    }
    const bytes = await graphics.save();
    const verification = pdfjs.getDocument({ data: bytes.slice(), disableAutoFetch: true });
    try {
      const result = await verification.promise;
      for (let index = 1; index <= result.numPages; index += 1) {
        checkAbort();
        const page = await result.getPage(index);
        try { if ((await page.getTextContent()).items.some((item) => 'str' in item && item.str.trim())) throw new Error('ยังมีข้อความเหลือในพื้นหลัง จึงหยุดแปลงเพื่อรักษาแม่แบบเดิม'); }
        finally { page.cleanup(); }
      }
    } finally { await verification.destroy(); }
    checkAbort();
    const basePdf = await graphics.saveAsBase64({ dataUri: true });
    const converted = pdfmeTemplateSchema.parse({ ...template, basePdf, schemas, pageSizes, backgroundTextConverted: true });
    return { template: converted, textCount, preservedFieldCount: template.schemas.flat().length, pageCount: schemas.length };
  } finally {
    options.signal?.removeEventListener('abort', abort);
    await task.destroy();
    faces.forEach((face) => document.fonts.delete(face));
  }
}
