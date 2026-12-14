import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmModal } from '../../components/ui/Modal';
import { useState } from 'react';
import { apiFetch } from '../../services/apiClient';
import type { EmployeeLifecycleAction, EmployeeLifecycleEvent, EmployeeLifecycleResult } from '../../types/admin';
import { LifecycleResultPanel } from './LifecycleResultPanel';

export function LifecycleHistoryItem({ event, actions }: { event: EmployeeLifecycleEvent; actions: EmployeeLifecycleAction[] }) {
  const queryClient = useQueryClient();
  const [confirmCancel, setConfirmCancel] = useState(false);
  const retry = useMutation({
    mutationFn: () => apiFetch<EmployeeLifecycleResult>(`/api/v1/employees/${event.employee_id}/lifecycle/${event.id}/retry`, { method: 'POST' }, { silent: true }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['employee-lifecycle', event.employee_id] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'employees'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'employees-overview'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
  });
  const cancel = useMutation({
    mutationFn: () => apiFetch<EmployeeLifecycleResult>(`/api/v1/employees/${event.employee_id}/lifecycle/${event.id}/cancel`, { method: 'POST' }, { silent: true }),
    onSuccess: () => {
      setConfirmCancel(false);
      void queryClient.invalidateQueries({ queryKey: ['employee-lifecycle', event.employee_id] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'employees-overview'] });
    },
  });
  const result = cancel.data ?? retry.data ?? { event, actions, scheduled: event.status === 'PENDING' && !event.execution_applied_at };
  return <details className="rounded-lg border border-hairline p-3 dark:border-hairline">
    <summary className="cursor-pointer text-sm font-medium text-ink dark:text-ink">
      {{ JOINER: 'รับเข้าทำงาน', MOVER: 'ย้ายหน่วยงาน / ตำแหน่ง', LEAVER: 'พ้นสภาพ' }[event.event_type]} · {event.effective_date}
      {' '}<Badge variant={result.event.status === 'COMPLETED' ? 'success' : result.event.status === 'FAILED' ? 'danger' : 'warning'}>
        {result.event.status === 'CANCELLED' ? 'ยกเลิกแล้ว' : result.event.status === 'COMPLETED' ? 'สำเร็จ' : result.event.status === 'FAILED' ? 'ต้องดำเนินการต่อ' : result.scheduled ? 'ตั้งเวลาแล้ว' : 'รอติดตาม'}
      </Badge>
    </summary>
    <div className="mt-3 space-y-3">
      <p className="text-xs text-ink-secondary">{event.reason}</p>
      <LifecycleResultPanel result={result} />
      {event.command_payload && result.event.status === 'FAILED' && <Button size="sm" onClick={() => retry.mutate()} isLoading={retry.isPending}>ลองดำเนินการใหม่</Button>}
      {event.command_payload && !result.event.execution_applied_at && ['PENDING', 'FAILED'].includes(result.event.status) && <Button size="sm" variant="danger" onClick={() => setConfirmCancel(true)}>ยกเลิกกำหนดการ</Button>}
      {retry.isError && <p role="alert" className="text-sm text-red-600">{retry.error.message}</p>}
      {confirmCancel && <ConfirmModal title="ยกเลิกกำหนดการ" description="รายการนี้จะไม่ดำเนินการเมื่อถึงวันที่กำหนด และจะเก็บประวัติการยกเลิกไว้" tone="danger" confirmLabel="ยืนยันยกเลิกกำหนดการ" isPending={cancel.isPending} onConfirm={() => cancel.mutate()} onClose={() => setConfirmCancel(false)}>
        {cancel.isError && <p role="alert" className="text-sm text-red-600">{cancel.error.message}</p>}
      </ConfirmModal>}
    </div>
  </details>;
}
