import { AlertTriangle, ArrowRight, CheckCircle2, CircleHelp, Clock3, ShieldCheck } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { StatusBadge } from '../../components/ui/StatusBadge';
import type { BackupDashboardSummary } from '../../types/backupMonitoring';
import { formatThaiDate, formatThaiDateTime } from '../../utils/date';

export function BackupHealthCard({ summary }: { summary: BackupDashboardSummary }) {
  const hasPolicies = summary.total_systems > 0;
  const needsReview = Math.max(0, summary.total_systems - summary.successful_systems);
  const CurrentIcon = !hasPolicies ? CircleHelp : needsReview > 0 ? AlertTriangle : CheckCircle2;
  const currentStatus = !hasPolicies
    ? { label: 'ยังไม่มีระบบที่ติดตาม', tone: 'secondary' as const }
    : needsReview > 0
      ? { label: `ต้องตรวจสอบ ${needsReview.toLocaleString('th-TH')} ระบบ`, tone: 'warning' as const }
      : { label: 'ครบตามรอบทุกระบบ', tone: 'success' as const };
  const pendingRecovery = [...summary.recovery_due_items.map((item) => ({
    key: `recovery-${item.system_name}`,
    label: `${item.system_name} · ${item.reason}`,
  })), ...summary.dr_due_items.map((item) => ({
    key: `dr-${item.plan_name}`,
    label: `${item.plan_name} · DR Exercise เกินกำหนด`,
  }))];

  return <Card className="overflow-hidden" data-testid="dashboard-backup-health">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2">
      <span className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-primary-600" aria-hidden="true" />Backup &amp; Monitoring</span>
      <Link to="/backup-monitoring" className="inline-flex min-h-10 items-center gap-1 rounded-life px-2 text-xs font-semibold text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 dark:text-primary-300 dark:hover:bg-slate-700">
        เปิดศูนย์ Backup<ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </Link>
    </CardHeader>
    <CardBody>
      <div className="grid gap-3 md:grid-cols-3">
        <section aria-labelledby="dashboard-backup-current-title" className="min-w-0 rounded-lg border border-hairline px-3 py-3">
          <h3 id="dashboard-backup-current-title" className="text-xs font-semibold text-ink-secondary">Backup ล่าสุดตาม Policy</h3>
          <p className="mt-2 flex items-center gap-2 text-lg font-extrabold text-ink-heading">
            <CurrentIcon className={`h-5 w-5 shrink-0 ${!hasPolicies ? 'text-ink-muted' : needsReview > 0 ? 'text-warning-600' : 'text-success-600'}`} aria-hidden="true" />
            {hasPolicies ? `${summary.successful_systems.toLocaleString('th-TH')}/${summary.total_systems.toLocaleString('th-TH')} ระบบสำเร็จตามรอบ` : 'ยังไม่มีข้อมูลตาม Policy'}
          </p>
          <div className="mt-2"><StatusBadge display={currentStatus} /></div>
          <p className="mt-2 text-xs text-ink-secondary">
            {!hasPolicies ? 'ตั้งค่า Policy ในศูนย์ Backup เพื่อเริ่มติดตาม' : needsReview > 0 ? 'Backup ล่าสุดยังไม่สำเร็จหรือไม่ครบตามรอบ' : 'อ้างอิงผลล่าสุดและรอบที่กำหนดใน Policy'}
          </p>
          {summary.open_alert_count > 0 && <p className="mt-2 flex items-start gap-1.5 text-xs font-semibold text-warning-700 dark:text-warning-100"><AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />แจ้งเตือนที่ยังเปิด {summary.open_alert_count.toLocaleString('th-TH')} รายการ</p>}
        </section>

        <section aria-labelledby="dashboard-backup-history-title" className="min-w-0 rounded-lg border border-hairline px-3 py-3">
          <h3 id="dashboard-backup-history-title" className="text-xs font-semibold text-ink-secondary">ประวัติ Backup ที่ไม่สำเร็จ</h3>
          <p className="mt-2 text-lg font-extrabold text-ink-heading">{summary.failure_count.toLocaleString('th-TH')} ครั้ง</p>
          <p className="mt-1 text-xs text-ink-muted">จากประวัติที่โหลด ไม่ใช่สถานะล่าสุด</p>
          {summary.failure_items.slice(0, 2).map((item) => <p key={item.system_name} className="mt-2 break-words text-xs text-ink-secondary">
            <span className="font-semibold text-ink">{item.system_name}</span> · {item.result} {item.count.toLocaleString('th-TH')} ครั้ง
            <span className="block text-ink-muted">ล่าสุด {formatThaiDate(item.latest_date, 'd MMM yyyy')}</span>
          </p>)}
          {summary.failure_count === 0 && <p className="mt-2 text-xs text-ink-secondary">ไม่พบประวัติที่ไม่สำเร็จในข้อมูลที่โหลด</p>}
        </section>

        <section aria-labelledby="dashboard-backup-recovery-title" className="min-w-0 rounded-lg border border-hairline px-3 py-3">
          <h3 id="dashboard-backup-recovery-title" className="text-xs font-semibold text-ink-secondary">Recovery / DR ที่ต้องติดตาม</h3>
          {pendingRecovery.length > 0 ? <>
            <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-warning-700 dark:text-warning-100"><Clock3 className="h-4 w-4 shrink-0" aria-hidden="true" />มีรายการรอดำเนินการ</p>
            {pendingRecovery.slice(0, 2).map((item, index) => <p key={`${item.key}-${index}`} className="mt-2 break-words text-xs text-ink-secondary">{item.label}</p>)}
            {pendingRecovery.length > 2 && <p className="mt-2 text-xs text-ink-muted">เปิดศูนย์ Backup เพื่อดูรายการเพิ่มเติม</p>}
          </> : <p className="mt-2 text-sm text-ink-secondary">ไม่มีรายการค้างจากข้อมูลที่โหลด</p>}
        </section>
      </div>
      <p className="mt-3 text-xs text-ink-muted">ข้อมูล Backup ณ เวลา {formatThaiDateTime(summary.generated_at)}</p>
    </CardBody>
  </Card>;
}
