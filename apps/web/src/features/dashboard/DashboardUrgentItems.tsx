import { AlertTriangle, ArrowRight, CheckCircle2 } from 'lucide-react';
import { DetailLink } from '../../components/ui/DetailLink';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { DashboardUrgentItem } from '../../types/dashboard';
import { formatThaiDate, formatThaiDateTime } from '../../utils/date';
import { dashboardDueLabel } from './dashboardDisplay';

export function DashboardUrgentItems({ items, total, leadDays }: { items: DashboardUrgentItem[]; total: number; leadDays: number }) {
  return <section aria-labelledby="dashboard-urgent-title" data-testid="dashboard-urgent-items">
    <Card className={`overflow-hidden ${total > 0 ? 'border-danger-100 dark:border-danger-700' : ''}`}>
      <CardHeader className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="dashboard-urgent-title" className="flex items-center gap-2 text-base font-bold">
          {total > 0 ? <AlertTriangle className="h-4 w-4 text-danger-700 dark:text-danger-100" aria-hidden="true" /> : <CheckCircle2 className="h-4 w-4 text-success-600" aria-hidden="true" />}
          งานที่ควรจัดการก่อน
        </h2>
        <span className="text-xs font-normal text-ink-secondary">{total > 0 ? `${total.toLocaleString('th-TH')} รายการเร่งด่วน · แสดง ${Math.min(items.length, 5)}` : 'ไม่พบรายการเร่งด่วน'}</span>
      </CardHeader>
      {items.length > 0 ? <ol className="divide-y divide-hairline-row">
        {items.slice(0, 5).map((item) => {
          const params = new URLSearchParams(item.path.split('?')[1] ?? '');
          params.set('fromDashboard', '1');
          params.set('dashboardRange', String(leadDays));
          return <li key={`${item.source}-${item.id}`}>
            <DetailLink to={`${item.path.split('?')[0]}?${params}`} aria-label={`${item.actionLabel ?? 'เปิดงาน'} ${item.title}`} className="flex min-h-16 items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-header focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-400 sm:items-center">
              <div className="min-w-0 flex-1">
                <span className="block break-words text-sm font-semibold text-ink">{item.title}</span>
                <span className="mt-1 block text-xs leading-5 text-ink-secondary">{item.source} · {item.reason}</span>
                {item.dueAt && <span className="mt-0.5 block text-xs text-ink-muted">ครบกำหนด {item.dueAt.length === 10 ? formatThaiDate(item.dueAt, 'd MMM yyyy') : formatThaiDateTime(item.dueAt)}</span>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-2 sm:flex-row sm:items-center">
                <StatusBadge display={{ label: item.daysRemaining === null ? 'เร่งด่วน' : dashboardDueLabel(item.daysRemaining, item.isOverdue), tone: item.tone === 'danger' ? 'danger' : 'warning' }} />
                <ArrowRight className="h-4 w-4 text-primary-600" aria-hidden="true" />
              </div>
            </DetailLink>
          </li>;
        })}
      </ol> : <CardBody className="py-3 text-sm text-ink-secondary" role="status">
        {total > 0 ? 'เปิดศูนย์งานเพื่อตรวจสอบรายละเอียดรายการเร่งด่วน' : 'ไม่มีงานเกินกำหนดหรือ Incident ระดับสูง/วิกฤตจากข้อมูลที่คุณเข้าถึงได้'}
      </CardBody>}
      {total > items.length && <div className="border-t border-hairline-row px-4 py-2">
        <DetailLink to="/my-work" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 dark:text-primary-300">เปิดศูนย์งาน <ArrowRight className="h-4 w-4" aria-hidden="true" /></DetailLink>
      </div>}
    </Card>
  </section>;
}
