import { PageSections } from '../../components/ui/PageSections';
import { DataTable } from '../../components/table/DataTable';
import { RowActions } from '../../components/table/RowActions';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Clock3, ListChecks, Loader2, ShieldOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { PageTitle } from '../../components/ui/PageTitle';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { AccessRegistryEntry } from '../../types/accessRequests';
import { formatThaiDate } from '../../utils/date';
import { AccessCertificationCampaigns } from './AccessCertificationCampaigns';
import { DashboardRecordPreview } from '../dashboard/DashboardRecordPreview';

function StatusBadge({ status }: { status: AccessRegistryEntry['status'] }) {
  const tone = status === 'active' ? 'success' : status === 'scheduled' || status === 'suspended' ? 'warning' : 'secondary';
  const label = status === 'active' ? 'ใช้งาน' : status === 'scheduled' ? 'รอวันเริ่ม' : status === 'suspended' ? 'ระงับ (พ้นสภาพ)' : 'เพิกถอนแล้ว';
  return <Badge variant={tone}>{label}</Badge>;
}

function RevokeButton({ entryId }: { entryId: string }) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [showInput, setShowInput] = useState(false);

  const mutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/access-registry/${entryId}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'access-registry'] });
      setShowInput(false);
      setReason('');
    },
  });

  if (!showInput) {
    return (
      <button type="button" onClick={() => setShowInput(true)} className="text-xs text-red-600 hover:underline">
        เพิกถอน
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <input
        placeholder="เหตุผล"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="w-32 rounded-md border border-hairline-control px-2 py-1 text-xs dark:border-hairline-control dark:bg-surface-page"
      />
      <button
        type="button"
        disabled={!reason.trim() || mutation.isPending}
        onClick={() => mutation.mutate()}
        className="text-xs text-red-600 hover:underline disabled:opacity-40"
      >
        ยืนยัน
      </button>
      <button type="button" onClick={() => setShowInput(false)} className="text-xs text-ink-muted hover:underline">
        ยกเลิก
      </button>
    </div>
  );
}

function RegistrySection() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['admin', 'access-registry'],
    queryFn: () => apiFetch<AccessRegistryEntry[]>('/api/v1/access-registry'),
  });

  const reviewMutation = useMutation({
    mutationFn: (entryId: string) => apiFetch(`/api/v1/access-registry/${entryId}/review`, { method: 'POST' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['admin', 'access-registry'] }),
  });

  return (
    <Card>
      <CardHeader>ทะเบียนสิทธิ์ผู้ใช้งาน (RBAC Registry)</CardHeader>
      <CardBody>
        {query.isLoading && (
          <div className="flex justify-center py-8" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden="true" />
          </div>
        )}

        {query.isError && <p className="py-4 text-sm text-red-600" role="alert">{query.error instanceof Error ? query.error.message : 'โหลดทะเบียนสิทธิ์ไม่สำเร็จ กรุณาลองใหม่'}</p>}

        {query.data && query.data.length === 0 && (
          <EmptyState icon={<ListChecks className="h-10 w-10" aria-hidden="true" />} title="ยังไม่มีรายการสิทธิ์ในทะเบียน" />
        )}

        {query.data && query.data.length > 0 && (
          <div className="overflow-x-auto">
            <DataTable className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-ink-secondary dark:text-ink-muted">
                <tr>
                  <th className="px-2 py-2">ผู้ใช้</th>
                  <th className="px-2 py-2">ระบบงาน</th>
                  <th className="px-2 py-2">RBAC item / Actions</th>
                  <th className="px-2 py-2">Classification</th>
                  <th className="px-2 py-2">ผู้อนุมัติ / ผู้ดำเนินการ</th>
                  <th className="px-2 py-2">รอบทบทวนถัดไป</th>
                  <th className="px-2 py-2">สถานะ</th>
                  <th className="px-2 py-2 text-right">ดำเนินการ</th>
                </tr>
              </thead>
              <tbody>
                {query.data.map((entry) => (
                  <tr key={entry.id} className="border-t border-hairline-row dark:border-hairline">
                    <td className="px-2 py-2 text-ink dark:text-ink">{entry.user?.full_name ?? '—'}</td>
                    <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{entry.access_systems?.name ?? '—'}</td>
                      <td className="px-2 py-2">
                        <Badge variant="secondary">{entry.access_control_item?.name ?? entry.access_level ?? '—'}</Badge>
                        <div className="mt-1 text-xs text-ink-secondary dark:text-ink-muted">{entry.permission_actions.join(', ') || 'legacy'}</div>
                        {entry.temporary_access && <div className="mt-1 text-xs font-semibold text-amber-700 dark:text-amber-300">Temporary · {entry.expires_at ? formatThaiDate(entry.expires_at, 'd MMM yyyy HH:mm') : 'ไม่มีวันหมดอายุ'}</div>}
                      </td>
                      <td className="px-2 py-2 text-xs text-ink-secondary dark:text-ink-muted">
                        {entry.data_classification ?? '—'}{entry.privileged_access && <div className="font-semibold text-red-600">Privileged</div>}
                      </td>
                      <td className="px-2 py-2 text-xs text-ink-secondary dark:text-ink-muted">
                        <div>{entry.approver?.full_name ?? '—'}</div>
                        <div>→ {entry.operator?.full_name ?? entry.user?.full_name ?? '—'}</div>
                      </td>
                    <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">
                      {entry.next_review_due ? formatThaiDate(entry.next_review_due, 'd MMM yyyy') : '—'}
                    </td>
                    <td className="px-2 py-2">
                      <StatusBadge status={entry.status} />
                    </td>
                    <td className="px-2 py-2 text-right">
                      <RowActions
                        recordLabel={`${entry.user?.full_name ?? 'ผู้ใช้'} · ${entry.access_systems?.name ?? 'ระบบงาน'}`}
                        actions={[
                          {
                            kind: 'custom',
                            icon: CheckCircle2,
                            label: 'ทบทวนแล้ว',
                            permission: 'access_registry.manage',
                            hidden: entry.status !== 'active',
                            disabled: reviewMutation.isPending,
                            onClick: () => reviewMutation.mutate(entry.id),
                          },
                          { kind: 'node', permission: 'access_registry.manage', hidden: entry.status === 'revoked' || entry.status === 'suspended', node: <RevokeButton entryId={entry.id} /> },
                          { kind: 'delete', permission: 'access_registry.manage', deleteEndpoint: `/api/v1/record-deletions/access-registry/${entry.id}` },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </DataTable>
          </div>
        )}
      </CardBody>
    </Card>
  );
}

const deactivateSchema = z.object({
  userId: z.string().min(1, 'กรุณาเลือกผู้ใช้'),
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล'),
});

type DeactivateForm = z.infer<typeof deactivateSchema>;

function DeactivateEmployeeSection() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<DeactivateForm>({ resolver: zodResolver(deactivateSchema) });

  useEffect(() => {
    const timer = window.setTimeout(() => setAppliedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const usersQuery = useQuery({
    queryKey: ['admin', 'access-registry', 'deactivation-candidates', appliedSearch],
    queryFn: () => apiFetch<Array<{ id: string; full_name: string; email: string }>>(`/api/v1/access-registry/deactivation-candidates?search=${encodeURIComponent(appliedSearch)}`),
    enabled: appliedSearch.length >= 2 && appliedSearch === search.trim(),
  });

  const mutation = useMutation({
    mutationFn: (values: DeactivateForm) =>
      apiFetch<{ suspendedCount: number }>('/api/v1/access-registry/deactivate', { method: 'POST', body: JSON.stringify(values) }),
    onSuccess: (data) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'access-registry'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setResult(`ระงับบัญชีและสิทธิ์ ${data.suspendedCount} รายการเรียบร้อย`);
      setServerError(null);
      reset();
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'ระงับบัญชีไม่สำเร็จ'),
  });

  return (
    <Card>
      <CardHeader className="flex items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
        ระงับสิทธิ์ผู้พ้นสภาพ
      </CardHeader>
      <CardBody>
        <form data-ui="form-grid"
          onSubmit={handleSubmit((values) => mutation.mutate(values))}
          className="grid grid-cols-1 gap-3 sm:grid-cols-3"
          noValidate
        >
          <div>
            <label htmlFor="dea-search" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ค้นหาชื่อ อีเมล ชื่อบัญชี หรือรหัสพนักงาน</label>
            <input id="dea-search" type="search" value={search} onChange={(event) => { setSearch(event.target.value); setValue('userId', ''); }}
              className="mb-2 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
            <label htmlFor="dea-user" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
              ผู้ใช้ที่พ้นสภาพ
            </label>
            <select
              id="dea-user"
              className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('userId')}
            >
              <option value="">— เลือกผู้ใช้ —</option>
              {(appliedSearch === search.trim() ? usersQuery.data ?? [] : []).map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} ({u.email})
                </option>
              ))}
            </select>
            {search.trim().length < 2 && <p className="mt-1 text-xs text-ink-secondary">พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา</p>}
            {(usersQuery.isFetching || (search.trim().length >= 2 && appliedSearch !== search.trim())) && <p className="mt-1 text-xs text-ink-secondary" role="status">กำลังค้นหา...</p>}
            {appliedSearch === search.trim() && usersQuery.isError && <p className="mt-1 text-xs text-red-600" role="alert">{usersQuery.error instanceof Error ? usersQuery.error.message : 'ค้นหาผู้ใช้ไม่สำเร็จ'}</p>}
            {appliedSearch === search.trim() && usersQuery.data?.length === 0 && <p className="mt-1 text-xs text-ink-secondary">ไม่พบผู้ใช้ที่ตรงกับคำค้น</p>}
            {errors.userId && <p className="mt-1 text-xs text-red-600">{errors.userId.message}</p>}
          </div>

          <div className="sm:col-span-2">
            <label htmlFor="dea-reason" className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
              เหตุผล
            </label>
            <input
              id="dea-reason"
              className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('reason')}
            />
            {errors.reason && <p className="mt-1 text-xs text-red-600">{errors.reason.message}</p>}
          </div>

          {result && <p className="text-xs text-emerald-600 sm:col-span-3">{result}</p>}
          {serverError && <p className="text-xs text-red-600 sm:col-span-3">{serverError}</p>}

          <div className="sm:col-span-3">
            <Button type="submit" size="sm" variant="danger" isLoading={isSubmitting}>
              ระงับบัญชีและสิทธิ์ทั้งหมด
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

export function AccessRegistryPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission('access_registry.manage');
  const registryQuery = useQuery({
    queryKey: ['admin', 'access-registry'],
    queryFn: () => apiFetch<AccessRegistryEntry[]>('/api/v1/access-registry'),
  });
  const registry = registryQuery.data ?? [];

  return (
    <div className="flex flex-col gap-4">
      <DashboardRecordPreview<AccessRegistryEntry> endpoint="/api/v1/access-registry" title={(entry) => `${entry.user?.full_name ?? 'ผู้ใช้'} · ${entry.access_systems?.name ?? 'สิทธิ์ระบบงาน'}`} fields={(entry) => [
        { label: 'ผู้ใช้', value: entry.user?.full_name },
        { label: 'ระบบงาน', value: entry.access_systems?.name },
        { label: 'สิทธิ์', value: entry.access_control_item?.name ?? entry.access_level },
        { label: 'การดำเนินการที่อนุญาต', value: entry.permission_actions.join(', ') },
        { label: 'สถานะ', value: <StatusBadge status={entry.status} /> },
        { label: 'รอบทบทวนถัดไป', value: entry.next_review_due ? formatThaiDate(entry.next_review_due) : '—' },
        { label: 'เหตุผลทางธุรกิจ', value: entry.business_reason },
        { label: 'หมายเหตุ', value: entry.notes },
      ]} />
      <PageTitle eyebrow="บุคลากรและสิทธิ์ / ทะเบียนสิทธิ์ RBAC" title="ทะเบียนสิทธิ์ RBAC" description="ทบทวน/เพิกถอนสิทธิ์ที่ IT ให้ไว้ และระงับสิทธิ์เมื่อพนักงานพ้นสภาพ" />
      {registryQuery.data && <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard icon={<ListChecks className="h-5 w-5" />} label="สิทธิ์ในทะเบียน" value={registry.length} tone="primary" />
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="สิทธิ์ที่ใช้งาน" value={registry.filter((entry) => entry.status === 'active').length} tone="teal" />
        <StatCard icon={<Clock3 className="h-5 w-5" />} label="ถึงรอบทบทวน" value={registry.filter((entry) => entry.next_review_due && entry.next_review_due <= new Date().toISOString()).length} tone="amber" />
        <StatCard icon={<ShieldOff className="h-5 w-5" />} label="ระงับ/เพิกถอน" value={registry.filter((entry) => entry.status === 'revoked' || entry.status === 'suspended').length} tone="gray" />
      </div>}
      <PageSections label="หมวดทะเบียนสิทธิ์" sections={[
 { id: "registry", label: "ทะเบียนสิทธิ์", content: (<div className="min-w-0 space-y-4"><RegistrySection /></div>) },
 { id: "certification", label: "ทบทวนสิทธิ์", content: (<div className="min-w-0 space-y-4"><AccessCertificationCampaigns /></div>) },
 { id: "deactivate", label: "ระงับสิทธิ์", content: (<div className="min-w-0 space-y-4">{canManage && <DeactivateEmployeeSection />}</div>), hidden: !canManage },
]} />
    </div>
  );
}
