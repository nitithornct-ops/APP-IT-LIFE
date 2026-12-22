import { useEffect, useRef, useState } from 'react';
import type { Designer } from '@pdfme/ui';
import type { Font } from '@pdfme/common';
import type { Schema, Template } from '@pdfme/common';
import { pdfmeTemplateSchema, type PdfmeTemplate } from '@itlife/shared';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { createPdfmeTicketTemplate, insertPdfmeSchema, ticketTextForPdfme } from './pdfmeTicketTemplate';
import { loadPdfmeFonts, loadPdfmePlugins, preparePdfmeImage } from './pdfmePlugins';
import { PdfTextEditor, type PdfTextEditRequest } from './PdfTextEditor';
import { importHtmlPdfLayout } from './pdfmeHtmlImport';
import { pdfInlineToHtml } from './pdfTextFormatting';
import { renderPdfmePreview } from './pdfmePreview';
import type { BackgroundConversionResult } from './pdfBackgroundText';

interface TextChoice { name: string; page: number; label: string }

export default function PdfmeTicketTrial({ ticketNo, html, onClose, initialTemplate, onSave, onChange, inline = false, readOnly = false, paperSettings, values, fieldNames, fieldTypes, fieldOptions }: {
  ticketNo: string; html: string; onClose?: () => void;
  initialTemplate?: Template;
  onSave?: (template: PdfmeTemplate) => Promise<void>;
  onChange?: (template: PdfmeTemplate) => void;
  inline?: boolean;
  readOnly?: boolean;
  paperSettings?: { size?: string; orientation?: string; marginMm?: number };
  values?: Record<string, unknown>;
  fieldNames?: string[];
  fieldTypes?: Record<string, string>;
  fieldOptions?: Record<string, string[]>;
}) {
  const container = useRef<HTMLDivElement>(null);
  const designer = useRef<Designer | null>(null);
  const font = useRef<Font | null>(null);
  const previewUrl = useRef<string | null>(null);
  const mounted = useRef(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [previewPages, setPreviewPages] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const initial = useRef({ template: initialTemplate, ticketNo, html, paperSettings, inline, readOnly });
  const onChangeRef = useRef(onChange);
  const saveAction = useRef<() => Promise<void>>(async () => undefined);
  onChangeRef.current = onChange;
  const [textEdit, setTextEdit] = useState<PdfTextEditRequest | null>(null);
  const [textChoices, setTextChoices] = useState<TextChoice[] | null>(null);
  const [hasPdfBackground, setHasPdfBackground] = useState(false);
  const [convertedBackground, setConvertedBackground] = useState(false);
  const convertedBackgroundRef = useRef(false);
  const [conversionReview, setConversionReview] = useState<{ result: BackgroundConversionResult; original: PdfmeTemplate; images: string[] } | null>(null);
  const [backgroundRestore, setBackgroundRestore] = useState<PdfmeTemplate | null>(null);
  const [conversionProgress, setConversionProgress] = useState('');
  const conversionController = useRef<AbortController | null>(null);
  const textEditRequests = useRef(new Map<string, PdfTextEditRequest>());
  const pendingTextName = useRef<string | null>(null);
  const pendingTextTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectionAtPointerDown = useRef<ReturnType<Designer['getSelectedSchemas']> | null>(null);
  const [margin, setMargin] = useState(20);
  const imageInput = useRef<HTMLInputElement>(null);
  const templateInput = useRef<HTMLInputElement>(null);
  const backgroundInput = useRef<HTMLInputElement>(null);
  const [binding, setBinding] = useState('document_no');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    mounted.current = true;
    let disposed = false;
    const controller = new AbortController();
    async function initialize() {
      try {
        const start = initial.current;
        const [{ Designer }, plugins, fonts] = await Promise.all([
          import('@pdfme/ui'), loadPdfmePlugins(start.readOnly ? undefined : (request) => setTextEdit((current) => current ?? request), start.readOnly ? undefined : (request) => {
            if (!mounted.current) return;
            textEditRequests.current.set(request.schema.name, request);
            if (pendingTextName.current === request.schema.name) {
              pendingTextName.current = null;
              if (pendingTextTimeout.current) clearTimeout(pendingTextTimeout.current);
              if (window.innerWidth < 768) designer.current?.updateOptions({ sidebarOpen: false });
              setTextEdit(request);
            }
          }), loadPdfmeFonts(controller.signal),
        ]);
        if (disposed || !container.current) return;
        font.current = fonts;
        const imported = !start.template && start.inline ? await importHtmlPdfLayout(start.html, start.ticketNo, plugins.Table.propPanel.defaultSchema, fonts, start.paperSettings) : null;
        if (disposed || !container.current) return;
        const template = pdfmeTemplateSchema.parse(start.template ?? imported?.template ?? createPdfmeTicketTemplate(start.ticketNo, start.html));
        setHasPdfBackground(typeof template.basePdf === 'string');
        convertedBackgroundRef.current = Boolean(template.backgroundTextConverted);
        setConvertedBackground(Boolean(template.backgroundTextConverted));
        designer.current = new Designer({
          domContainer: container.current,
          template,
          options: { font: font.current, lang: 'th', sidebarOpen: window.innerWidth >= 768 }, plugins,
        });
        container.current.inert = start.readOnly;
        designer.current.onChangeTemplate((next) => { if (!start.readOnly) { setDirty(true); setSaved(false); onChangeRef.current?.(captureTemplate(next)); } });
        designer.current.onSaveTemplate(() => { void saveAction.current(); });
        if (typeof template.basePdf === 'object' && 'padding' in template.basePdf) setMargin(template.basePdf.padding[0]);
        if (imported && !start.readOnly) {
          setNotice(['นำเนื้อหาเดิมมาเป็นกล่องข้อความและรายการแล้ว ตรวจการจัดหน้าในตัวอย่าง PDF ก่อนบันทึก', ...imported.warnings].join(' · '));
          onChangeRef.current?.(template); setDirty(true);
        }
        setReady(true);
      } catch (cause) {
        if (!disposed) setError(cause instanceof Error ? cause.message : 'เปิด pdfme ไม่สำเร็จ');
      }
    }
    void initialize();
    return () => {
      disposed = true;
      mounted.current = false;
      controller.abort();
      conversionController.current?.abort();
      if (pendingTextTimeout.current) clearTimeout(pendingTextTimeout.current);
      designer.current?.destroy();
      designer.current = null;
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
    };
  }, []);

  useEffect(() => { if (container.current) container.current.inert = readOnly || busy; }, [readOnly, busy]);

  function captureTemplate(template = designer.current?.getTemplate()): PdfmeTemplate {
    if (!template) throw new Error('ตัวออกแบบยังไม่พร้อม');
    return { ...template, ...(convertedBackgroundRef.current ? { backgroundTextConverted: true } : {}) } as PdfmeTemplate;
  }

  function updateTemplate(template: Template, page?: number) {
    textEditRequests.current.clear();
    setHasPdfBackground(typeof template.basePdf === 'string');
    convertedBackgroundRef.current = Boolean((template as PdfmeTemplate).backgroundTextConverted);
    setConvertedBackground(convertedBackgroundRef.current);
    designer.current?.updateTemplate(template, page === undefined ? undefined : { page });
    onChangeRef.current?.(template as PdfmeTemplate);
    setDirty(true); setSaved(false);
  }

  function returnToDesign() {
    setPreview(false);
    setNotice(readOnly ? 'กำลังแสดงรูปแบบเอกสาร' : 'อยู่ในโหมดออกแบบแล้ว กด “แก้ไขข้อความ” เพื่อเลือกข้อความ หรือดับเบิลคลิกกล่องบนกระดาษ');
    requestAnimationFrame(() => container.current?.scrollIntoView({ block: 'nearest' }));
  }

  function chooseText(choice: TextChoice) {
    const editor = designer.current;
    if (!editor || readOnly) return;
    setTextChoices(null); setPreview(false); setError('');
    if (pendingTextTimeout.current) clearTimeout(pendingTextTimeout.current);
    pendingTextName.current = choice.name;
    // The native property panel provides changeSchemas, retaining pdfme's undo history.
    editor.updateOptions({ sidebarOpen: true });
    // The sidebar mounts asynchronously. Reuse a matching panel or reselect
    // after layout if the initial selection preceded the panel subscription.
    const select = (attempt: number) => {
      if (!mounted.current || designer.current !== editor || pendingTextName.current !== choice.name) return;
      const selected = editor.getSelectedSchemas();
      const request = textEditRequests.current.get(choice.name);
      if (request && selected.length === 1 && selected[0].name === choice.name
        && selected[0].pageIndex === choice.page && request.schema.id === selected[0].schemaId) {
        pendingTextName.current = null;
        if (window.innerWidth < 768) editor.updateOptions({ sidebarOpen: false });
        setTextEdit(request);
        return;
      }
      if (attempt === 3) {
        pendingTextName.current = null;
        setError('เปิดเครื่องมือแก้ข้อความไม่สำเร็จ กรุณาดับเบิลคลิกกล่องข้อความบนกระดาษ');
        return;
      }
      editor.selectSchemas(choice.name, { pageIndex: choice.page, scroll: true });
      if (pendingTextName.current === choice.name) {
        pendingTextTimeout.current = setTimeout(() => select(attempt + 1), [250, 1000, 3750][attempt]);
      }
    };
    select(0);
  }

  function openTextEditor() {
    const editor = designer.current;
    if (!editor || readOnly || busy) return;
    setPreview(false); setError('');
    const selected = selectionAtPointerDown.current ?? editor.getSelectedSchemas();
    selectionAtPointerDown.current = null;
    if (selected.length === 1 && ['text', 'list'].includes(selected[0].type)) {
      const request = textEditRequests.current.get(selected[0].name);
      if (request && request.schema.id === selected[0].schemaId) { setTextEdit(request); return; }
      chooseText({ name: selected[0].name, page: selected[0].pageIndex, label: selected[0].name });
      return;
    }
    setTextChoices(editor.getTemplate().schemas.flatMap((page, index) => page.filter((field) => ['text', 'list'].includes(field.type)).map((field) => {
      let label = field.content ?? '';
      if (field.type === 'list') { try { label = (JSON.parse(label) as string[]).join(' · '); } catch { /* Keep the authored label when editing incomplete list data. */ } }
      return { name: field.name, page: index, label: ticketTextForPdfme(pdfInlineToHtml(label, field.textFormat === 'inline-markdown')).replace(/\s+/g, ' ').trim().slice(0, 100) || String(field.dataKey ?? field.name) };
    })));
  }

  async function showPreview() {
    if (!designer.current || !font.current || busy) return;
    setBusy(true);
    setError('');
    try {
      const data = { document_no: ticketNo, title: ticketNo, content: ticketTextForPdfme(html), ...values };
      const { bytes, images } = await renderPdfmePreview(captureTemplate(), data, font.current, () => mounted.current);
      if (!mounted.current) return;
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }));
      if (previewUrl.current) URL.revokeObjectURL(previewUrl.current);
      previewUrl.current = url;
      setPdfUrl(url);
      setPreviewPages(images);
      setPreview(true);
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'สร้าง PDF ไม่สำเร็จ');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function prepareBackgroundConversion() {
    if (!designer.current || !font.current || busy || readOnly) return;
    const controller = new AbortController(); conversionController.current = controller;
    setBusy(true); setError(''); setConversionProgress('กำลังเปิด PDF พื้นหลัง');
    try {
      const original = pdfmeTemplateSchema.parse(captureTemplate());
      const { convertPdfBackgroundText } = await import('./pdfBackgroundText');
      const result = await convertPdfBackgroundText(original, font.current, { signal: controller.signal, onProgress: (message) => { if (mounted.current) setConversionProgress(message); } });
      if (!mounted.current) return;
      setConversionProgress('กำลังสร้างตัวอย่างแม่แบบที่แก้ไขได้');
      const data = { document_no: ticketNo, title: ticketNo, content: ticketTextForPdfme(html), ...values };
      const { images } = await renderPdfmePreview(result.template, data, font.current, () => mounted.current && !controller.signal.aborted);
      if (mounted.current) setConversionReview({ result, original, images });
    } catch (cause) {
      if (mounted.current && !controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'แปลงข้อความไม่สำเร็จ แม่แบบเดิมยังอยู่ครบ');
    } finally { if (mounted.current) { setBusy(false); setConversionProgress(''); } }
  }

  function downloadTemplate(template: PdfmeTemplate, suffix: string) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${ticketNo}-${suffix}.json`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function applyBackgroundConversion() {
    if (!conversionReview || readOnly) return;
    downloadTemplate(conversionReview.original, 'before-background-edit');
    setBackgroundRestore(conversionReview.original);
    updateTemplate(conversionReview.result.template, 0);
    setConversionReview(null); setPreview(false);
    setNotice('แปลงข้อความจากพื้นหลังแล้ว กด “แก้ไขข้อความ” เพื่อเลือกหัวข้อหรือเนื้อหา ช่องข้อมูลเดิมยังอยู่ครบ ตรวจตัวอย่างแล้วบันทึกและเผยแพร่เวอร์ชัน');
  }

  function restoreBackground() {
    if (!backgroundRestore || busy || readOnly) return;
    updateTemplate(backgroundRestore, 0); setBackgroundRestore(null); setPreview(false); setError('');
    setNotice('คืนแม่แบบก่อนแปลงแล้ว หากต้องการเก็บสถานะนี้ให้กดบันทึก');
  }

  function appendSchema(schema: Schema) {
    const editor = designer.current;
    if (!editor) return;
    const { template, page, name } = insertPdfmeSchema(captureTemplate(), schema, editor.getPageCursor());
    updateTemplate(template, page);
    editor.selectSchemas(name, { pageIndex: page, scroll: true });
    setDirty(true);
    setSaved(false);
  }

  async function addText(listStyle?: 'bullet' | 'ordered') {
    if (!ready || busy || readOnly) return;
    try {
      const plugins = await loadPdfmePlugins();
      const schema = structuredClone(listStyle ? plugins.List.propPanel.defaultSchema : plugins.Text.propPanel.defaultSchema);
      appendSchema({ ...schema, width: 120, height: listStyle ? 25 : 16, content: listStyle ? JSON.stringify(['รายการที่ 1', 'รายการที่ 2']) : 'พิมพ์ข้อความที่นี่', ...(listStyle ? { listStyle } : {}) });
      setNotice('เพิ่มกล่องแล้ว ดับเบิลคลิกเพื่อแก้ข้อความ หรือใช้ปุ่มแก้ไขข้อความและรายการในแถบคุณสมบัติ');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'เพิ่มข้อความไม่สำเร็จ'); }
  }

  async function addImage(file: File) {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const content = await preparePdfmeImage(file);
      if (!mounted.current) return;
      appendSchema({ name: '', type: 'image', readOnly: true, content, width: 45, height: 35, objectFit: 'contain', position: { x: 20, y: 20 } });
      setNotice('เพิ่มรูปภาพแล้ว ลากรูปไปยังตำแหน่งที่ต้องการได้');
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'เพิ่มรูปภาพไม่สำเร็จ');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function addTable() {
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const { Table } = await loadPdfmePlugins();
      if (!mounted.current) return;
      const table = structuredClone(Table.propPanel.defaultSchema);
      table.head = ['รายการ', 'จำนวน', 'หมายเหตุ'];
      table.content = JSON.stringify([['รายการที่ 1', '1', ''], ['รายการที่ 2', '1', '']]);
      table.repeatHead = true;
      table.headStyles.fontName = 'Sarabun';
      table.bodyStyles.fontName = 'Sarabun';
      appendSchema(table);
      setNotice('เพิ่มตารางแล้ว เลือกตารางเพื่อแก้หัวตาราง แถว และคอลัมน์');
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : 'เพิ่มตารางไม่สำเร็จ');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function importTemplate(file: File) {
    setError('');
    try {
      if (file.size > 8_000_000) throw new Error('ไฟล์แม่แบบต้องมีขนาดไม่เกิน 8 MB');
      const parsed = pdfmeTemplateSchema.safeParse(JSON.parse(await file.text()));
      if (!parsed.success) { setError(parsed.error.issues.map((issue) => issue.message).join(', ')); return; }
      updateTemplate(parsed.data);
      setDirty(true); setSaved(false); setNotice('นำเข้าแม่แบบแล้ว กรุณาบันทึกเพื่อเก็บไว้ในระบบ');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'นำเข้าแม่แบบไม่สำเร็จ'); }
  }

  async function importBackground(file: File) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      if (file.size > 4_000_000) throw new Error('PDF พื้นหลังต้องมีขนาดไม่เกิน 4 MB');
      const { PDFDocument, PDFName } = await import('pdf-lib');
      const pdf = await PDFDocument.load(await file.arrayBuffer());
      if (pdf.getPageCount() > 20) throw new Error('PDF พื้นหลังต้องมีไม่เกิน 20 หน้า');
      const pageSizes = pdf.getPages().map((page) => { page.node.delete(PDFName.of('Annots')); return { width: page.getWidth() * 25.4 / 72, height: page.getHeight() * 25.4 / 72 }; });
      pdf.catalog.delete(PDFName.of('OpenAction')); pdf.catalog.delete(PDFName.of('AA')); pdf.catalog.delete(PDFName.of('Names'));
      const basePdf = await pdf.saveAsBase64({ dataUri: true });
      const template = { basePdf, schemas: pageSizes.map(() => []), pageSizes };
      const parsed = pdfmeTemplateSchema.parse(template);
      if (!mounted.current) return;
      updateTemplate(parsed);
      setDirty(true); setSaved(false); setNotice('นำเข้า PDF พื้นหลังแล้ว เพิ่มช่องข้อมูลทับตำแหน่งที่ต้องการได้');
    } catch (cause) { if (mounted.current) setError(cause instanceof Error ? cause.message : 'นำเข้า PDF ไม่สำเร็จ'); }
    finally { if (mounted.current) setBusy(false); }
  }

  function exportTemplate() {
    if (!designer.current) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(captureTemplate(), null, 2)], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = `${ticketNo}-template.json`; anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function changePaper(width: number, height: number) {
    const editor = designer.current; if (!editor) return;
    const template = captureTemplate();
    if (typeof template.basePdf !== 'object' || !('width' in template.basePdf)) { setError('PDF พื้นหลังใช้ขนาดหน้าจากไฟล์ต้นฉบับ'); return; }
    const x = width / template.basePdf.width; const y = height / template.basePdf.height;
    updateTemplate({ ...template, basePdf: { ...template.basePdf, width, height }, schemas: template.schemas.map((page) => page.map((field) => ({ ...field, position: { x: field.position.x * x, y: field.position.y * y }, width: field.width * x, height: field.height * y }))) }, editor.getPageCursor());
    setDirty(true); setSaved(false); setNotice('เปลี่ยนกระดาษแล้ว กรุณาดูตัวอย่าง PDF เพื่อตรวจการจัดหน้า');
  }

  function changeMargin() {
    const editor = designer.current; if (!editor) return;
    const template = captureTemplate();
    if (typeof template.basePdf !== 'object' || !('width' in template.basePdf)) { setError('PDF พื้นหลังใช้ระยะขอบจากไฟล์ต้นฉบับ'); return; }
    updateTemplate({ ...template, basePdf: { ...template.basePdf, padding: [margin, margin, margin, margin] } }, editor.getPageCursor());
    setDirty(true); setSaved(false); setNotice('ปรับระยะขอบแล้ว ตรวจตำแหน่งกล่องข้อความและตัวอย่าง PDF');
  }

  async function addBinding() {
    try {
      const type = fieldTypes?.[binding];
      let schema: Schema = { name: '', type: 'text', content: binding, width: 100, height: 12, fontName: 'Sarabun', fontSize: 16, overflow: 'expand', position: { x: 15, y: 15 }, dataKey: binding, readOnly: false };
      if (type === 'image') schema = { ...schema, type: 'image', content: '', width: 45, height: 35, objectFit: 'contain' };
      if (type === 'checkbox') schema = { ...schema, type: 'checkbox', content: 'false', width: 6, height: 6 };
      if (type === 'table') {
        const { Table } = await loadPdfmePlugins();
        const table = structuredClone(Table.propPanel.defaultSchema);
        table.headStyles.fontName = 'Sarabun'; table.bodyStyles.fontName = 'Sarabun';
        if (fieldOptions?.[binding]?.length) { table.head = fieldOptions[binding]; table.headWidthPercentages = table.head.map(() => 100 / table.head.length); }
        schema = { ...table, dataKey: binding, readOnly: false };
      }
      appendSchema(schema);
      setNotice(`เพิ่มช่องข้อมูล ${binding} แล้ว`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'เพิ่มช่องข้อมูลไม่สำเร็จ'); }
  }

  async function saveTemplate() {
    if (!designer.current || !onSave || readOnly || busy) return;
    setBusy(true);
    setError('');
    try {
      const parsed = pdfmeTemplateSchema.safeParse(captureTemplate());
      if (!parsed.success) { setError(parsed.error.issues.map((issue) => issue.message).join(', ')); return; }
      await onSave(parsed.data);
      if (mounted.current) { setSaved(true); setDirty(false); }
    } catch (cause) {
      if (mounted.current && !inline) setError(cause instanceof Error ? cause.message : 'บันทึกแม่แบบไม่สำเร็จ');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  saveAction.current = saveTemplate;
  const actions = <div className="flex flex-wrap gap-2">
      <Button variant={!preview ? 'primary' : 'outline'} aria-pressed={!preview} disabled={!ready || busy} onClick={returnToDesign}>{readOnly ? 'ดูรูปแบบ' : 'ออกแบบ'}</Button>
      {!readOnly && <Button variant="outline" disabled={!ready || busy} onPointerDownCapture={() => { selectionAtPointerDown.current = designer.current?.getSelectedSchemas() ?? []; }} onClick={openTextEditor}>แก้ไขข้อความ</Button>}
      <Button variant={preview ? 'primary' : 'outline'} aria-pressed={preview} disabled={!ready || busy} isLoading={busy} onClick={() => void showPreview()}>ดูตัวอย่าง PDF</Button>
      {onSave && !readOnly && <Button disabled={!ready || busy} onClick={() => void saveTemplate()}>บันทึกรูปแบบ PDF</Button>}
      {preview && pdfUrl && <a href={pdfUrl} download={`${ticketNo}-preview.pdf`} className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold">ดาวน์โหลด PDF ตัวอย่าง</a>}
    </div>;
  const content = <>
    <p className="mb-3 rounded-lg bg-primary-50 p-3 text-sm text-primary-900">{readOnly ? 'ดูได้อย่างเดียว เลือก “ดูตัวอย่าง PDF” เพื่ออ่านเอกสารทุกหน้า' : onSave ? 'ลากวางเพื่อจัดหน้า ดับเบิลคลิกข้อความเพื่อแก้ย่อหน้า ตัวหนา ตัวเอียง และรายการ บันทึกแล้วเผยแพร่เวอร์ชันเพื่อใช้กับเอกสารใหม่' : 'พื้นที่ออกแบบสำเนา PDF การแก้ไขในหน้านี้ไม่เปลี่ยนแม่แบบหลัก'}</p>
    {!readOnly && !preview && hasPdfBackground && <div className={`mb-3 rounded-lg border p-3 text-sm ${convertedBackground ? 'border-emerald-300 bg-emerald-50 text-emerald-950' : 'border-amber-300 bg-amber-50 text-amber-950'}`} role="note">
      <p>{convertedBackground ? 'แยกข้อความจากพื้นหลังแล้ว ใช้ “แก้ไขข้อความ” เลือกหัวข้อหรือเนื้อหาได้ โลโก้และเส้นกรอบยังเป็นกราฟิกพื้นหลัง' : 'เอกสารนี้ใช้ PDF เป็นพื้นหลัง ข้อความเดิมในไฟล์ยังไม่ใช่กล่องข้อความ กดแปลงเพื่อแก้หัวข้อและเนื้อหาในระบบ โดยคงช่องข้อมูลที่วางไว้'}</p>
      {!readOnly && !convertedBackground && <Button size="sm" className="mt-2" disabled={!ready || busy} isLoading={busy && Boolean(conversionProgress)} onClick={() => void prepareBackgroundConversion()}>แปลงพื้นหลังให้แก้ข้อความได้</Button>}
      {!readOnly && backgroundRestore && <Button size="sm" className="mt-2" variant="outline" disabled={busy} onClick={restoreBackground}>คืนแม่แบบก่อนแปลง</Button>}
    </div>}
    {conversionProgress && <p role="status" className="mb-3 text-sm text-ink-secondary">{conversionProgress}</p>}
    {!preview && !readOnly && <div className="mb-3 flex flex-wrap items-center gap-2">
      <Button variant="outline" disabled={!ready || busy} onClick={() => void addText()}>เพิ่มข้อความ</Button>
      <Button variant="outline" disabled={!ready || busy} onClick={() => void addText('bullet')}>เพิ่มรายการ</Button>
      <Button variant="outline" disabled={!ready || busy} onClick={() => imageInput.current?.click()}>เพิ่มรูปภาพ</Button>
      <input ref={imageInput} type="file" accept="image/png,image/jpeg" aria-label="เลือกรูปภาพสำหรับแบบฟอร์ม" className="sr-only" tabIndex={-1} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void addImage(file);
      }} />
      <Button variant="outline" disabled={!ready || busy} onClick={() => void addTable()}>เพิ่มตาราง</Button>
      <details className="max-w-full rounded-lg border px-3 py-2 text-sm">
        <summary className="cursor-pointer font-semibold">นำเข้า / ส่งออก / กระดาษ</summary>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button variant="outline" disabled={!ready || busy} onClick={() => templateInput.current?.click()}>นำเข้าแม่แบบ JSON</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={exportTemplate}>ส่งออกแม่แบบ JSON</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => backgroundInput.current?.click()}>ใช้ PDF เป็นพื้นหลัง</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => changePaper(210, 297)}>A4 แนวตั้ง</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => changePaper(297, 210)}>A4 แนวนอน</Button>
          <Button variant="outline" disabled={!ready || busy} onClick={() => changePaper(215.9, 279.4)}>Letter แนวตั้ง</Button>
          <label className="flex items-center gap-2">ระยะขอบ (มม.) <input type="number" aria-label="ระยะขอบกระดาษ PDF" min={0} max={50} value={margin} className="w-20 rounded border bg-surface p-2" onChange={(event) => setMargin(Math.max(0, Math.min(50, Number(event.target.value))))} /></label><Button variant="outline" disabled={!ready || busy} onClick={changeMargin}>ใช้ระยะขอบ</Button>
        </div>
        <p className="mt-2 text-xs text-ink-secondary">นำเข้า PDF เพื่อวางช่องข้อมูลทับเอกสารเดิม การนำเข้าจะแทนที่งานออกแบบในหน้านี้</p>
      </details>
      <input ref={templateInput} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-label="นำเข้าแม่แบบ JSON" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importTemplate(file); }} />
      <input ref={backgroundInput} type="file" accept="application/pdf,.pdf" className="sr-only" tabIndex={-1} aria-label="เลือก PDF พื้นหลัง" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) void importBackground(file); }} />
      <span className="text-xs text-ink-secondary">PNG / JPEG ไม่เกิน 10 MB · เพิ่มในพื้นที่ว่างหรือหน้าใหม่ แล้วลากปรับตำแหน่งได้</span>
    </div>}
    {!preview && !readOnly && <div className="mb-3 flex flex-wrap items-center gap-2">
      <select aria-label="ช่องข้อมูลที่ต้องการผูก" value={binding} onChange={(event) => setBinding(event.target.value)} className="min-h-11 max-w-full rounded-lg border bg-surface px-3 text-sm text-ink">
        {[...new Set(['document_no', 'title', 'content', 'source_code', 'record_title', 'status', 'source_module', 'snapshot_hash', ...(fieldNames ?? [])])].map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
      <Button variant="outline" disabled={!ready || busy} onClick={() => void addBinding()}>เพิ่มช่องจากข้อมูล</Button>
      <span className="text-xs text-ink-secondary">ใช้แถบซ้ายเพิ่มลายเซ็น ช่องเลือก เส้น รูปทรง และ QR ได้</span>
    </div>}
    {notice && <p role="status" className="mb-3 text-sm text-emerald-700">{notice}</p>}
    {onSave && !preview && !readOnly && <details className="mb-3 rounded-lg border p-2 text-sm"><summary className="cursor-pointer font-semibold">รายการช่องข้อมูลและวิธีผูก</summary><p className="mt-2">แทรกตัวแปรฟิลด์จากหน้าต่างแก้ข้อความ หรือใช้ปุ่มเพิ่มช่องจากข้อมูล: <code>{['document_no', 'title', 'content', ...(fieldNames ?? [])].join(', ')}</code></p></details>}
    {saved && <p role="status" className="mb-3 text-sm text-emerald-700">บันทึกรูปแบบ PDF แล้ว</p>}
    {error && <p role="alert" className="mb-3 text-sm text-rose-600">{error}</p>}
    {!ready && !error && <p role="status">กำลังโหลด pdfme และฟอนต์ภาษาไทย…</p>}
    <div className="max-w-full overflow-auto">
      <div ref={container} className={preview ? 'hidden' : ''} style={{ height: '65vh', minHeight: 420 }} data-testid="pdfme-designer" />
    </div>
    {preview && <div aria-label="ตัวอย่าง PDF จาก pdfme" className="h-[65vh] space-y-3 overflow-auto bg-surface-header p-2">
      {previewPages.map((src, index) => <img key={index} src={src} alt={`ตัวอย่าง PDF จาก pdfme หน้า ${index + 1}`} className="mx-auto h-auto w-full max-w-[794px] border bg-surface" />)}
    </div>}
    {textEdit && <PdfTextEditor request={textEdit} fieldNames={[...new Set(['document_no', 'title', 'content', ...(fieldNames ?? [])])]} onClose={() => setTextEdit(null)} />}
    {conversionReview && <Modal title="ตรวจแม่แบบที่แก้ข้อความได้" description="ดูตัวอย่างก่อนนำมาใช้ในพื้นที่ออกแบบ" size="xl" onClose={() => setConversionReview(null)} footer={<><Button variant="ghost" onClick={() => setConversionReview(null)}>ยกเลิก</Button><Button onClick={applyBackgroundConversion}>ใช้แม่แบบที่แก้ข้อความได้</Button></>}>
      <div className="space-y-3 p-4">
        <p className="text-sm">แยกได้ {conversionReview.result.textCount} กล่องข้อความ · เก็บองค์ประกอบเดิม {conversionReview.result.preservedFieldCount} รายการ · {conversionReview.result.pageCount} หน้า</p>
        <p className="text-sm text-ink-secondary">ข้อความใช้ฟอนต์ Sarabun และสีดำเป็นค่าเริ่มต้น ตรวจตำแหน่งและคำสะกดก่อนใช้ โลโก้และเส้นกรอบเก็บเป็นกราฟิกเดิม ระบบจะดาวน์โหลดไฟล์สำรองแม่แบบเดิมเมื่อกดใช้ และยังไม่บันทึกลงระบบจนกดบันทึก</p>
        <div className="max-h-[55vh] space-y-3 overflow-auto rounded-lg bg-surface-header p-2">{conversionReview.images.map((src, index) => <img key={index} src={src} alt={`แม่แบบที่แปลงแล้ว หน้า ${index + 1}`} className="mx-auto h-auto w-full max-w-[794px] border bg-white" />)}</div>
      </div>
    </Modal>}
    {textChoices && <Modal title="เลือกข้อความที่ต้องการแก้ไข" description="เลือกกล่องข้อความหรือรายการในแม่แบบเพื่อเปิดเครื่องมือแก้ไข" size="md" onClose={() => setTextChoices(null)}>
      <div className="space-y-2 p-4">
        {hasPdfBackground && !convertedBackground && <p className="text-sm text-ink-secondary">รายการนี้แสดงเฉพาะกล่องที่แก้ไขได้ ข้อความเดิมใน PDF พื้นหลังไม่อยู่ในรายการ กด “แปลงพื้นหลังให้แก้ข้อความได้” เพื่อแยกข้อความก่อน</p>}
        {textChoices.length ? <ul className="max-h-[55vh] space-y-2 overflow-auto">{textChoices.map((choice) => <li key={choice.name}><button type="button" aria-label={`แก้ไข ${choice.label} หน้า ${choice.page + 1}`} className="w-full rounded-lg border border-hairline-control bg-surface p-3 text-left text-sm hover:bg-surface-header focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500" onClick={() => chooseText(choice)}><span className="block font-semibold">{choice.label}</span><span className="mt-1 block text-xs text-ink-secondary">หน้า {choice.page + 1}</span></button></li>)}</ul>
          : <><p>ยังไม่มีกล่องข้อความที่แก้ไขได้บนแม่แบบนี้</p><Button onClick={() => { setTextChoices(null); void addText(); }}>เพิ่มข้อความใหม่</Button></>}
      </div>
    </Modal>}
  </>;
  return inline ? <section aria-label={readOnly ? 'ดูเอกสาร PDF' : 'ออกแบบเอกสาร PDF'} className="min-w-0 rounded-xl border border-hairline bg-surface p-3"><div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="font-bold">{readOnly ? 'รูปแบบเอกสาร PDF' : 'จัดวางและแก้ไขเอกสาร PDF'}</h2>{actions}</div>{content}</section>
    : <Modal title={`${onSave ? 'แม่แบบ pdfme' : 'ทดลอง pdfme'} · ${ticketNo}`} size="xl" onClose={onClose ?? (() => undefined)} contentPadding="compact" isDirty={Boolean(onSave && dirty)} closeDisabled={busy} description="จัดรูปแบบและสร้าง PDF จากข้อมูลแบบฟอร์ม" footer={actions}>{content}</Modal>;
}
