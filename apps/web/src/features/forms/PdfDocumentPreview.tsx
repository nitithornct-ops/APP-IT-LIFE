import { useEffect, useRef, useState } from 'react';
import { Modal } from '../../components/ui/Modal';
import { Button } from '../../components/ui/Button';

export interface PdfDocumentResult { filename: string; pdfBase64: string; snapshotHash?: string | null; issued?: boolean }

/** Render the actual API-generated file; downloading uses these same bytes. */
export default function PdfDocumentPreview({ load, onClose, title = 'เอกสาร PDF', inline = false }: {
  load: () => Promise<PdfDocumentResult>; onClose: () => void; title?: string; inline?: boolean;
}) {
  const loader = useRef(load);
  const [revision, setRevision] = useState(0);
  const [document, setDocument] = useState<{ url: string; pages: string[]; result: PdfDocumentResult } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setError(''); setDocument(null);
    async function render() {
      try {
        const [result, { PDFDocument }, { createThumbnailRenderer }] = await Promise.all([loader.current(), import('pdf-lib'), import('../pdfTools/pdfThumbnails')]);
        const bytes = Uint8Array.from(atob(result.pdfBase64), (character) => character.charCodeAt(0));
        const pdf = await PDFDocument.load(bytes);
        const renderer = await createThumbnailRenderer(bytes);
        const pages: string[] = [];
        try {
          for (let index = 0; index < pdf.getPageCount(); index += 1) {
            if (!active) return;
            pages.push(await renderer.render(index, 794));
          }
        } finally { renderer.destroy(); }
        if (!active) return;
        url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        setDocument({ url, pages, result });
      } catch (cause) { if (active) setError(cause instanceof Error ? cause.message : 'โหลด PDF ไม่สำเร็จ'); }
    }
    void render();
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [revision]);
  const footer = document && <div className="flex flex-wrap gap-2">
    <a className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold" href={document.url} download={document.result.filename}>ดาวน์โหลด PDF</a>
    <a className="inline-flex min-h-11 items-center rounded-lg border px-4 text-sm font-semibold" href={document.url} target="_blank" rel="noopener noreferrer">เปิด PDF / พิมพ์</a>
  </div>;
  const content = error ? <div role="alert"><p className="mb-3 text-sm text-rose-600">{error}</p><Button onClick={() => setRevision((value) => value + 1)}>ลองใหม่</Button></div> : !document ? <p role="status">กำลังสร้างและเปิดเอกสาร PDF…</p> : <>
      <p className="mb-3 text-sm">{document.result.filename} · {document.pages.length} หน้า{document.result.snapshotHash ? ' · เอกสารที่ออกแล้ว' : ' · ตัวอย่างก่อนออกเอกสาร'}</p>
      <div className="h-[65vh] space-y-3 overflow-auto bg-surface-header p-2" aria-label="หน้าเอกสาร PDF">
        {document.pages.map((src, index) => <img key={index} src={src} alt={`เอกสาร PDF หน้า ${index + 1}`} className="mx-auto h-auto w-full max-w-[794px] border bg-surface" />)}
      </div>
    </>;
  if (inline) return <section data-testid="ticket-form-page" className="space-y-3 rounded-xl border bg-surface p-3 dark:bg-surface">{footer}{content}</section>;
  return <Modal title={title} size="xl" onClose={onClose} contentPadding="compact" footer={footer}>{content}</Modal>;
}
