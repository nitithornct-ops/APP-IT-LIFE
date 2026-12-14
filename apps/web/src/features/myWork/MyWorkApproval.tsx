import { useQuery } from '@tanstack/react-query';
import { LoadingState } from '../../components/ui/AsyncState';
import { DetailModal } from '../../components/ui/Modal';
import { QueryError } from '../../components/ui/QueryError';
import { DataTable } from '../../components/table/DataTable';
import { apiFetch } from '../../services/apiClient';
import type { WorkflowApproval, WorkflowInstance } from '../../types/workflows';
import { ApprovalRow } from '../workflows/WorkflowsPage';

export default function MyWorkApproval({ id, onClose }: { id: string; onClose: () => void }) {
  const detail = useQuery({
    queryKey: ['workflows', 'my-work-approval', id],
    queryFn: () => apiFetch<{ approval: Pick<WorkflowApproval, 'id' | 'instance_id' | 'step_order' | 'status' | 'due_at' | 'can_act'>; instance: Pick<WorkflowInstance, 'record_label' | 'record_id' | 'module_key' | 'instance_code'> }>(`/api/v1/dashboard/my-work/workflow-approvals/${encodeURIComponent(id)}`),
  });
  return <DetailModal title="รายละเอียดงานอนุมัติ" description={detail.data?.instance.instance_code} onClose={onClose}>
    {detail.isPending && <LoadingState label="กำลังโหลดงานอนุมัติ" rows={2} />}
    {detail.isError && <QueryError title="โหลดงานอนุมัติไม่สำเร็จ" error={detail.error} onRetry={() => void detail.refetch()} isRetrying={detail.isFetching} />}
    {detail.data && <DataTable toolbar={false} pagination={false} showAllColumnsButton={false}>
      <thead><tr><th>รายการ</th><th>สถานะ</th><th>ครบกำหนด</th><th>ดำเนินการ</th></tr></thead>
      <tbody><ApprovalRow approval={detail.data.approval} instance={detail.data.instance} /></tbody>
    </DataTable>}
  </DetailModal>;
}
