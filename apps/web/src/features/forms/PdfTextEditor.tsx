import { useRef, useState } from 'react';
import type { Schema } from '@pdfme/common';
import { AlignCenter, AlignJustify, AlignLeft, AlignRight, Bold, Italic, Strikethrough, IndentIncrease, IndentDecrease } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { pdfEditorText, pdfFontVariants, pdfInlineToHtml, pdfListItems, pdfListToHtml } from './pdfTextFormatting';
import './pdfRichEditor.css';

export interface PdfTextEditRequest {
  schema: Schema;
  value: string;
  canExpand: boolean;
  apply: (changes: Array<{ key: string; value: unknown }>) => void;
  cancel: () => void;
}

const controlClass = 'min-h-10 max-w-full rounded-lg border border-hairline-control bg-surface px-2 py-1 text-sm text-ink';

/** Edit one PDF block; committing through pdfme preserves its native undo history. */
export function PdfTextEditor({ request, fieldNames, onClose }: { request: PdfTextEditRequest; fieldNames: string[]; onClose: () => void }) {
  const { schema } = request;
  const input = useRef<HTMLDivElement | null>(null);
  const selection = useRef<Range | null>(null);
  const [dirty, setDirty] = useState(false);
  const [kind, setKind] = useState<'text' | 'bullet' | 'ordered'>(schema.type === 'list' ? schema.listStyle as 'bullet' | 'ordered' : 'text');
  const [size, setSize] = useState(Number(schema.fontSize ?? 16));
  const [fontName, setFontName] = useState(String(schema.fontName ?? 'Sarabun'));
  const [lineHeight, setLineHeight] = useState(Number(schema.lineHeight ?? 1.3));
  const [alignment, setAlignment] = useState(String(schema.alignment ?? 'left'));
  const [underline, setUnderline] = useState(Boolean(schema.underline));
  const [expand, setExpand] = useState(request.canExpand && schema.overflow !== 'visible');
  const [binding, setBinding] = useState(fieldNames[0] ?? 'document_no');
  const [error, setError] = useState('');
  const initialHtml = useRef(schema.type === 'list'
    ? pdfListToHtml(JSON.parse(request.value || '[]') as string[], schema.listStyle as 'bullet' | 'ordered', schema.textFormat === 'inline-markdown')
    : pdfInlineToHtml(request.value, schema.textFormat === 'inline-markdown'));

  const rememberSelection = () => {
    const range = window.getSelection();
    if (range?.rangeCount && input.current?.contains(range.anchorNode)) selection.current = range.getRangeAt(0).cloneRange();
  };
  const restoreSelection = () => {
    input.current?.focus();
    const current = window.getSelection();
    if (selection.current && current) { current.removeAllRanges(); current.addRange(selection.current); }
  };
  const format = (command: string, value?: string) => {
    restoreSelection();
    document.execCommand(command, false, value);
    rememberSelection(); setDirty(true);
  };
  const changeKind = (next: typeof kind) => {
    if (input.current && next !== kind) {
      const items = kind === 'text' ? pdfEditorText(input.current).split('\n') : pdfListItems(input.current);
      input.current.innerHTML = next === 'text' ? items.map((item) => pdfInlineToHtml(item.trimStart())).join('<br>') : pdfListToHtml(items, next);
      selection.current = null;
    }
    setKind(next); setDirty(true);
  };
  const cancel = () => { request.cancel(); onClose(); };
  const apply = () => {
    if (!input.current) return;
    const content = kind === 'text' ? pdfEditorText(input.current) : JSON.stringify(pdfListItems(input.current));
    if (content.length > (kind === 'text' ? 100_000 : 1_000_000)) { setError('ข้อความยาวเกินขนาดที่รองรับ กรุณาแยกเป็นหลายกล่อง'); return; }
    const targetType = kind === 'text' ? 'text' : 'list';
    // pdfme resets schema defaults on a type change, even if the type is unchanged.
    // Restore authored geometry and data binding when intentionally switching types.
    const typeChange = schema.type === targetType ? {} : {
      type: targetType,
      ...Object.fromEntries(Object.entries(schema).filter(([key]) => !['type', 'id', 'content', '__splitRange'].includes(key))),
      readOnly: schema.readOnly ?? false,
    };
    request.apply(Object.entries({
      ...typeChange, content,
      textFormat: 'inline-markdown', fontName, fontVariants: pdfFontVariants,
      fontSize: size, lineHeight, alignment, underline,
      // pdfme's property panel expects an absent setting when auto-sizing is off.
      overflow: expand ? 'expand' : 'visible', ...(expand ? { dynamicFontSize: undefined } : {}),
      ...(kind !== 'text' ? { listStyle: kind, markerWidth: 6, markerGap: 2, indentSize: 6, itemSpacing: 1 } : {}),
    }).map(([key, value]) => ({ key, value })));
    onClose();
  };

  return <Modal title="แก้ไขข้อความและรายการ" description="แก้ข้อความและรูปแบบของกล่องที่เลือก แล้วนำไปใช้บนกระดาษ" size="lg" onClose={cancel} isDirty={dirty}
    footer={<><Button variant="ghost" onClick={cancel}>ยกเลิก</Button><Button onClick={apply}>นำข้อความไปใช้</Button></>}>
    <div className="space-y-3 p-4">
      <div role="toolbar" aria-label="รูปแบบข้อความ PDF" className="flex flex-wrap items-center gap-2">
        <label className="text-xs">ชนิดข้อความ <select aria-label="ชนิดข้อความ PDF" className={controlClass} value={kind} onChange={(event) => changeKind(event.target.value as typeof kind)}><option value="text">ข้อความ / ย่อหน้า</option><option value="bullet">รายการจุดนำหน้า</option><option value="ordered">รายการเลขลำดับ</option></select></label>
        <label className="text-xs">ขนาด <select aria-label="ขนาดอักษร PDF" className={controlClass} value={size} onChange={(event) => { setSize(Number(event.target.value)); setDirty(true); }}>{[...new Set([10, 11, 12, 14, 16, 18, 20, 22, 24, 28, 32, 36, size])].sort((a, b) => a - b).map((item) => <option key={item} value={item}>{item} pt</option>)}</select></label>
        <label className="text-xs">ฟอนต์ <select aria-label="ฟอนต์ข้อความ PDF" className={controlClass} value={fontName} onChange={(event) => { setFontName(event.target.value); setDirty(true); }}><option value="Sarabun">Sarabun ปกติ</option><option value="SarabunBold">Sarabun หนา</option><option value="SarabunItalic">Sarabun เอียง</option><option value="SarabunBoldItalic">Sarabun หนาเอียง</option></select></label>
        <label className="text-xs">ระยะบรรทัด <select aria-label="ระยะบรรทัด PDF" className={controlClass} value={lineHeight} onChange={(event) => { setLineHeight(Number(event.target.value)); setDirty(true); }}>{[...new Set([1, 1.15, 1.3, 1.5, 1.55, 1.8, 2, lineHeight])].sort((a, b) => a - b).map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        {([{ command: 'bold', label: 'ตัวหนา', Icon: Bold }, { command: 'italic', label: 'ตัวเอียง', Icon: Italic }, { command: 'strikeThrough', label: 'ขีดฆ่า', Icon: Strikethrough }] as const).map(({ command, label, Icon }) => <Button key={command} size="sm" variant="outline" aria-label={label} title={label} onMouseDown={(event) => event.preventDefault()} onClick={() => format(command)}><Icon className="h-4 w-4" /></Button>)}
        {([{ value: 'left', label: 'ชิดซ้าย', Icon: AlignLeft }, { value: 'center', label: 'กึ่งกลาง', Icon: AlignCenter }, { value: 'right', label: 'ชิดขวา', Icon: AlignRight }, { value: 'justify', label: 'เต็มแนว', Icon: AlignJustify }] as const).map(({ value, label, Icon }) => <Button key={value} size="sm" variant={alignment === value ? 'primary' : 'outline'} aria-label={label} aria-pressed={alignment === value} onMouseDown={(event) => event.preventDefault()} onClick={() => { setAlignment(value); setDirty(true); }}><Icon className="h-4 w-4" /></Button>)}
        {kind !== 'text' && <><Button size="sm" variant="outline" aria-label="เพิ่มระดับรายการ" onMouseDown={(event) => event.preventDefault()} onClick={() => format('indent')}><IndentIncrease className="h-4 w-4" /></Button><Button size="sm" variant="outline" aria-label="ลดระดับรายการ" onMouseDown={(event) => event.preventDefault()} onClick={() => format('outdent')}><IndentDecrease className="h-4 w-4" /></Button></>}
      </div>
      <div ref={(element) => { if (element && !input.current) { element.innerHTML = initialHtml.current; input.current = element; } }} role="textbox" aria-label="เนื้อหาข้อความ PDF" aria-multiline="true" contentEditable suppressContentEditableWarning
        className="pdf-rich-editor min-h-48 max-h-[45vh] overflow-auto rounded-lg border border-hairline-control bg-white p-4 text-black outline-none focus:ring-2 focus:ring-primary-500"
        style={{ fontFamily: `${fontName}, FormThai, sans-serif`, fontWeight: fontName.includes('Bold') ? 700 : 400, fontStyle: fontName.includes('Italic') ? 'italic' : 'normal', fontSize: `${size}pt`, lineHeight, textAlign: alignment as 'left', textDecoration: underline ? 'underline' : undefined, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        onInput={() => setDirty(true)} onKeyUp={rememberSelection} onMouseUp={rememberSelection} onBlur={rememberSelection}
        onPaste={(event) => { event.preventDefault(); document.execCommand('insertText', false, event.clipboardData.getData('text/plain')); setDirty(true); }} />
      <div className="flex flex-wrap items-center gap-2"><label className="text-sm">ข้อมูลในข้อความ <select aria-label="ตัวแปรในข้อความ PDF" className={controlClass} value={binding} onChange={(event) => setBinding(event.target.value)}>{fieldNames.map((name) => <option key={name} value={name}>{name}</option>)}</select></label><Button size="sm" variant="outline" onMouseDown={(event) => event.preventDefault()} onClick={() => format('insertText', `{{${binding}}}`)}>แทรกตัวแปรฟิลด์</Button></div>
      <div className="flex flex-wrap gap-4 text-sm"><label className="flex items-center gap-2"><input type="checkbox" checked={underline} onChange={(event) => { setUnderline(event.target.checked); setDirty(true); }} />ขีดเส้นใต้ทั้งกล่อง</label><label className="flex items-center gap-2"><input type="checkbox" checked={expand} disabled={!request.canExpand} onChange={(event) => { setExpand(event.target.checked); setDirty(true); }} />ขยายข้อความและแบ่งหน้าอัตโนมัติ</label></div>
      <p className="text-xs text-ink-secondary">เลือกข้อความเพื่อทำตัวหนา ตัวเอียง หรือขีดฆ่า ขนาดอักษรและการจัดแนวใช้กับทั้งกล่อง{!request.canExpand && ' · PDF พื้นหลังมีหน้าคงที่ กรุณาปรับกล่องให้พอดีกับเนื้อหา'}</p>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  </Modal>;
}
