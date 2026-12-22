import { fetchDocument } from '../forms/fetchDocument';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, CircleDot, Clock3, Download, Loader2, MinusCircle, PenLine, Printer, RotateCcw, Save, X } from 'lucide-react';
import { lazy, Suspense, useCallback, useMemo, useState, type FocusEvent, type MouseEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmModal } from '../../components/ui/Modal';
import { useAuth } from '../../stores/authContext';
import { WordLikeEditor } from '../forms/WordLikeEditor';
import { ApiError, apiFetch, showToast } from '../../services/apiClient';
import type { TicketFormDocument, TicketFormFlowState } from '../../types/tickets';
import { exportHtmlAsWord, sanitizeFormHtml } from '../../utils/formHtml';
import { TicketSheets } from './TicketSheets';
import { TICKET_REFERENCE_FORM_CSS } from '@itlife/shared';
import { getTicketReturnTo } from './ticketNavigation';

const PdfmeTicketTrial = lazy(() => import('../forms/PdfmeTicketTrial'));
const PdfDocumentPreview = lazy(() => import('../forms/PdfDocumentPreview'));

const flowAppearance: Record<TicketFormFlowState, { icon: typeof CheckCircle2; className: string; label: string }> = {
  complete: { icon: CheckCircle2, className: 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200', label: 'เสร็จแล้ว' },
  current: { icon: CircleDot, className: 'border-primary-300 bg-primary-50 text-primary-800 ring-2 ring-primary-200 dark:border-primary-700 dark:bg-primary-950/40 dark:text-primary-200 dark:ring-primary-900', label: 'กำลังดำเนินการ' },
  pending: { icon: Clock3, className: 'border-hairline bg-surface text-ink-secondary dark:border-hairline dark:bg-surface dark:text-ink-muted', label: 'รอดำเนินการ' },
  not_required: { icon: MinusCircle, className: 'border-hairline bg-surface-header text-ink-muted dark:border-hairline dark:bg-surface-page/50 dark:text-ink-secondary', label: 'ไม่ใช้ในงานนี้' },
};

function checkedGlyphIndices(html: string): number[] {
  const indices: number[] = [];
  let index = 0;
  html.replace(/[☐☑]/g, (glyph) => {
    if (glyph === '☑') indices.push(index);
    index += 1;
    return glyph;
  });
  return indices;
}

function renderTicketFormFields(html: string, checkedItems: number[], textValues: Record<string, string>, editable: boolean): string {
  if (typeof DOMParser === 'undefined') return html;
  const documentNode = new DOMParser().parseFromString(html, 'text/html');
  const checked = new Set(checkedItems);
  let checkIndex = 0;
  let textIndex = 0;
  const walker = documentNode.createTreeWalker(documentNode.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);

  textNodes.forEach((textNode) => {
    const value = textNode.nodeValue ?? '';
    if (!/[☐☑—]/.test(value)) return;
    const fragment = documentNode.createDocumentFragment();
    value.split(/([☐☑—])/g).forEach((part) => {
      if (!part) return;
      if (part === '☐' || part === '☑') {
        const currentIndex = checkIndex;
        checkIndex += 1;
        const isChecked = checked.has(currentIndex);
        const element = documentNode.createElement(editable ? 'button' : 'span');
        element.className = `ticket-form-checkbox${editable ? '' : ' ticket-form-checkbox-readonly'}`;
        element.textContent = isChecked ? '☑' : '☐';
        if (editable) {
          element.setAttribute('type', 'button');
          element.setAttribute('role', 'checkbox');
          element.setAttribute('aria-checked', String(isChecked));
          element.setAttribute('aria-label', `${isChecked ? 'ยกเลิกเครื่องหมาย' : 'ทำเครื่องหมาย'} รายการที่ ${currentIndex + 1}`);
          element.dataset.ticketCheckIndex = String(currentIndex);
        } else {
          element.setAttribute('aria-hidden', 'true');
        }
        fragment.append(element);
        return;
      }
      if (part === '—') {
        const currentIndex = textIndex;
        textIndex += 1;
        const element = documentNode.createElement('span');
        element.className = `ticket-form-text-field${editable ? '' : ' ticket-form-text-field-readonly'}`;
        element.textContent = textValues[String(currentIndex)] || '—';
        if (editable) {
          element.contentEditable = 'true';
          element.setAttribute('role', 'textbox');
          element.setAttribute('aria-label', `กรอกข้อความช่องที่ ${currentIndex + 1}`);
          element.setAttribute('spellcheck', 'true');
          element.dataset.ticketTextIndex = String(currentIndex);
        }
        fragment.append(element);
        return;
      }
      fragment.append(documentNode.createTextNode(part));
    });
    textNode.replaceWith(fragment);
  });
  return documentNode.body.innerHTML;
}

/**
 * ความสูงที่ block หนึ่งกินบนกระดาษ = กรอบของตัวเอง + ระยะขอบบนล่าง
 *
 * getBoundingClientRect ไม่นับ margin ทำให้หน้าแรกเคยล้นออกนอก A4 ไป 56px เพราะระยะห่าง
 * ระหว่างหัวข้อกับย่อหน้าหายไปจากการคำนวณทั้งหมด (พบตอนวัดจริงในเบราว์เซอร์)
 *
 * margin ของ block ที่ติดกันจะยุบรวมกันจริง ๆ บนหน้ากระดาษ การบวกตรง ๆ แบบนี้จึงนับเกินเล็กน้อย
 * ซึ่งเป็นทิศทางที่ปลอดภัย — หน้าอาจว่างกว่าที่ควรนิดหน่อย แต่ไม่มีทางล้นออกนอกกระดาษ
 */
type FormMode = 'view' | 'edit';

export function TicketFormPage() {
  const { id } = useParams<{ id: string }>();
  const location = useLocation();
  const returnTo = getTicketReturnTo(location.state);
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  /**
   * เครื่องหมายและข้อความที่ผู้ใช้เพิ่งแก้ เก็บคู่กับ documentKey แทนที่จะ sync ผ่าน useEffect
   * ค่าเริ่มต้นจึงมาจากเอกสารตั้งแต่ render แรก ไม่มีจังหวะที่ช่องติ๊กกะพริบเป็นว่างก่อนแล้วค่อยเติม
   * และเมื่อเปลี่ยนไปเอกสารคนละฉบับ ค่าที่ค้างอยู่จะถูกทิ้งเองโดยไม่ต้องล้างด้วยมือ
   */
  const [edits, setEdits] = useState<{ key: string; indices: number[]; textValues: Record<string, string> } | null>(null);
  const [saveError, setSaveError] = useState('');
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [showPdfmeTrial, setShowPdfmeTrial] = useState(false);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [mode, setMode] = useState<FormMode>('view');
  const [draftHtml, setDraftHtml] = useState('');


  const formQuery = useQuery({
    queryKey: ['tickets', id, 'form-document'],
    queryFn: () => apiFetch<TicketFormDocument>(`/api/v1/tickets/${id}/form-document`),
    enabled: Boolean(id),
  });
  const formDocument = formQuery.data;
  const documentKey = formDocument ? `${formDocument.ticketId}:${formDocument.template.id}:${formDocument.template.version}` : '';
  const safeContentHtml = useMemo(() => sanitizeFormHtml(formDocument?.contentHtml ?? ''), [formDocument?.contentHtml]);

  const activeEdits = edits?.key === documentKey ? edits : null;
  /**
   * ต้อง memo ไว้ทั้งคู่ ไม่ใช่คำนวณสด ๆ ทุก render — ค่า fallback เป็น object/array ที่สร้างใหม่
   * ทุกครั้ง ซึ่งจะทำให้ interactiveFormHtml เปลี่ยน identity ทุก render แล้วสั่งจัดหน้าใหม่ไม่จบ
   */
  const checkedItems = useMemo(
    () => activeEdits?.indices ?? formDocument?.checkmarks ?? checkedGlyphIndices(safeContentHtml),
    [activeEdits, formDocument?.checkmarks, safeContentHtml],
  );
  const textValues = useMemo(
    () => activeEdits?.textValues ?? formDocument?.textValues ?? {},
    [activeEdits, formDocument?.textValues],
  );

  const saveFormState = useMutation({
    mutationFn: (state: { indices: number[]; textValues: Record<string, string> }) => apiFetch<{ indices: number[]; textValues: Record<string, string> }>(`/api/v1/tickets/${id}/form-checkmarks`, {
      method: 'PATCH',
      body: JSON.stringify({
        templateId: formDocument!.template.id,
        templateVersion: formDocument!.template.version,
        indices: state.indices,
        textValues: state.textValues,
      }),
    }),
    scope: { id: `ticket-form-checkmarks-${id ?? ''}` },
    onSuccess: () => setSaveError(''),
    onError: (error) => setSaveError(error instanceof ApiError && error.code === 'TICKET_FORM_CHECKMARKS_UPDATE_FAILED'
      ? 'ฐานข้อมูลยังไม่พร้อมบันทึกแบบฟอร์ม กรุณาใช้ migration ล่าสุดแล้วลองอีกครั้ง'
      : 'แสดงข้อมูลแล้ว แต่บันทึกแบบฟอร์มไม่สำเร็จ กรุณาลองอีกครั้ง'),
  });

  const saveContent = useMutation({
    mutationFn: (contentHtml: string) => apiFetch<{ contentHtml: string; isCustomized: boolean }>(`/api/v1/tickets/${id}/form-content`, {
      method: 'PATCH',
      body: JSON.stringify({ contentHtml }),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['tickets', id, 'form-document'] });
      setMode('view');
      showToast('success', 'บันทึกแบบฟอร์มของ Ticket ใบนี้แล้ว');
    },
  });

  const resetContent = useMutation({
    mutationFn: () => apiFetch<{ isCustomized: boolean }>(`/api/v1/tickets/${id}/form-content`, { method: 'DELETE' }),
    onSuccess: async () => {
      setShowResetConfirm(false);
      await queryClient.invalidateQueries({ queryKey: ['tickets', id, 'form-document'] });
      setMode('view');
      showToast('success', 'คืนแบบฟอร์มกลับไปใช้แม่แบบแล้ว');
    },
  });

  const interactiveFormHtml = useMemo(
    () => renderTicketFormFields(safeContentHtml, checkedItems, textValues, Boolean(formDocument?.canEditCheckmarks)),
    [checkedItems, formDocument?.canEditCheckmarks, safeContentHtml, textValues],
  );

  const exportDocument = useMutation({
    mutationFn: async (format: 'word' | 'print') => {
      if (formDocument?.canEditCheckmarks) await saveFormState.mutateAsync({ indices: checkedItems, textValues });
      if (format === 'word') exportHtmlAsWord(interactiveFormHtml, `${formDocument!.ticketNo}-form`);
      else if (formDocument?.pageSettings?.pdfmeTemplate) setShowPdfPreview(true);
      else {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        window.print();
      }
    },
  });



  const startEditing = useCallback(() => {
    setDraftHtml(safeContentHtml);
    setMode('edit');
  }, [safeContentHtml]);

  function toggleCheckmark(event: MouseEvent<HTMLElement>) {
    if (!formDocument?.canEditCheckmarks) return;
    const button = (event.target as HTMLElement).closest<HTMLElement>('[data-ticket-check-index]');
    if (!button) return;
    const index = Number(button.dataset.ticketCheckIndex);
    if (!Number.isInteger(index)) return;
    const next = checkedItems.includes(index)
      ? checkedItems.filter((item) => item !== index)
      : [...checkedItems, index].sort((left, right) => left - right);
    setEdits({ key: documentKey, indices: next, textValues });
    setSaveError('');
    saveFormState.mutate({ indices: next, textValues });
  }

  function selectBlankText(event: FocusEvent<HTMLElement>) {
    const field = (event.target as HTMLElement).closest<HTMLElement>('[data-ticket-text-index]');
    if (!field || field.textContent !== '—') return;
    const range = window.document.createRange();
    range.selectNodeContents(field);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  function saveTextField(event: FocusEvent<HTMLElement>) {
    if (!formDocument?.canEditCheckmarks) return;
    const field = (event.target as HTMLElement).closest<HTMLElement>('[data-ticket-text-index]');
    if (!field) return;
    const index = field.dataset.ticketTextIndex;
    if (index === undefined) return;
    const value = (field.textContent ?? '').trim().replace(/^—$/, '');
    const next = { ...textValues };
    if (value) next[index] = value;
    else delete next[index];
    setEdits({ key: documentKey, indices: checkedItems, textValues: next });
    setSaveError('');
    saveFormState.mutate({ indices: checkedItems, textValues: next });
  }

  if (formQuery.isLoading) return <div className="flex justify-center py-24" role="status"><Loader2 className="h-8 w-8 animate-spin text-primary-600" /></div>;
  if (!formDocument) return <p className="py-20 text-center text-sm text-ink-secondary">ไม่พบแบบฟอร์ม Ticket นี้ หรือท่านไม่มีสิทธิ์เข้าถึง</p>;

  const isBusy = saveContent.isPending || resetContent.isPending;
  const canOpenFormStudio = hasPermission('form.view');

  return <div className="ticket-form-screen space-y-4">
    <style>{TICKET_REFERENCE_FORM_CSS}</style>
    <div className="ticket-form-actions flex flex-wrap items-center justify-between gap-3">
      <Link to={`/tickets/${formDocument.ticketId}`} state={{ ticketReturnTo: returnTo }} className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-primary-700 hover:underline dark:text-primary-300"><ArrowLeft className="h-4 w-4" />กลับไป Ticket</Link>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="secondary">{formDocument.ticketStatus}</Badge>
        {formDocument.isCustomized && <Badge variant="warning">แก้ไขเฉพาะใบนี้</Badge>}
        {mode === 'view' ? <>
          {!formDocument.pageSettings?.pdfmeTemplate && <Button variant="outline" onClick={() => setShowPdfmeTrial(true)}>ทดลอง pdfme</Button>}
          {formDocument.pageSettings?.pdfmeTemplate && <Button variant="outline" disabled={saveFormState.isPending} onClick={() => setShowPdfPreview(true)}>ดูเอกสาร PDF</Button>}
          {formDocument.canEditContent && <Button variant="outline" onClick={startEditing}><PenLine className="h-4 w-4" />แก้ไขและจัดรูป</Button>}
          <Button variant="outline" disabled={saveFormState.isPending || exportDocument.isPending} onClick={() => exportDocument.mutate('word')}><Download className="h-4 w-4" />ดาวน์โหลด Word</Button><Button disabled={saveFormState.isPending || exportDocument.isPending} onClick={() => exportDocument.mutate('print')}><Printer className="h-4 w-4" />พิมพ์ / บันทึก PDF</Button>
        </> : <>
          <Button variant="ghost" onClick={() => setMode('view')} disabled={isBusy}><X className="h-4 w-4" />ยกเลิก</Button>
          {formDocument.isCustomized && <Button variant="outline" onClick={() => resetContent.mutate()} isLoading={resetContent.isPending} disabled={isBusy}><RotateCcw className="h-4 w-4" />คืนค่าจากแม่แบบ</Button>}
          <Button onClick={() => saveContent.mutate(sanitizeFormHtml(draftHtml))} isLoading={saveContent.isPending} disabled={isBusy}><Save className="h-4 w-4" />บันทึกแบบฟอร์ม</Button>
        </>}
      </div>
    </div>

    {showPdfmeTrial && <Suspense fallback={<p role="status">กำลังโหลดหน้าทดลอง pdfme…</p>}><PdfmeTicketTrial ticketNo={formDocument.ticketNo} html={interactiveFormHtml} initialTemplate={formDocument.pageSettings?.pdfmeTemplate ?? undefined} onClose={() => setShowPdfmeTrial(false)} /></Suspense>}
    {showPdfPreview && <Suspense fallback={<p role="status">กำลังโหลดเอกสาร PDF…</p>}><PdfDocumentPreview title={`เอกสาร PDF · ${formDocument.ticketNo}`} onClose={() => setShowPdfPreview(false)} load={async () => {
      if (formDocument.canEditCheckmarks) await saveFormState.mutateAsync({ indices: checkedItems, textValues });
      return fetchDocument(`/api/v1/tickets/${id}/form-document/pdf`, { method: 'POST' }, { silent: true });
    }} /></Suspense>}

    <div className={`ticket-form-actions rounded-lg border p-3 text-sm ${formDocument.isCustomized ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200' : 'border-primary-200 bg-primary-50 text-primary-900 dark:border-primary-800 dark:bg-primary-950 dark:text-primary-200'}`}>
      <p className="font-semibold">{formDocument.isCustomized ? 'เอกสารเฉพาะใบ — ไม่อัปเดตตาม Ticket' : 'รายงานเชื่อมกับข้อมูล Ticket อัตโนมัติ'}</p>
      <p className="mt-1 text-xs">{formDocument.isCustomized ? 'ข้อมูล Ticket ที่เปลี่ยนภายหลังจะไม่ปรากฏในเอกสารนี้ คืนค่าจากแม่แบบเพื่อใช้ข้อมูลล่าสุด โดยเนื้อหาที่จัดรูปเองจะถูกแทนที่' : 'แก้ข้อมูลผู้แจ้ง ปัญหา และผลการซ่อมที่ Ticket เพื่อใช้ข้อมูลเดียวกันในรายงาน'}</p>
      {mode === 'view' && formDocument.isCustomized && formDocument.canEditContent && <Button className="mt-2" size="sm" variant="outline" disabled={isBusy} onClick={() => setShowResetConfirm(true)}>ใช้ข้อมูล Ticket ล่าสุด</Button>}
    </div>
    {showResetConfirm && <ConfirmModal
      title="ใช้ข้อมูล Ticket ล่าสุด"
      description="แทนที่เอกสารที่จัดรูปเองด้วยข้อมูล Ticket ล่าสุด? เนื้อหาที่จัดรูปเองจะถูกแทนที่"
      confirmLabel="แทนที่เอกสาร"
      isPending={resetContent.isPending}
      onClose={() => setShowResetConfirm(false)}
      onConfirm={() => resetContent.mutate()}
    >{resetContent.isError && <p role="alert" className="text-sm text-rose-600">คืนค่าเอกสารไม่สำเร็จ กรุณาลองอีกครั้ง</p>}</ConfirmModal>}

    <section className="ticket-form-actions rounded-xl border border-hairline bg-surface p-4 shadow-sm dark:border-hairline dark:bg-surface" aria-label="ขั้นตอนแบบฟอร์ม Ticket">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-sm font-extrabold text-ink dark:text-white">Flow ตามส่วนของแบบฟอร์ม</p>
          {/* แม่แบบอยู่ที่ Form Studio ที่เดียว การแก้ที่นี่มีผลเฉพาะ Ticket ใบนี้ ลิงก์นี้จึงพาไปแก้ที่ต้นทาง */}
          <p className="mt-1 text-xs text-ink-secondary">
            {canOpenFormStudio
              ? <Link to={`/forms?template=${formDocument.template.id}`} className="font-semibold text-primary-700 hover:underline dark:text-primary-300">{formDocument.template.code} · {formDocument.template.name} · v{formDocument.template.version}</Link>
              : <span>{formDocument.template.code} · {formDocument.template.name} · v{formDocument.template.version}</span>}
            <span className="ml-1">· แม่แบบหลักอยู่ใน Form Studio</span>
          </p>
        </div>
        {formDocument.issueForm && (canOpenFormStudio
          ? <Link to={`/forms?issue=${formDocument.issueForm.id}`} title="เปิดแบบฟอร์มงานใบนี้ใน Form Studio"><Badge variant="info">{formDocument.issueForm.formNo}</Badge></Link>
          : <Badge variant="info">{formDocument.issueForm.formNo}</Badge>)}
      </div>
      <ol className="mt-4 grid gap-2 md:grid-cols-5">
        {formDocument.flow.map((step) => {
          const appearance = flowAppearance[step.state];
          const Icon = appearance.icon;
          return <li key={step.section} className={`rounded-lg border p-3 ${appearance.className}`} aria-current={step.state === 'current' ? 'step' : undefined}>
            <div className="flex items-center gap-2"><Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="text-xs font-bold">ส่วนที่ {step.section}</span></div>
            <p className="mt-2 text-xs font-extrabold">{step.title}</p>
            <p className="mt-1 text-[11px] leading-4 opacity-80">{step.detail}</p>
            <span className="sr-only">{appearance.label}</span>
          </li>;
        })}
      </ol>
      {mode === 'view' && formDocument.canEditCheckmarks && <p className="mt-3 text-xs text-ink-secondary">คลิกช่อง ☐ เพื่อทำเครื่องหมาย หรือคลิกขีด — เพื่อพิมพ์ข้อความ ระบบจะบันทึกกับ Ticket ใบนี้</p>}
      {mode === 'edit' && <p className="mt-3 text-xs text-amber-700 dark:text-amber-300">
        แก้ไขได้ทั้งข้อความ ตาราง และรูปภาพ ใช้ปุ่มกรรไกรบนแถบเครื่องมือเพื่อสั่งขึ้นหน้ากระดาษใหม่
        เมื่อบันทึกแล้ว แบบฟอร์มของ Ticket ใบนี้จะหยุดอัปเดตตามข้อมูล Ticket และแม่แบบ จนกว่าจะกดคืนค่าจากแม่แบบ
      </p>}
      {saveFormState.isPending && <p className="mt-2 text-xs font-semibold text-primary-700" role="status">กำลังบันทึกแบบฟอร์ม...</p>}
      {saveError && <p className="mt-2 text-xs font-semibold text-rose-600" role="alert">{saveError}</p>}
      {saveError && <Button size="sm" className="mt-2" variant="outline" isLoading={saveFormState.isPending} onClick={() => saveFormState.mutate({ indices: checkedItems, textValues })}>ลองบันทึกอีกครั้ง</Button>}
      {(saveContent.isError || resetContent.isError) && <p className="mt-2 text-xs font-semibold text-rose-600" role="alert">บันทึกเอกสารไม่สำเร็จ กรุณาลองอีกครั้ง</p>}
    </section>

    {mode === 'edit'
      ? <WordLikeEditor value={draftHtml} onChange={setDraftHtml} fileName={`${formDocument.ticketNo}-form`} />
      : formDocument.pageSettings?.pdfmeTemplate ? <Suspense fallback={<p role="status">กำลังโหลดเอกสาร PDF…</p>}><PdfDocumentPreview key={`${documentKey}:${formQuery.dataUpdatedAt}`} inline title={`เอกสาร PDF · ${formDocument.ticketNo}`} onClose={() => undefined} load={() => fetchDocument(`/api/v1/tickets/${id}/form-document/pdf`, { method: 'POST' }, { silent: true })} /></Suspense>
      : <div
        id="form-print-area"
        data-testid="ticket-form-page"
        className="form-page-stack flex flex-col items-center gap-6"
        onClick={toggleCheckmark}
        onFocus={selectBlankText}
        onBlur={saveTextField}
      >
        <TicketSheets html={interactiveFormHtml} settings={formDocument.pageSettings} />
      </div>}
  </div>;
}
