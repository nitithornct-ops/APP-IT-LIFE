import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { DataTable } from '../../components/table/DataTable';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { CollapsibleSection } from '../../components/ui/CollapsibleSection';
import { DetailModal, FormModal, StatusModal } from '../../components/ui/Modal';
import { QueryError } from '../../components/ui/QueryError';
import { apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { ReportKey, ReportSchedule, ReportScheduleRun, ReportSnapshotDetail, ReportSnapshotSummary } from '../../types/reports';
import { formatThaiDateTime } from '../../utils/date';
import { downloadCsv, downloadPdf } from './reportDownloads';
import { reportCell } from './reportDisplay';

const fieldClass = 'mt-1 w-full rounded-lg border border-hairline-control bg-surface px-3 py-2 text-sm font-normal';

function ScheduleEditor({ schedule, driveEnabled, onClose }: { schedule: ReportSchedule; driveEnabled: boolean; onClose: () => void }) {
  const queryClient = useQueryClient();
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(schedule.name);
  const [hour, setHour] = useState(schedule.runHour);
  const [frequency, setFrequency] = useState(schedule.frequency);
  const [dayOfWeek, setDayOfWeek] = useState(schedule.dayOfWeek ?? 1);
  const [dayOfMonth, setDayOfMonth] = useState(schedule.dayOfMonth ?? 1);
  const [format, setFormat] = useState(schedule.format);
  const [saveToDrive, setSaveToDrive] = useState(schedule.saveToDrive);
  const mutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/reports/schedules/${schedule.id}`, { method: 'PATCH', body: JSON.stringify({
      name: name.trim(), runHour: hour, frequency, ...(frequency === 'weekly' ? { dayOfWeek } : { dayOfMonth }), format, saveToDrive: format !== 'PRINT' && saveToDrive,
    }) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['reports', 'schedules'] }); onClose(); },
  });
  return <FormModal title="แก้ไขกำหนดการรายงาน" description={schedule.name} closeDisabled={mutation.isPending} initialFocusRef={nameInputRef} onClose={onClose}>
    <form className="grid gap-4 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); mutation.mutate(); }}>
      <label className="text-sm font-semibold sm:col-span-2">ชื่อกำหนดการ<input ref={nameInputRef} required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} className={fieldClass} /></label>
      <label className="text-sm font-semibold">ความถี่<select value={frequency} onChange={(event) => setFrequency(event.target.value as ReportSchedule['frequency'])} className={fieldClass}><option value="monthly">รายเดือน</option><option value="weekly">รายสัปดาห์</option></select></label>
      {frequency === 'weekly' ? <label className="text-sm font-semibold">วันในสัปดาห์<select value={dayOfWeek} onChange={(event) => setDayOfWeek(Number(event.target.value))} className={fieldClass}>{['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>
        : <label className="text-sm font-semibold">วันที่ของเดือน<input type="number" required min={1} max={31} value={dayOfMonth} onChange={(event) => setDayOfMonth(Number(event.target.value))} className={fieldClass} /><span className="mt-1 block text-xs font-normal text-ink-muted">เดือนที่ไม่มีวันที่เลือกจะใช้วันสุดท้ายของเดือน</span></label>}
      <label className="text-sm font-semibold">เวลาที่สร้าง (ชั่วโมง)<input type="number" required min={0} max={23} value={hour} onChange={(event) => setHour(Number(event.target.value))} className={fieldClass} /><span className="text-xs font-normal text-ink-muted">เขตเวลา {schedule.timezone}</span></label>
      <label className="text-sm font-semibold">รูปแบบ<select value={format} onChange={(event) => setFormat(event.target.value as ReportSchedule['format'])} className={fieldClass}><option value="PDF">PDF</option><option value="CSV">CSV / Google Sheets</option><option value="PRINT">เก็บ Snapshot</option></select></label>
      {(driveEnabled || schedule.saveToDrive) && <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={saveToDrive} disabled={format === 'PRINT'} onChange={(event) => setSaveToDrive(event.target.checked)} />เก็บสำเนาลง Google Drive</label>}
      {mutation.isError && <div className="sm:col-span-2"><QueryError error={mutation.error} /></div>}
      <div className="flex gap-2 sm:col-span-2"><Button type="submit" isLoading={mutation.isPending} disabled={!name.trim()}>บันทึกกำหนดการ</Button><Button variant="outline" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button></div>
    </form>
  </FormModal>;
}

function SnapshotViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const { hasPermission } = useAuth();
  const query = useQuery({ queryKey: ['reports', 'snapshot', id], queryFn: () => apiFetch<ReportSnapshotDetail>(`/api/v1/reports/snapshots/${id}`) });
  const csv = useMutation({ mutationFn: () => apiFetch<{ filename: string; csv: string }>(`/api/v1/reports/snapshots/${id}/exports/csv`, { method: 'POST' }, { successMessage: 'ส่งออก CSV ของ Snapshot แล้ว' }), onSuccess: (result) => downloadCsv(result.filename, result.csv) });
  const pdf = useMutation({ mutationFn: () => apiFetch<{ filename: string; pdfBase64: string }>(`/api/v1/reports/snapshots/${id}/exports/pdf`, { method: 'POST' }, { successMessage: 'ส่งออก PDF ของ Snapshot แล้ว' }), onSuccess: (result) => downloadPdf(result.filename, result.pdfBase64) });
  const dataset = query.data?.dataset;
  return <DetailModal title="Snapshot รายงาน" description={query.data?.title} size="xl" onClose={onClose}>
    {query.isFetching && <p role="status">กำลังตรวจสิทธิ์และโหลด Snapshot...</p>}
    {query.isError && <QueryError error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />}
    {!query.isFetching && !query.isError && query.data && dataset && <div className="space-y-4" data-testid="report-snapshot-detail">
      <p className="text-sm text-ink-secondary">บันทึกเมื่อ {formatThaiDateTime(query.data.generatedAt)} · ข้อมูล ณ เวลาที่บันทึก</p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{dataset.metrics.map((metric) => <div key={metric.label} className="rounded-lg border border-hairline p-3"><p className="text-xs text-ink-muted">{metric.label}</p><p className="text-xl font-bold">{metric.value}</p></div>)}</div>
      {hasPermission('report.export') && <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" isLoading={csv.isPending} onClick={() => csv.mutate()}>ดาวน์โหลด CSV ของ Snapshot</Button><Button size="sm" variant="outline" isLoading={pdf.isPending} onClick={() => pdf.mutate()}>ดาวน์โหลด PDF ของ Snapshot</Button></div>}
      {(csv.isError || pdf.isError) && <QueryError error={csv.error ?? pdf.error} />}
      {'rows' in dataset ? <div className="overflow-x-auto"><DataTable currentPageExport={false} className="min-w-full text-left text-xs"><thead><tr>{dataset.columns.map((column) => <th key={column.key} className="whitespace-nowrap px-3 py-2">{column.label}</th>)}</tr></thead><tbody>{dataset.rows.map((row, index) => <tr key={`${String(row.source)}-${String(row.id ?? index)}`}>{dataset.columns.map((column) => <td key={column.key} className="max-w-64 break-words px-3 py-2">{reportCell(row[column.key])}</td>)}</tr>)}</tbody></DataTable>{!dataset.rows.length && <p className="py-4 text-sm text-ink-muted">Snapshot นี้ไม่มีรายการ</p>}</div>
        : <div className="space-y-2">{dataset.sections.map((section) => <div key={section.key} className="rounded-lg border border-hairline p-3"><p className="font-semibold">{section.label} · {section.totalRows} รายการ</p>{section.alerts.map((alert) => <p key={alert} className="mt-1 text-sm text-amber-700">{alert}</p>)}</div>)}</div>}
    </div>}
  </DetailModal>;
}

function ScheduleRuns({ scheduleId, onOpenSnapshot }: { scheduleId: string; onOpenSnapshot: (id: string) => void }) {
  const query = useQuery({ queryKey: ['reports', 'schedule-runs', scheduleId], queryFn: () => apiFetch<ReportScheduleRun[]>(`/api/v1/reports/schedules/${scheduleId}/runs`) });
  return <div className="mt-3 space-y-2 border-t border-hairline pt-3" data-testid="report-schedule-runs">
    {query.isLoading && <p role="status" className="text-sm">กำลังโหลดผลการสร้างรายงาน...</p>}
    {query.isError && <QueryError error={query.error} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />}
    {query.data?.length === 0 && <p className="text-sm text-ink-muted">ยังไม่มีประวัติการสร้างรายงาน</p>}
    {query.data?.map((run) => <div key={run.id} className="rounded-lg bg-surface-header p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2"><span>{formatThaiDateTime(run.scheduledFor)}</span><Badge variant={run.status === 'succeeded' ? 'success' : run.status === 'failed' ? 'danger' : 'warning'}>{run.status === 'succeeded' ? 'สำเร็จ' : run.status === 'failed' ? 'ไม่สำเร็จ' : 'กำลังดำเนินการ'}</Badge></div>
      {run.errorMessage && <p role="alert" className="mt-2 break-words text-xs text-red-700">{run.errorMessage}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">{run.snapshotId && <Button size="sm" variant="outline" onClick={() => onOpenSnapshot(run.snapshotId!)}>เปิด Snapshot ของรอบนี้</Button>}{run.artifactDriveUrl?.startsWith('https://') && <a href={run.artifactDriveUrl} target="_blank" rel="noreferrer" className="text-xs font-semibold text-primary-700 underline">เปิดสำเนาใน Drive</a>}</div>
    </div>)}
    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>รีเฟรชผลการสร้าง</Button>
  </div>;
}

export function ReportHistoryPanel({ reportKey, driveEnabled }: { reportKey: ReportKey | 'executive-pack'; driveEnabled: boolean }) {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const [editing, setEditing] = useState<ReportSchedule | null>(null);
  const [cancelling, setCancelling] = useState<ReportSchedule | null>(null);
  const [expandedRun, setExpandedRun] = useState<string | null>(null);
  const [snapshotId, setSnapshotId] = useState<string | null>(null);
  const snapshots = useQuery({ queryKey: ['reports', 'snapshots', reportKey], queryFn: () => apiFetch<ReportSnapshotSummary[]>(`/api/v1/reports/snapshots?reportKey=${reportKey}`) });
  const schedules = useQuery({ queryKey: ['reports', 'schedules'], queryFn: () => apiFetch<ReportSchedule[]>('/api/v1/reports/schedules') });
  const update = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) => apiFetch(`/api/v1/reports/schedules/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled }) }, { successMessage: enabled ? 'เปิดกำหนดการรายงานแล้ว' : 'พักกำหนดการรายงานแล้ว' }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['reports', 'schedules'] }); },
  });
  const cancel = useMutation({
    mutationFn: (id: string) => apiFetch(`/api/v1/reports/schedules/${id}`, { method: 'DELETE' }, { successMessage: 'ยกเลิกกำหนดการรายงานแล้ว' }),
    onSuccess: () => { setCancelling(null); void queryClient.invalidateQueries({ queryKey: ['reports', 'schedules'] }); },
  });
  const items = schedules.data?.filter((item) => item.reportKey === reportKey) ?? [];
  return <CollapsibleSection title={reportKey === 'executive-pack' ? 'ประวัติและกำหนดการ Executive Pack' : 'ประวัติและกำหนดการรายงาน'}>
    <div className="space-y-5" data-testid={`report-history-${reportKey}`}>
      <section className="space-y-2" aria-label="กำหนดการของฉัน"><h3 className="font-semibold">กำหนดการของฉัน</h3>
        {schedules.isLoading && <p role="status" className="text-sm">กำลังโหลดกำหนดการ...</p>}
        {schedules.isError && <QueryError error={schedules.error} onRetry={() => void schedules.refetch()} isRetrying={schedules.isFetching} />}
        {!schedules.isLoading && !schedules.isError && !items.length && <p className="text-sm text-ink-muted">ยังไม่มีกำหนดการสำหรับรายงานนี้</p>}
        {items.map((schedule) => <div key={schedule.id} className="rounded-lg border border-hairline p-3" data-testid={`report-schedule-${schedule.id}`}>
          <div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><p className="break-words font-semibold">{schedule.name}</p><p className="mt-1 text-xs text-ink-muted">{schedule.frequency === 'monthly' ? `ทุกวันที่ ${schedule.dayOfMonth}` : `ทุกวัน${['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'][schedule.dayOfWeek ?? 1]}`} · {String(schedule.runHour).padStart(2, '0')}:00 ({schedule.timezone}) · {schedule.format}{schedule.saveToDrive ? ' · Drive' : ' · Snapshot ในระบบ'}</p>{schedule.enabled && !schedule.archivedAt && <p className="mt-1 text-xs text-ink-secondary">ครั้งถัดไป {formatThaiDateTime(schedule.nextRunAt)}</p>}</div><Badge variant={schedule.archivedAt ? 'secondary' : schedule.enabled ? 'success' : 'warning'}>{schedule.archivedAt ? 'ยกเลิกแล้ว' : schedule.enabled ? 'เปิดใช้งาน' : 'พักกำหนดการ'}</Badge></div>
          <div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="outline" aria-expanded={expandedRun === schedule.id} onClick={() => setExpandedRun(expandedRun === schedule.id ? null : schedule.id)}>ดูผลการสร้างรายงาน</Button>{hasPermission('report.schedule') && !schedule.archivedAt && <><Button size="sm" variant="outline" disabled={update.isPending} onClick={() => setEditing(schedule)}>แก้ไขกำหนดการ</Button><Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: schedule.id, enabled: !schedule.enabled })}>{schedule.enabled ? 'พักกำหนดการ' : 'เปิดกำหนดการ'}</Button><Button size="sm" variant="danger" disabled={update.isPending} onClick={() => { cancel.reset(); setCancelling(schedule); }}>ยกเลิกกำหนดการ</Button></>}</div>
          {expandedRun === schedule.id && <ScheduleRuns scheduleId={schedule.id} onOpenSnapshot={setSnapshotId} />}
        </div>)}
        {update.isError && <QueryError error={update.error} />}
      </section>
      <section className="space-y-2" aria-label="Snapshot ของฉัน"><h3 className="font-semibold">Snapshot ของฉัน</h3><p className="text-xs text-ink-muted">แสดงล่าสุด 100 รายการที่ยังมีสิทธิ์เข้าถึง</p>
        {snapshots.isLoading && <p role="status" className="text-sm">กำลังโหลด Snapshot...</p>}
        {snapshots.isError && <QueryError error={snapshots.error} onRetry={() => void snapshots.refetch()} isRetrying={snapshots.isFetching} />}
        {snapshots.data?.length === 0 && <p className="text-sm text-ink-muted">ยังไม่มี Snapshot สำหรับรายงานนี้</p>}
        <div className="max-h-80 space-y-2 overflow-y-auto">{snapshots.data?.map((snapshot) => <div key={snapshot.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline p-3"><div className="min-w-0"><p className="break-words text-sm font-semibold">{snapshot.title}</p><p className="text-xs text-ink-muted">{formatThaiDateTime(snapshot.generatedAt)}</p></div><Button size="sm" variant="outline" onClick={() => setSnapshotId(snapshot.id)}>เปิด Snapshot</Button></div>)}</div>
      </section>
      {editing && <ScheduleEditor schedule={editing} driveEnabled={driveEnabled} onClose={() => setEditing(null)} />}
      {cancelling && <StatusModal title="ยกเลิกกำหนดการรายงาน" description={cancelling.name} closeDisabled={cancel.isPending} onClose={() => setCancelling(null)} footer={<><Button variant="outline" disabled={cancel.isPending} onClick={() => setCancelling(null)}>กลับ</Button><Button variant="danger" isLoading={cancel.isPending} onClick={() => cancel.mutate(cancelling.id)}>ยืนยันยกเลิกกำหนดการ</Button></>}><p className="text-sm">หยุดสร้างรายงานรอบถัดไป โดยเก็บประวัติผลการสร้างและ Snapshot ไว้ตรวจสอบย้อนหลัง</p>{cancel.isError && <QueryError error={cancel.error} />}</StatusModal>}
      {snapshotId && <SnapshotViewer id={snapshotId} onClose={() => setSnapshotId(null)} />}
    </div>
  </CollapsibleSection>;
}
