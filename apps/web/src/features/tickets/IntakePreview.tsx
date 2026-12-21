import { lazy, Suspense } from 'react';
import { Modal } from '../../components/ui/Modal';
import type { FormPageSettings } from '../../types/forms';
import type { PdfDocumentResult } from '../forms/PdfDocumentPreview';
import { sanitizeFormHtml } from '../../utils/formHtml';
import { TicketSheets } from './TicketSheets';

const TicketPdfPreview = lazy(() => import('../forms/PdfDocumentPreview'));
export type TicketPreview = PdfDocumentResult | { contentHtml: string; pageSettings: FormPageSettings };

export function IntakePreview({ data, title, onClose }: { data: TicketPreview; title: string; onClose: () => void }) {
  if ('pdfBase64' in data) return <Suspense fallback={<p role="status">กำลังเปิด PDF…</p>}>
    <TicketPdfPreview title={title} onClose={onClose} load={() => Promise.resolve(data)} />
  </Suspense>;
  return <Modal title={title} size="xl" onClose={onClose}>
    <div className="form-page-stack flex flex-col gap-6 overflow-auto bg-slate-100 p-3">
      <TicketSheets html={sanitizeFormHtml(data.contentHtml)} settings={data.pageSettings} />
    </div>
  </Modal>;
}
