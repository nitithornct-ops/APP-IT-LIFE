import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import type { TicketDetail } from '../../types/tickets';
import { formatThaiDate } from '../../utils/date';
import { getTicketFlowIndex, isTicketFlowInterrupted, TICKET_FLOW_STEPS, ticketNextAction } from './ticketFlow';
import { ticketStatusLabel } from './ticketDisplay';

export function TicketProgress({ ticket }: { ticket: TicketDetail }) {
  const [expanded, setExpanded] = useState(false);
  const stepsId = useId();
  const currentStep = getTicketFlowIndex(ticket.status, ticket.worklogs);
  const interrupted = isTicketFlowInterrupted(ticket.status);

  return (
    <section data-ui="card" aria-label="ความคืบหน้าการแจ้งซ่อม" className="rounded-xl border border-hairline bg-surface p-3 sm:p-4 dark:border-hairline dark:bg-surface">
      <button type="button" aria-expanded={expanded} aria-controls={stepsId} onClick={() => setExpanded(value => !value)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-lg text-left text-sm font-semibold text-primary-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-500 sm:hidden dark:text-primary-200">
        <span>{interrupted ? ticketStatusLabel[ticket.status] : `ขั้นตอน ${currentStep + 1}/${TICKET_FLOW_STEPS.length} · ${TICKET_FLOW_STEPS[currentStep].label}`}</span>
        <span className="inline-flex shrink-0 items-center gap-1 text-xs">{expanded ? 'ย่อขั้นตอน' : 'ดูทุกขั้นตอน'}<ChevronDown aria-hidden="true" className={`h-4 w-4 ${expanded ? 'rotate-180' : ''}`} /></span>
      </button>
      <div id={stepsId} className={expanded ? 'block' : 'hidden sm:block'}>
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {TICKET_FLOW_STEPS.map((step, index) => <li key={step.label} aria-current={!interrupted && index === currentStep ? 'step' : undefined} className={`rounded-lg px-3 py-2 text-sm ${index <= currentStep ? 'bg-primary-50 text-primary-800 dark:bg-primary-950 dark:text-primary-200' : 'bg-surface-header text-ink-secondary dark:bg-surface-page'}`}><span className="font-semibold">{index + 1}. {step.label}</span></li>)}
        </ol>
        <p className="mt-2 text-sm text-ink-secondary">ผู้รับผิดชอบ: {ticket.assignee?.full_name ?? ticket.assignee_name_snapshot ?? 'รอมอบหมาย'} · กำหนดแก้ไข: {ticket.due_at ? formatThaiDate(ticket.due_at, 'd MMM yyyy HH:mm') : 'ยังไม่กำหนด'}</p>
      </div>
      <p className="mt-2 text-sm font-semibold text-ink dark:text-ink">{ticketNextAction(ticket.status)}</p>
      {ticket.waiting_reason && <p className="mt-2 text-sm text-amber-700 dark:text-amber-300">{ticket.waiting_reason}{ticket.waiting_follow_up_at ? ` · ติดตาม ${formatThaiDate(ticket.waiting_follow_up_at, 'd MMM yyyy HH:mm')}` : ''}</p>}
    </section>
  );
}
