import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Bold,
  Braces,
  Download,
  GripVertical,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  Minus,
  Move,
  Printer,
  Redo2,
  RotateCcw,
  Scissors,
  Table2,
  Trash2,
  Underline,
  Undo2,
} from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Button } from '../../components/ui/Button';
import { FormModal } from '../../components/ui/Modal';
import { apiFetch } from '../../services/apiClient';
import type { BrandingSettings } from '../../types/settings';
import { cn } from '../../utils/cn';
import { exportHtmlAsWord, sanitizeFormHtml } from '../../utils/formHtml';
import { PAGE_BREAK_HTML } from '../tickets/formPagination';
import { FORM_DOCUMENT_CSS } from '@itlife/shared';
import { printFormDocument } from '../../utils/printFormDocument';
import { DocumentRuler } from './DocumentRuler';
import './documentEditor.css';
import {
  applyOffset,
  blockFromNode,
  canReorderBlock,
  clearOffset,
  hasOffset,
  moveOffsetBy,
  readOffset,
  reorderBlock,
  type BlockOffset,
} from './blockLayout';

interface WordLikeEditorProps {
  value: string;
  onChange: (value: string) => void;
  fileName: string;
  readOnly?: boolean;
  className?: string;
}

interface SelectionBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** ขอบเขตที่ลากบล็อกไปได้ คิดครั้งเดียวตอนเริ่มลาก เพราะกล่องของบล็อกขยับตามระหว่างลาก */
interface DragRange {
  minLeft: number;
  maxLeft: number;
  minTop: number;
  maxTop: number;
}

function between(minimum: number, value: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

const tools = [
  { command: 'undo', label: 'เลิกทำ', icon: Undo2 },
  { command: 'redo', label: 'ทำซ้ำ', icon: Redo2 },
  { command: 'bold', label: 'ตัวหนา', icon: Bold },
  { command: 'italic', label: 'ตัวเอียง', icon: Italic },
  { command: 'underline', label: 'ขีดเส้นใต้', icon: Underline },
  { command: 'insertUnorderedList', label: 'รายการหัวข้อ', icon: List },
  { command: 'insertOrderedList', label: 'รายการลำดับ', icon: ListOrdered },
  { command: 'justifyLeft', label: 'ชิดซ้าย', icon: AlignLeft },
  { command: 'justifyCenter', label: 'กึ่งกลาง', icon: AlignCenter },
  { command: 'justifyRight', label: 'ชิดขวา', icon: AlignRight },
  { command: 'justifyFull', label: 'เต็มแนว', icon: AlignJustify },
] as const;

/**
 * รูปที่แทรกจากเครื่องถูกฝังเป็น base64 ลงใน content_html ไม่ได้เก็บเป็นไฟล์แนบแยก เพื่อให้เอกสารที่
 * ดาวน์โหลดไป Word หรือสั่งพิมพ์ยังเห็นรูปครบโดยไม่ต้องพึ่งลิงก์ภายนอก ผลคือขนาดรูปกลายเป็นขนาดของ
 * แถวในฐานข้อมูลโดยตรง จึงจำกัดไว้เท่าที่โลโก้/ตราหน่วยงานต้องใช้จริง
 */
const MAX_EMBEDDED_IMAGE_BYTES = 512 * 1024;
const ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const IMAGE_WIDTHS = [
  { value: '160px', label: 'เล็ก — ขนาดโลโก้' },
  { value: '320px', label: 'กลาง' },
  { value: '100%', label: 'เต็มความกว้างกระดาษ' },
] as const;

/** ที่อยู่รูปที่ยอมให้แทรกได้ ต้องตรงกับที่ sanitizeFormHtml ยอมให้ผ่าน ไม่งั้นแทรกแล้วหายตอนบันทึก */
function isInsertableImageSrc(src: string): boolean {
  return /^https:\/\//i.test(src) || /^data:image\/(png|jpeg|gif|webp);base64,/i.test(src);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character] ?? character);
}

export function WordLikeEditor({ value, onChange, fileName, readOnly = false, className }: WordLikeEditorProps) {
  const editorRef = useRef<HTMLDivElement>(null);
  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const lastEmitted = useRef('');
  const savedRange = useRef<Range | null>(null);
  const pointerCleanup = useRef<(() => void) | null>(null);
  const [promptKind, setPromptKind] = useState<'link' | 'field' | 'image' | null>(null);
  const [promptValue, setPromptValue] = useState('');
  const [imageWidth, setImageWidth] = useState<string>(IMAGE_WIDTHS[0].value);
  const [imageError, setImageError] = useState('');
  const [selectedImage, setSelectedImage] = useState<HTMLImageElement | null>(null);
  const [imageBounds, setImageBounds] = useState<SelectionBounds | null>(null);
  const [activeBlock, setActiveBlock] = useState<HTMLElement | null>(null);
  const [blockBounds, setBlockBounds] = useState<SelectionBounds | null>(null);
  const [blockMoved, setBlockMoved] = useState(false);
  const [paragraphStyle, setParagraphStyle] = useState({ left: 0, right: 0, size: '11', line: '1.55', font: 'FormThai' });
  const [printError, setPrintError] = useState('');

  // หน้า Vendor เปิดแบบไม่ต้องล็อกอินและเป็นโหมดอ่านอย่างเดียว จึงต้องไม่ยิงคำขอที่ต้องยืนยันตัวตน
  const brandingQuery = useQuery({
    queryKey: ['branding'],
    queryFn: () => apiFetch<BrandingSettings>('/api/v1/settings/branding'),
    staleTime: 5 * 60 * 1000,
    enabled: !readOnly,
  });
  const organizationLogoUrl = brandingQuery.data?.logoUrl ?? '';

  /** กล่องของ element เทียบกับพื้นที่เลื่อนดู ใช้วางกรอบเลือกและแถบเครื่องมือให้ทาบกับของจริง */
  const boundsWithin = useCallback((element: HTMLElement | null): SelectionBounds | null => {
    const scrollArea = scrollAreaRef.current;
    if (!element || !scrollArea || !element.isConnected) return null;
    const rect = element.getBoundingClientRect();
    const scrollRect = scrollArea.getBoundingClientRect();
    return {
      left: rect.left - scrollRect.left + scrollArea.scrollLeft,
      top: rect.top - scrollRect.top + scrollArea.scrollTop,
      width: rect.width,
      height: rect.height,
    };
  }, []);

  const updateImageBounds = useCallback((image = selectedImage) => {
    if (image && !image.isConnected) setSelectedImage(null);
    setImageBounds(boundsWithin(image));
  }, [boundsWithin, selectedImage]);

  const selectImage = useCallback((image: HTMLImageElement | null) => {
    setSelectedImage(image);
    if (!image) {
      setImageBounds(null);
      return;
    }
    window.requestAnimationFrame(() => updateImageBounds(image));
  }, [updateImageBounds]);

  const showBlock = useCallback((block: HTMLElement | null) => {
    const live = block?.isConnected ? block : null;
    setActiveBlock(live);
    setBlockBounds(boundsWithin(live));
    setBlockMoved(Boolean(live && hasOffset(live)));
    if (live) setParagraphStyle({
      left: Number.parseFloat(live.style.marginLeft) || 0,
      right: Number.parseFloat(live.style.marginRight) || 0,
      size: String(Math.round(Number.parseFloat(getComputedStyle(live).fontSize) * 0.75) || 11),
      line: live.style.lineHeight || '1.55',
      font: live.style.fontFamily || 'FormThai',
    });
  }, [boundsWithin]);

  /**
   * บล็อกที่กำลังทำงานอยู่มาจากตำแหน่งเคอร์เซอร์ ไม่ใช่จากการลากตัวข้อความเอง การพิมพ์และการเลือก
   * ข้อความจึงทำงานตามปกติทุกอย่าง ส่วนการย้ายบล็อกทำผ่านที่จับด้านข้างซึ่งอยู่นอกเนื้อหา
   */
  const syncActiveBlock = useCallback(() => {
    const root = editorRef.current;
    if (readOnly || !root) return;
    const selection = window.getSelection();
    showBlock(blockFromNode(selection?.anchorNode ?? null, root));
  }, [readOnly, showBlock]);

  useEffect(() => {
    if (!editorRef.current || value === lastEmitted.current) return;
    const safe = sanitizeFormHtml(value);
    editorRef.current.innerHTML = safe;
    lastEmitted.current = safe;
    selectImage(null);
    showBlock(null);
  }, [selectImage, showBlock, value]);

  useEffect(() => {
    const update = () => {
      updateImageBounds();
      showBlock(activeBlock);
    };
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [activeBlock, showBlock, updateImageBounds]);

  useEffect(() => () => pointerCleanup.current?.(), []);

  function emitChange() {
    if (!editorRef.current) return;
    const next = editorRef.current.innerHTML;
    lastEmitted.current = next;
    onChange(next);
  }

  function run(command: string, valueArg?: string) {
    editorRef.current?.focus();
    document.execCommand(command, false, valueArg);
    emitChange();
    syncActiveBlock();
  }

  function formatParagraph(property: string, value: string) {
    const root = editorRef.current;
    if (!root || !activeBlock || !activeBlock.isConnected || readOnly) return;
    const selection = window.getSelection();
    const range = selection?.rangeCount && root.contains(selection.anchorNode) ? selection.getRangeAt(0) : null;
    // Apply across selected paragraphs; a caret changes only its current paragraph.
    const blocks = range && !range.collapsed
      ? Array.from(root.querySelectorAll<HTMLElement>('p,h1,h2,h3,h4,h5,h6,li,td,th')).filter(block => range.intersectsNode(block))
      : [activeBlock];
    for (const block of blocks.length ? blocks : [activeBlock]) block.style.setProperty(property, value);
    emitChange();
    showBlock(activeBlock);
  }

  /**
   * แทรกลิงก์/ฟิลด์ผ่านหน้าต่างของระบบเอง ไม่ใช่ window.prompt()
   *
   * เดิมสองเมนูนี้เรียก window.prompt() ซึ่งขัดข้อกำหนด "ห้ามใช้ Browser Native Dialog" หน้าตาไม่เข้ากับ
   * ระบบ อ่านไม่ออกบนบางเบราว์เซอร์ และทดสอบอัตโนมัติไม่ได้ (พบตอน Pre-production QA audit 2026-08-13)
   *
   * document.execCommand ทำงานกับ selection ปัจจุบัน การเปิด modal ทำให้ selection ในกล่องข้อความหาย
   * จึงต้องจำช่วงที่เลือกไว้ก่อนเปิด แล้วคืนกลับก่อนสั่งงานเสมอ
   */
  function openPrompt(kind: 'link' | 'field' | 'image') {
    const selection = window.getSelection();
    savedRange.current =
      selection && selection.rangeCount > 0 && editorRef.current?.contains(selection.anchorNode)
        ? selection.getRangeAt(0).cloneRange()
        : null;
    setPromptValue('');
    setImageError('');
    setPromptKind(kind);
  }

  function restoreSelection() {
    editorRef.current?.focus();
    if (!savedRange.current) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(savedRange.current);
  }

  function insertImage(src: string, alt: string) {
    setPromptKind(null);
    restoreSelection();
    const sizing = imageWidth === '100%' ? 'max-width:100%' : `width:${imageWidth};max-width:100%`;
    run('insertHTML', `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" data-image-layout="inline" draggable="false" style="${sizing};height:auto;display:block;margin-left:0;margin-right:auto" /><p><br></p>`);
  }

  function imageFromEventTarget(target: EventTarget | null): HTMLImageElement | null {
    if (!(target instanceof Element)) return null;
    const image = target.closest('img');
    return image instanceof HTMLImageElement && editorRef.current?.contains(image) ? image : null;
  }

  /**
   * เตรียมรูปให้พร้อมถูกย้าย ตำแหน่งจริงมาจาก applyOffset ตอนลาก ที่นี่แค่ตรึงขนาดไว้ก่อน
   * ไม่งั้นรูปที่กว้าง 100% จะเปลี่ยนขนาดไปมาระหว่างลาก และเลิกใช้ margin auto ที่ดันรูปให้กึ่งกลาง
   */
  function makeImageFree(image: HTMLImageElement) {
    if (image.dataset.imageLayout === 'free') return;
    const imageRect = image.getBoundingClientRect();
    image.dataset.imageLayout = 'free';
    if (imageRect.width > 0) {
      image.style.width = `${Math.round(imageRect.width)}px`;
      image.style.height = `${Math.round(imageRect.height)}px`;
    }
    image.style.marginLeft = '0';
    image.style.marginRight = '0';
  }

  function setImageInline(alignment: 'left' | 'center' | 'right' = 'left') {
    if (!selectedImage) return;
    selectedImage.dataset.imageLayout = 'inline';
    clearOffset(selectedImage);
    selectedImage.style.display = 'block';
    selectedImage.style.marginLeft = alignment === 'left' ? '0' : 'auto';
    selectedImage.style.marginRight = alignment === 'right' ? '0' : 'auto';
    emitChange();
    window.requestAnimationFrame(() => updateImageBounds(selectedImage));
  }

  function setImageFree() {
    if (!selectedImage) return;
    makeImageFree(selectedImage);
    emitChange();
    window.requestAnimationFrame(() => updateImageBounds(selectedImage));
  }

  function removeSelectedImage() {
    if (!selectedImage) return;
    selectedImage.remove();
    selectImage(null);
    emitChange();
  }

  function startPointerTracking(onMove: (event: PointerEvent) => void, onEnd: () => void) {
    pointerCleanup.current?.();
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      pointerCleanup.current = null;
      onEnd();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    pointerCleanup.current = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }

  /**
   * ช่วงที่ลากได้ วัดจาก "ตำแหน่งธรรมชาติ" ของ element คือที่ที่มันจะอยู่ถ้าไม่มีระยะเยื้องเลย
   * ผลคือลากออกนอกกระดาษไม่ได้ แม้จะลากมาแล้วหลายรอบก็ตาม
   */
  function dragRangeFor(element: HTMLElement, origin: BlockOffset): DragRange | null {
    const editor = editorRef.current;
    if (!editor) return null;
    const rect = element.getBoundingClientRect();
    const editorRect = editor.getBoundingClientRect();
    const naturalLeft = rect.left - editorRect.left - origin.left;
    const naturalTop = rect.top - editorRect.top - origin.top;
    return {
      minLeft: -naturalLeft,
      maxLeft: Math.max(-naturalLeft, editor.clientWidth - naturalLeft - rect.width),
      minTop: -naturalTop,
      maxTop: Math.max(-naturalTop, editor.scrollHeight - naturalTop - rect.height),
    };
  }

  function dragWithin(element: HTMLElement, origin: BlockOffset, range: DragRange | null, deltaX: number, deltaY: number) {
    applyOffset(element, range
      ? { left: between(range.minLeft, origin.left + deltaX, range.maxLeft), top: between(range.minTop, origin.top + deltaY, range.maxTop) }
      : { left: origin.left + deltaX, top: origin.top + deltaY });
  }

  function handleImagePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (readOnly || event.button !== 0) return;
    const image = imageFromEventTarget(event.target);
    if (!image) return;
    event.preventDefault();
    selectImage(image);
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus({ preventScroll: true });
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = readOffset(image);
    const range = dragRangeFor(image, origin);
    let didMove = false;

    startPointerTracking((pointerEvent) => {
      const deltaX = pointerEvent.clientX - startX;
      const deltaY = pointerEvent.clientY - startY;
      if (!didMove && Math.hypot(deltaX, deltaY) < 3) return;
      if (!didMove) {
        makeImageFree(image);
        didMove = true;
      }
      dragWithin(image, origin, range, deltaX, deltaY);
      updateImageBounds(image);
    }, () => {
      if (didMove) emitChange();
      updateImageBounds(image);
    });
  }

  function handleBlockDragStart(event: ReactPointerEvent<HTMLButtonElement>) {
    if (readOnly || !activeBlock || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const block = activeBlock;
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = readOffset(block);
    const range = dragRangeFor(block, origin);
    let didMove = false;

    startPointerTracking((pointerEvent) => {
      didMove = true;
      dragWithin(block, origin, range, pointerEvent.clientX - startX, pointerEvent.clientY - startY);
      showBlock(block);
    }, () => {
      if (didMove) emitChange();
      showBlock(block);
    });
  }

  /** ย้ายลำดับจริงในสายเนื้อหา ไม่ใช่แค่เลื่อนภาพ บล็อกจึงถูกพิมพ์ตามลำดับใหม่ด้วย */
  function reorderActiveBlock(direction: -1 | 1) {
    if (!activeBlock || !reorderBlock(activeBlock, direction)) return;
    emitChange();
    window.requestAnimationFrame(() => showBlock(activeBlock));
  }

  function resetActiveBlock() {
    if (!activeBlock) return;
    clearOffset(activeBlock);
    emitChange();
    window.requestAnimationFrame(() => showBlock(activeBlock));
  }

  function handleResizePointerDown(event: ReactPointerEvent<HTMLButtonElement>, horizontalDirection: -1 | 1) {
    if (!selectedImage || !editorRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    const image = selectedImage;
    const editor = editorRef.current;
    const startX = event.clientX;
    const startRect = image.getBoundingClientRect();
    const startWidth = startRect.width;
    const aspectRatio = startRect.height > 0 ? startRect.width / startRect.height : 1;
    const startOffset = readOffset(image);
    const isFree = image.dataset.imageLayout === 'free';
    const maxWidth = Math.max(40, editor.clientWidth);

    startPointerTracking((pointerEvent) => {
      const requestedWidth = startWidth + ((pointerEvent.clientX - startX) * horizontalDirection);
      const nextWidth = Math.min(maxWidth, Math.max(40, requestedWidth));
      image.style.width = `${nextWidth}px`;
      image.style.maxWidth = '100%';
      image.style.height = `${nextWidth / aspectRatio}px`;
      // ลากมุมซ้าย = ขอบขวาต้องอยู่ที่เดิม จึงต้องถอยระยะเยื้องเท่ากับความกว้างที่เพิ่มมา
      if (horizontalDirection < 0 && isFree) {
        applyOffset(image, { left: startOffset.left - (nextWidth - startWidth), top: startOffset.top });
      }
      updateImageBounds(image);
    }, () => {
      emitChange();
      updateImageBounds(image);
    });
  }

  function handleEditorKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (readOnly) return;
    // Alt + ลูกศรขึ้น/ลง สลับลำดับบล็อก เป็นทางเดียวกับปุ่มบนที่จับ สำหรับคนที่ใช้แป้นพิมพ์อย่างเดียว
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown') && activeBlock) {
      event.preventDefault();
      reorderActiveBlock(event.key === 'ArrowUp' ? -1 : 1);
      return;
    }
    if (!selectedImage) return;
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removeSelectedImage();
      return;
    }
    if (event.key === 'Escape') {
      selectImage(null);
      return;
    }
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    makeImageFree(selectedImage);
    const step = event.shiftKey ? 10 : 1;
    moveOffsetBy(
      selectedImage,
      event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0,
      event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0,
    );
    emitChange();
    updateImageBounds(selectedImage);
  }

  function insertImageFile(file: File) {
    setImageError('');
    if (!ALLOWED_IMAGE_TYPES.includes(file.type)) {
      setImageError('รองรับเฉพาะไฟล์ PNG, JPG, GIF และ WebP');
      return;
    }
    if (file.size > MAX_EMBEDDED_IMAGE_BYTES) {
      setImageError(`ไฟล์ใหญ่ ${Math.round(file.size / 1024)} KB เกินที่รับได้ ${MAX_EMBEDDED_IMAGE_BYTES / 1024} KB — ย่อรูปก่อนแล้วลองใหม่`);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setImageError('อ่านไฟล์ไม่สำเร็จ กรุณาลองใหม่');
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!isInsertableImageSrc(result)) {
        setImageError('ไฟล์นี้ไม่ใช่รูปภาพที่รองรับ');
        return;
      }
      insertImage(result, file.name.replace(/\.[^.]+$/, ''));
    };
    reader.readAsDataURL(file);
  }

  function submitPrompt() {
    const value = promptValue.trim();
    const kind = promptKind;
    if (!value || !kind) return;
    if (kind === 'image') {
      if (!isInsertableImageSrc(value)) {
        setImageError('ใส่ได้เฉพาะที่อยู่รูปที่ขึ้นต้นด้วย https:// เท่านั้น');
        return;
      }
      insertImage(value, '');
      return;
    }
    setPromptKind(null);
    restoreSelection();
    if (kind === 'link') {
      run('createLink', value);
      return;
    }
    // ชื่อฟิลด์มาจากสิ่งที่ผู้ใช้พิมพ์ จึงต้อง escape ก่อนต่อเป็น HTML — data-field คงไว้เป็น ASCII
    // เพื่อให้อ้างอิงในโค้ดได้ ส่วนข้อความที่แสดงคงอักษรไทยไว้ตามที่พิมพ์
    const safeField = value.replace(/[^a-zA-Z0-9_.-]/g, '_');
    run('insertHTML', `<span class="form-variable" data-field="${safeField}">{{${escapeHtml(value)}}}</span>&nbsp;`);
  }

  /**
   * ตัวแบ่งหน้าเป็น element เปล่าใน content_html ไม่ใช่การจัดรูปแบบของข้อความ ผู้ใช้จึงกำหนดเองได้ว่า
   * ให้ขึ้นหน้ากระดาษใหม่ตรงไหน แทนที่จะปล่อยให้ความสูงของเนื้อหาตัดสินให้ทั้งหมด
   */
  function insertPageBreak() {
    run('insertHTML', `${PAGE_BREAK_HTML}<p><br></p>`);
  }

  function insertTable() {
    run('insertHTML', '<table><thead><tr><th>หัวข้อ</th><th>รายละเอียด</th></tr></thead><tbody><tr><td>รายการ</td><td>กรอกข้อมูล</td></tr><tr><td>รายการ</td><td>กรอกข้อมูล</td></tr></tbody></table><p><br></p>');
  }

  return (
    <div className={cn('document-editor overflow-hidden rounded-xl border border-hairline-control bg-surface-muted shadow-sm dark:border-hairline-control dark:bg-surface-page', className)}>
      <style>{FORM_DOCUMENT_CSS.replace(/@page\s*\{[^}]*\}/, '')}</style>
      <div className="sticky top-0 z-card flex flex-wrap items-center gap-1 border-b border-hairline-control bg-surface px-2 py-2 dark:border-hairline dark:bg-surface">
        {!readOnly && <>
          <select aria-label="แบบอักษรย่อหน้า" className="document-editor-select" value={paragraphStyle.font} disabled={!activeBlock} onChange={event => formatParagraph('font-family', event.target.value)}>
            <option value="FormThai">TH Sarabun New</option>
          </select>
          <select aria-label="ขนาดอักษรย่อหน้า" className="document-editor-select" value={paragraphStyle.size} disabled={!activeBlock} onChange={event => formatParagraph('font-size', `${event.target.value}pt`)}>
            {[...new Set([8, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, Number(paragraphStyle.size)])].sort((a,b) => a-b).map(size => <option key={size} value={size}>{size} pt</option>)}
          </select>
          <select aria-label="ระยะบรรทัดย่อหน้า" className="document-editor-select" value={paragraphStyle.line} disabled={!activeBlock} onChange={event => formatParagraph('line-height', event.target.value)}>
            {['1', '1.15', '1.5', '1.55', '2'].map(line => <option key={line} value={line}>ระยะบรรทัด {line}</option>)}
          </select>
          <button type="button" className="form-toolbar-label" onMouseDown={(event) => event.preventDefault()} onClick={() => run('formatBlock', 'p')}>ปกติ</button>
          <button type="button" className="form-toolbar-label" onMouseDown={(event) => event.preventDefault()} onClick={() => run('formatBlock', 'h2')}>หัวข้อ 1</button>
          <button type="button" className="form-toolbar-label" onMouseDown={(event) => event.preventDefault()} onClick={() => run('formatBlock', 'h3')}>หัวข้อ 2</button>
          <span className="mx-1 h-6 w-px bg-surface-muted dark:bg-surface" />
          {tools.map(({ command, label, icon: Icon }) => <button key={command} type="button" title={label} aria-label={label} className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => run(command)}><Icon className="h-4 w-4" /></button>)}
          <span className="mx-1 h-6 w-px bg-surface-muted dark:bg-surface" />
          <button type="button" title="แทรกลิงก์" aria-label="แทรกลิงก์" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => openPrompt('link')}><Link2 className="h-4 w-4" /></button>
          <button type="button" title="แทรกตาราง" aria-label="แทรกตาราง" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={insertTable}><Table2 className="h-4 w-4" /></button>
          <button type="button" title="แทรกรูปภาพ / โลโก้" aria-label="แทรกรูปภาพ / โลโก้" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => openPrompt('image')}><ImageIcon className="h-4 w-4" /></button>
          <button type="button" title="แทรกตัวแปรฟิลด์" aria-label="แทรกตัวแปรฟิลด์" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => openPrompt('field')}><Braces className="h-4 w-4" /></button>
          <button type="button" title="เส้นคั่น" aria-label="เส้นคั่น" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={() => run('insertHorizontalRule')}><Minus className="h-4 w-4" /></button>
          <button type="button" title="แทรกตัวแบ่งหน้ากระดาษ" aria-label="แทรกตัวแบ่งหน้ากระดาษ" className="form-toolbar-button" onMouseDown={(event) => event.preventDefault()} onClick={insertPageBreak}><Scissors className="h-4 w-4" /></button>
        </>}
        <span className="ml-auto flex items-center gap-1">
          <button type="button" title="ดาวน์โหลดไปเปิดใน Word" aria-label="ดาวน์โหลดไปเปิดใน Word" className="form-toolbar-button" onClick={() => exportHtmlAsWord(editorRef.current?.innerHTML ?? value, fileName)}><Download className="h-4 w-4" /></button>
          <button type="button" title="พิมพ์ / บันทึก PDF" aria-label="พิมพ์ / บันทึก PDF" className="form-toolbar-button" onClick={() => {
            setPrintError('');
            void printFormDocument(editorRef.current?.innerHTML ?? value, fileName).catch(() => setPrintError('เปิดหน้าพิมพ์ไม่สำเร็จ กรุณาลองอีกครั้ง'));
          }}><Printer className="h-4 w-4" /></button>
        </span>
      </div>
      <div
        id="form-print-area"
        ref={scrollAreaRef}
        onScroll={() => {
          updateImageBounds();
          showBlock(activeBlock);
        }}
        className="relative max-h-[calc(100vh-260px)] overflow-auto px-3 py-5 md:px-8"
      >
        {!readOnly && <DocumentRuler left={paragraphStyle.left} right={paragraphStyle.right} disabled={!activeBlock}
          onIndent={(side, amount) => formatParagraph(`margin-${side}`, `${amount}mm`)} />}
        <div
          ref={editorRef}
          role="textbox"
          aria-label="พื้นที่แก้ไขแบบฟอร์ม"
          aria-multiline="true"
          contentEditable={!readOnly}
          suppressContentEditableWarning
          spellCheck
          onInput={() => {
            emitChange();
            syncActiveBlock();
          }}
          onClick={(event) => {
            selectImage(readOnly ? null : imageFromEventTarget(event.target));
            syncActiveBlock();
          }}
          onKeyUp={syncActiveBlock}
          onFocus={syncActiveBlock}
          onPointerDown={handleImagePointerDown}
          onDragStart={(event) => {
            if (imageFromEventTarget(event.target)) event.preventDefault();
          }}
          onKeyDown={handleEditorKeyDown}
          className={cn('form-document mx-auto bg-white text-slate-900 shadow-xl outline-none', readOnly && 'cursor-default')}
        />
        {/* ที่จับย้ายบล็อก อยู่นอกเนื้อหาเสมอ การพิมพ์และการเลือกข้อความในเอกสารจึงไม่ถูกรบกวน
            ซ่อนตอนเลือกรูปอยู่ เพื่อไม่ให้มีแถบเครื่องมือสองชุดพร้อมกัน */}
        {!readOnly && !selectedImage && activeBlock && blockBounds && (
          <div
            data-testid="editor-block-selection"
            className="form-block-selection"
            style={{ left: blockBounds.left, top: blockBounds.top, width: blockBounds.width, height: blockBounds.height }}
          >
            <div
              role="toolbar"
              aria-label="เครื่องมือย้ายบล็อก"
              className={cn('form-block-rail', blockBounds.top < 52 && 'form-block-rail-below')}
              style={{ left: (boundsWithin(editorRef.current)?.left ?? blockBounds.left) + 12 - blockBounds.left }}
            >
              <button
                type="button"
                title="ลากเพื่อย้ายตำแหน่งบล็อกนี้"
                aria-label="ลากเพื่อย้ายตำแหน่งบล็อกนี้"
                className="cursor-move touch-none"
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={handleBlockDragStart}
              >
                <GripVertical className="h-3.5 w-3.5" />
              </button>
              <button type="button" title="ย้ายขึ้นก่อนบล็อกบน (Alt + ลูกศรขึ้น)" aria-label="ย้ายบล็อกขึ้น" disabled={!canReorderBlock(activeBlock, -1)} onMouseDown={(event) => event.preventDefault()} onClick={() => reorderActiveBlock(-1)}><ArrowUp className="h-3.5 w-3.5" /></button>
              <button type="button" title="ย้ายลงหลังบล็อกล่าง (Alt + ลูกศรลง)" aria-label="ย้ายบล็อกลง" disabled={!canReorderBlock(activeBlock, 1)} onMouseDown={(event) => event.preventDefault()} onClick={() => reorderActiveBlock(1)}><ArrowDown className="h-3.5 w-3.5" /></button>
              {blockMoved && (
                <button type="button" title="คืนตำแหน่งเดิม" aria-label="คืนตำแหน่งเดิม" onMouseDown={(event) => event.preventDefault()} onClick={resetActiveBlock}><RotateCcw className="h-3.5 w-3.5" /></button>
              )}
            </div>
          </div>
        )}
        {!readOnly && selectedImage && imageBounds && (
          <div
            data-testid="editor-image-selection"
            className="form-image-selection"
            style={{ left: imageBounds.left, top: imageBounds.top, width: imageBounds.width, height: imageBounds.height }}
          >
            <div
              role="toolbar"
              aria-label="เครื่องมือจัดรูปภาพ"
              className={cn('form-image-context-toolbar', imageBounds.top < 52 && 'form-image-context-toolbar-below')}
            >
              <span className="whitespace-nowrap px-1 text-[11px] font-bold text-ink-secondary">รูปภาพ</span>
              <button type="button" title="ลากย้ายอิสระ" aria-label="ลากย้ายอิสระ" onClick={setImageFree}><Move className="h-3.5 w-3.5" /></button>
              <button type="button" title="วางตามแนวข้อความ ชิดซ้าย" aria-label="วางตามแนวข้อความ ชิดซ้าย" onClick={() => setImageInline('left')}><AlignLeft className="h-3.5 w-3.5" /></button>
              <button type="button" title="วางตามแนวข้อความ กึ่งกลาง" aria-label="วางตามแนวข้อความ กึ่งกลาง" onClick={() => setImageInline('center')}><AlignCenter className="h-3.5 w-3.5" /></button>
              <button type="button" title="วางตามแนวข้อความ ชิดขวา" aria-label="วางตามแนวข้อความ ชิดขวา" onClick={() => setImageInline('right')}><AlignRight className="h-3.5 w-3.5" /></button>
              <button type="button" title="ลบรูปภาพ" aria-label="ลบรูปภาพ" className="text-rose-600" onClick={removeSelectedImage}><Trash2 className="h-3.5 w-3.5" /></button>
            </div>
            <button type="button" aria-label="ปรับขนาดรูปจากมุมซ้ายบน" className="form-image-resize-handle -left-1.5 -top-1.5 cursor-nwse-resize" onPointerDown={(event) => handleResizePointerDown(event, -1)} />
            <button type="button" aria-label="ปรับขนาดรูปจากมุมขวาบน" className="form-image-resize-handle -right-1.5 -top-1.5 cursor-nesw-resize" onPointerDown={(event) => handleResizePointerDown(event, 1)} />
            <button type="button" aria-label="ปรับขนาดรูปจากมุมซ้ายล่าง" className="form-image-resize-handle -bottom-1.5 -left-1.5 cursor-nesw-resize" onPointerDown={(event) => handleResizePointerDown(event, -1)} />
            <button type="button" aria-label="ปรับขนาดรูปจากมุมขวาล่าง" className="form-image-resize-handle -bottom-1.5 -right-1.5 cursor-nwse-resize" onPointerDown={(event) => handleResizePointerDown(event, 1)} />
          </div>
        )}
      </div>

      <div className="document-editor-status" data-print-hide>
        <span>A4 · 21 × 29.7 ซม. · ขอบกระดาษ 2 ซม.</span>
        {!readOnly && <span>คลิกในย่อหน้าเพื่อปรับรูปแบบและไม้บรรทัด · Alt + ↑ / ↓ ย้ายย่อหน้า</span>}
        {printError && <span role="alert">{printError}</span>}
      </div>

      {promptKind && (
        <FormModal
          title={promptKind === 'link' ? 'แทรกลิงก์' : promptKind === 'image' ? 'แทรกรูปภาพ / โลโก้' : 'แทรกตัวแปรฟิลด์'}
          description={
            promptKind === 'link'
              ? 'วาง URL ปลายทางที่ต้องการเชื่อมโยงกับข้อความที่เลือกไว้'
              : promptKind === 'image'
                ? 'รูปจะถูกฝังลงในเอกสาร จึงติดไปด้วยเมื่อดาวน์โหลดเป็น Word หรือสั่งพิมพ์'
                : 'ชื่อฟิลด์สำหรับกรอกข้อมูลลงในเอกสาร เช่น requester_name หรือ ticket_no'
          }
          size="sm"
          closeTestId="editor-prompt-close"
          onClose={() => setPromptKind(null)}
        >
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submitPrompt();
            }}
            className="flex flex-col gap-3"
          >
            {promptKind === 'image' && (
              <>
                <label className="text-sm font-semibold text-ink dark:text-ink">
                  ขนาดที่จะแสดง
                  <select
                    data-testid="editor-image-width"
                    value={imageWidth}
                    onChange={(event) => setImageWidth(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-2 text-sm outline-none focus:border-primary-500 dark:border-hairline-control dark:bg-surface-page dark:text-ink"
                  >
                    {IMAGE_WIDTHS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
                {organizationLogoUrl && (
                  <Button type="button" variant="outline" size="sm" data-testid="editor-image-use-org-logo" onClick={() => insertImage(organizationLogoUrl, 'โลโก้หน่วยงาน')}>
                    ใช้โลโก้หน่วยงานที่ตั้งไว้ในระบบ
                  </Button>
                )}
                <label className="text-sm font-semibold text-ink dark:text-ink">
                  เลือกไฟล์รูปจากเครื่อง
                  <input
                    data-testid="editor-image-file"
                    type="file"
                    accept={ALLOWED_IMAGE_TYPES.join(',')}
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      event.target.value = '';
                      if (file) insertImageFile(file);
                    }}
                    className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-2 text-sm file:mr-3 file:rounded file:border-0 file:bg-surface-header file:px-3 file:py-1 file:text-sm dark:border-hairline-control dark:bg-surface-page dark:text-ink"
                  />
                  <span className="mt-1 block text-xs font-normal text-ink-secondary dark:text-ink-muted">
                    PNG, JPG, GIF หรือ WebP ขนาดไม่เกิน {MAX_EMBEDDED_IMAGE_BYTES / 1024} KB
                  </span>
                </label>
              </>
            )}
            <label className="text-sm font-semibold text-ink dark:text-ink">
              {promptKind === 'link' ? 'URL' : promptKind === 'image' ? 'หรือวางที่อยู่รูปภาพ' : 'ชื่อฟิลด์'}
              <input
                data-autofocus
                data-testid="editor-prompt-input"
                type={promptKind === 'field' ? 'text' : 'url'}
                value={promptValue}
                onChange={(event) => setPromptValue(event.target.value)}
                placeholder={promptKind === 'field' ? 'requester_name' : 'https://example.com'}
                className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-2 text-sm outline-none focus:border-primary-500 dark:border-hairline-control dark:bg-surface-page dark:text-ink"
              />
            </label>
            {imageError && <p role="alert" data-testid="editor-image-error" className="text-sm font-semibold text-rose-600 dark:text-rose-400">{imageError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setPromptKind(null)}>ยกเลิก</Button>
              <Button type="submit" size="sm" data-testid="editor-prompt-submit" disabled={!promptValue.trim()}>แทรก</Button>
            </div>
          </form>
        </FormModal>
      )}
    </div>
  );
}
