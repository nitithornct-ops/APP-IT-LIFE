import { DataTable, TablePagination } from '../../components/table/DataTable';
import { useTableParams } from '../../hooks/useTableParams';
import { ExportCsvButton } from '../../components/table/ExportCsvButton';
import { RowActions } from '../../components/table/RowActions';
import { DeleteUserModal } from './DeleteUserModal';
import { ConfirmModal, DeleteConfirmModal, DetailModal, FormModal } from '../../components/ui/Modal';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Check, CheckCircle2, Eye, EyeOff, KeyRound, Layers3, Loader2, Plus, RefreshCw, ShieldAlert, ShieldCheck, UserCog, UserMinus, UserPlus, UsersRound, X, XCircle } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { RequirePermission } from '../../components/RequirePermission';
import { StatCard } from '../../components/ui/Card';
import { PageTitle } from '../../components/ui/PageTitle';
import { QueryError } from '../../components/ui/QueryError';
import { useAuth } from '../../stores/authContext';
import { ApiError, apiFetch, showToast } from '../../services/apiClient';
import type {
  Department,
  PaginatedResult,
  Permission,
  PermissionOverride,
  Position,
  Role,
  AccessGroup,
  AccessGroupMembership,
  EffectivePermission,
  UserListItem,
  UserAccessReview,
  UserRoleAssignment,
} from '../../types/admin';
import { formatThaiDate, formatThaiDateTime } from '../../utils/date';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';

const overrideSchema = z.object({
  permissionId: z.string().min(1, 'กรุณาเลือกสิทธิ์'),
  effect: z.enum(['allow', 'deny']),
  reason: z.string().trim().min(1, 'กรุณาระบุเหตุผล'),
  endAt: z.string().optional(),
  temporaryAccess: z.boolean().optional(),
});

type OverrideForm = z.infer<typeof overrideSchema>;

function UserPermissionOverridesPanel({ userId, allPermissions }: { userId: string; allPermissions: Permission[] }) {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const queryKey = ['admin', 'users', userId, 'permission-overrides'];

  const overridesQuery = useQuery({
    queryKey,
    queryFn: () => apiFetch<PermissionOverride[]>(`/api/v1/permission-overrides?userId=${userId}`),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<OverrideForm>({ resolver: zodResolver(overrideSchema), defaultValues: { effect: 'deny', temporaryAccess: false } });

  const createMutation = useMutation({
    mutationFn: (values: OverrideForm) =>
      apiFetch('/api/v1/permission-overrides', {
        method: 'POST',
        body: JSON.stringify({ userId, ...values, endAt: values.endAt || undefined, temporaryAccess: Boolean(values.temporaryAccess || values.endAt) }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      reset();
      setShowCreate(false);
      setServerError(null);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'บันทึก override ไม่สำเร็จ'),
  });

  const toggleStatusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'inactive' }) =>
      apiFetch(`/api/v1/permission-overrides/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey }),
  });

  const decisionMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiFetch(`/api/v1/permission-overrides/${id}/decision`, {
        method: 'PATCH',
        body: JSON.stringify({ decision }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId, 'effective-permissions'] });
    },
  });

  return (
    <div className="border-t border-hairline-row bg-surface-header p-4 dark:border-hairline dark:bg-surface-page/50">
      <div className="mb-2 flex items-center justify-between">
        <p className="flex items-center gap-1 text-xs font-medium text-ink-secondary dark:text-ink-muted">
          <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
          สิทธิ์ยกเว้นรายบุคคล (Permission Override) — มีผลเหนือบทบาทเสมอ
        </p>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="flex items-center gap-1 text-xs text-primary-700 hover:underline dark:text-primary-300"
        >
          <Plus className="h-3 w-3" aria-hidden="true" />
          เพิ่ม override
        </button>
      </div>

      {showCreate && (
        <form data-ui="form-grid"
          onSubmit={handleSubmit((values) => createMutation.mutate(values))}
          className="mb-3 grid grid-cols-1 gap-2 rounded-md border border-hairline bg-surface p-3 sm:grid-cols-2 dark:border-hairline dark:bg-surface"
          noValidate
        >
          <div>
            <label htmlFor={`ov-perm-${userId}`} className="mb-1 block text-xs text-ink-secondary dark:text-ink-muted">
              สิทธิ์
            </label>
            <select
              id={`ov-perm-${userId}`}
              className="w-full rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('permissionId')}
            >
              <option value="">— เลือกสิทธิ์ —</option>
              {allPermissions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.key}
                </option>
              ))}
            </select>
            {errors.permissionId && <p className="mt-1 text-xs text-red-600">{errors.permissionId.message}</p>}
          </div>

          <div>
            <label htmlFor={`ov-effect-${userId}`} className="mb-1 block text-xs text-ink-secondary dark:text-ink-muted">
              ผล
            </label>
            <select
              id={`ov-effect-${userId}`}
              className="w-full rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('effect')}
            >
              <option value="deny">DENY (ปิดสิทธิ์)</option>
              <option value="allow">ALLOW (เปิดสิทธิ์เพิ่ม)</option>
            </select>
          </div>

          <div className="sm:col-span-2">
            <label htmlFor={`ov-reason-${userId}`} className="mb-1 block text-xs text-ink-secondary dark:text-ink-muted">
              เหตุผล
            </label>
            <input
              id={`ov-reason-${userId}`}
              className="w-full rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('reason')}
            />
            {errors.reason && <p className="mt-1 text-xs text-red-600">{errors.reason.message}</p>}
          </div>

          <div>
            <label htmlFor={`ov-end-${userId}`} className="mb-1 block text-xs text-ink-secondary dark:text-ink-muted">
              สิ้นสุด (ถ้ามี)
            </label>
            <input
              id={`ov-end-${userId}`}
              type="date"
              className="w-full rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('endAt')}
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-ink-secondary dark:text-ink-muted">
            <input type="checkbox" className="rounded border-hairline-control" {...register('temporaryAccess')} />
            Temporary access (requires expiry)
          </label>

          {serverError && <p className="text-xs text-red-600 sm:col-span-2">{serverError}</p>}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={isSubmitting}
              className="flex items-center gap-2 rounded-md bg-primary-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-800 disabled:opacity-60"
            >
              {isSubmitting && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              บันทึก
            </button>
          </div>
        </form>
      )}

      {overridesQuery.data && overridesQuery.data.length === 0 && (
        <p className="text-xs text-ink-muted">ยังไม่มี override สำหรับผู้ใช้นี้</p>
      )}

      {overridesQuery.data && overridesQuery.data.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {overridesQuery.data.map((o) => (
            <li
              key={o.id}
              className="flex items-center justify-between rounded-md border border-hairline bg-surface px-3 py-1.5 text-xs dark:border-hairline dark:bg-surface"
            >
              <span className="flex items-center gap-2">
                <Badge variant={o.effect === 'deny' ? 'danger' : 'success'}>{o.effect.toUpperCase()}</Badge>
                <span className="font-mono text-ink dark:text-ink">{o.permissions?.key}</span>
                <span className="text-ink-muted">— {o.reason}</span>
                {o.end_at && <Badge variant="warning">expires {formatThaiDate(o.end_at)}</Badge>}
                {o.is_temporary && <Badge variant="info">temporary</Badge>}
              </span>
              <span className="flex items-center gap-2">
                {o.privileged_access && <Badge variant="purple">privileged</Badge>}
                {o.approval_status === 'pending' && <Badge variant="warning">pending approval</Badge>}
                {o.approval_status === 'rejected' && <Badge variant="danger">rejected</Badge>}
                {o.approval_status === 'pending' && o.privileged_access && o.effect === 'allow' && (
                  <>
                    <button
                      type="button"
                      onClick={() => decisionMutation.mutate({ id: o.id, decision: 'approve' })}
                      className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-300"
                    >
                      <Check className="h-3 w-3" aria-hidden="true" /> approve
                    </button>
                    <button
                      type="button"
                      onClick={() => decisionMutation.mutate({ id: o.id, decision: 'reject' })}
                      className="inline-flex items-center gap-1 text-red-700 hover:underline dark:text-red-300"
                    >
                      <XCircle className="h-3 w-3" aria-hidden="true" /> reject
                    </button>
                  </>
                )}
                <Badge variant={o.status === 'active' ? 'success' : 'secondary'}>
                  {o.status === 'active' ? 'ใช้งาน' : 'ระงับ'}
                </Badge>
                <button
                  type="button"
                  disabled={o.approval_status === 'pending' || toggleStatusMutation.isPending}
                  onClick={() =>
                    toggleStatusMutation.mutate({ id: o.id, status: o.status === 'active' ? 'inactive' : 'active' })
                  }
                  className="text-primary-700 hover:underline disabled:cursor-not-allowed disabled:opacity-50 dark:text-primary-300"
                >
                  {o.status === 'active' ? 'ระงับ' : 'เปิดใช้งาน'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function SupervisorPanel({ user, allUsers }: { user: UserListItem; allUsers: UserListItem[] }) {
  const queryClient = useQueryClient();
  const [supervisorId, setSupervisorId] = useState(user.supervisor_id ?? '');
  const [employmentStatus, setEmploymentStatus] = useState(user.employment_status ?? 'active');
  const [serverError, setServerError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/users/${user.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ supervisorId: supervisorId || null, employmentStatus }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      setServerError(null);
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'บันทึกหัวหน้างานไม่สำเร็จ'),
  });

  return (
    <div className="border-t border-hairline-row bg-surface-header p-4 dark:border-hairline dark:bg-surface-page/50">
      <p className="mb-2 text-xs font-medium text-ink-secondary dark:text-ink-muted">
        หัวหน้างาน (Supervisor) — ใช้เป็นเส้นทางอนุมัติของโมดูล "คำขอสิทธิ์ระบบ"
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          value={supervisorId}
          onChange={(e) => setSupervisorId(e.target.value)}
          className="rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
        >
          <option value="">— ไม่ระบุ —</option>
          {allUsers
            .filter((u) => u.id !== user.id)
            .map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name} ({loginIdentityOf(u)})
              </option>
            ))}
        </select>
        <select
          value={employmentStatus}
          onChange={(e) => setEmploymentStatus(e.target.value as UserListItem['employment_status'])}
          aria-label="Employment status"
          className="rounded-md border border-hairline-control px-2 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
        >
          <option value="active">active</option>
          <option value="on_leave">on leave</option>
          <option value="contractor">contractor</option>
          <option value="terminated">terminated</option>
          <option value="retired">retired</option>
        </select>
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
          className="flex items-center gap-2 rounded-md bg-primary-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-primary-800 disabled:opacity-60"
        >
          {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          บันทึก
        </button>
        {serverError && <p className="text-xs text-red-600">{serverError}</p>}
      </div>
    </div>
  );
}

function permissionSourceLabel(source: EffectivePermission['source']): string {
  if (source === 'role') return 'Role';
  if (source === 'override') return 'Override';
  if (source === 'group') return 'Group';
  return 'No grant';
}

function UserAccessGovernancePanel({ userId, allGroups }: { userId: string; allGroups: AccessGroup[] }) {
  const queryClient = useQueryClient();
  const { me, hasPermission } = useAuth();
  const canManage = hasPermission('role.manage');
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [selectedGroupId, setSelectedGroupId] = useState('');
  const [serverError, setServerError] = useState<string | null>(null);
  const effectiveKey = ['admin', 'users', userId, 'effective-permissions'];
  const groupsKey = ['admin', 'users', userId, 'access-groups'];
  const reviewKey = ['admin', 'users', userId, 'access-review'];

  const effectiveQuery = useQuery({
    queryKey: effectiveKey,
    queryFn: () => apiFetch<EffectivePermission[]>(`/api/v1/users/${userId}/effective-permissions`),
  });
  const groupsQuery = useQuery({
    queryKey: groupsKey,
    queryFn: () => apiFetch<AccessGroupMembership[]>(`/api/v1/users/${userId}/access-groups`),
  });
  const reviewQuery = useQuery({
    queryKey: reviewKey,
    queryFn: () => apiFetch<UserAccessReview | null>(`/api/v1/users/${userId}/access-review`),
  });

  const addGroupMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/users/${userId}/access-groups`, {
        method: 'POST',
        body: JSON.stringify({ groupId: selectedGroupId }),
      }),
    onSuccess: () => {
      setSelectedGroupId('');
      setServerError(null);
      void queryClient.invalidateQueries({ queryKey: groupsKey });
      void queryClient.invalidateQueries({ queryKey: effectiveKey });
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'group assignment failed'),
  });

  const removeGroupMutation = useMutation({
    mutationFn: (membershipId: string) => apiFetch(`/api/v1/users/${userId}/access-groups/${membershipId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setServerError(null);
      void queryClient.invalidateQueries({ queryKey: groupsKey });
      void queryClient.invalidateQueries({ queryKey: effectiveKey });
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'group removal failed'),
  });

  const requestReviewMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/users/${userId}/access-review`, { method: 'POST', body: JSON.stringify({}) }),
    onSuccess: () => { setServerError(null); void queryClient.invalidateQueries({ queryKey: reviewKey }); },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'access review creation failed'),
  });

  const decideReviewMutation = useMutation({
    mutationFn: (status: 'approved' | 'revoked' | 'exception') =>
      apiFetch(`/api/v1/users/${userId}/access-review/${reviewQuery.data?.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }),
    onSuccess: () => {
      setConfirmRevoke(false);
      setServerError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'roles'] });
      void queryClient.invalidateQueries({ queryKey: ['access-registry'] });
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'access review decision failed'),
  });

  const assignedGroupIds = new Set((groupsQuery.data ?? []).map((membership) => membership.group_id));
  const availableGroups = allGroups.filter((group) => group.status === 'active' && !assignedGroupIds.has(group.id));
  const review = reviewQuery.data;

  return (
    <div className="border-t border-hairline-row bg-surface p-4 dark:border-hairline dark:bg-slate-950/40">
      <div className="grid gap-4 xl:grid-cols-2">
        <section>
          <p className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-secondary dark:text-ink-muted">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Effective Permission / สิทธิ์ที่มีผล
          </p>
          <div className="max-h-72 overflow-auto rounded-md border border-hairline dark:border-hairline">
            {(effectiveQuery.data ?? []).length === 0 ? (
              <p className="p-3 text-xs text-ink-muted">{effectiveQuery.isLoading ? 'กำลังโหลดสิทธิ์...' : effectiveQuery.isError ? 'โหลดสิทธิ์ไม่สำเร็จ' : 'ไม่มีสิทธิ์ที่มีผล'}</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {(effectiveQuery.data ?? []).map((permission) => (
                  <li key={permission.permission_id} className="flex items-start justify-between gap-3 p-2.5 text-xs">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={permission.effective_effect === 'allow' ? 'success' : 'danger'}>{permission.effective_effect.toUpperCase()}</Badge>
                        <span className="font-mono text-ink dark:text-ink">{permission.permission_key}</span>
                        {permission.is_privileged && <Badge variant="purple">privileged</Badge>}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1 text-ink-muted">
                        <span>source:</span>
                        {(permission.sources.length ? permission.sources : [{ type: permission.source, id: '', name: permissionSourceLabel(permission.source), effect: permission.effective_effect, startsAt: null, endsAt: null, temporary: false, approvalStatus: 'approved', reason: null }]).map((source, index) => (
                          <Badge key={`${source.type}-${source.id}-${index}`} variant={source.type === 'override' ? 'warning' : source.type === 'group' ? 'info' : 'secondary'}>
                            {permissionSourceLabel(source.type)}{source.name ? `: ${source.name}` : ''}
                          </Badge>
                        ))}
                      </div>
                    </div>
                    {permission.expires_at && <span className="shrink-0 text-ink-muted">expires {formatThaiDate(permission.expires_at)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>

        <section>
          <p className="mb-2 flex items-center gap-1 text-xs font-semibold text-ink-secondary dark:text-ink-muted">
            <Layers3 className="h-3.5 w-3.5" aria-hidden="true" /> Access Groups / กลุ่มสิทธิ์
          </p>
          <div className="flex flex-wrap gap-2">
            {(groupsQuery.data ?? []).map((membership) => (
              <span key={membership.id} className="inline-flex items-center gap-1 rounded-full bg-cyan-50 px-2.5 py-1 text-xs text-cyan-800 dark:bg-cyan-950/40 dark:text-cyan-200">
                {membership.access_groups?.name ?? membership.access_groups?.key ?? membership.group_id}
                {canManage && <button type="button" onClick={() => removeGroupMutation.mutate(membership.id)} disabled={removeGroupMutation.isPending} className="text-cyan-700 hover:text-red-600 disabled:opacity-50" aria-label="Remove access group">
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>}
              </span>
            ))}
            {(groupsQuery.data ?? []).length === 0 && <span className="text-xs text-ink-muted">No group membership</span>}
          </div>
          {canManage && <div className="mt-3 flex flex-wrap gap-2">
            <select value={selectedGroupId} onChange={(event) => setSelectedGroupId(event.target.value)} className="min-w-56 rounded-md border border-hairline-control px-2 py-1.5 text-xs dark:border-hairline-control dark:bg-surface-page">
              <option value="">Select a group</option>
              {availableGroups.map((group) => <option key={group.id} value={group.id}>{group.name} ({group.key})</option>)}
            </select>
            <Button size="sm" variant="outline" disabled={!selectedGroupId || addGroupMutation.isPending} onClick={() => addGroupMutation.mutate()}>
              {addGroupMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Plus className="h-3.5 w-3.5" aria-hidden="true" />} Add group
            </Button>
          </div>}
        </section>
      </div>

      <section className="mt-4 rounded-md border border-hairline bg-surface-header p-3 dark:border-hairline dark:bg-surface-page/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1 text-xs font-semibold text-ink-secondary dark:text-ink-muted">
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> User Access Review
          </p>
          {canManage && <Button size="sm" variant="outline" disabled={requestReviewMutation.isPending || review?.status === 'pending'} onClick={() => requestReviewMutation.mutate()}>
            {requestReviewMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : null} Start review
          </Button>}
        </div>
        {review ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            <Badge variant={review.status === 'approved' ? 'success' : review.status === 'pending' ? 'warning' : review.status === 'revoked' ? 'danger' : 'info'}>{review.status}</Badge>
            <span className="text-ink-secondary">due {formatThaiDateTime(review.due_at)}</span>
            <span className="text-ink-muted">snapshot: {review.snapshot?.length ?? 0} permissions</span>
            {review.status === 'pending' && canManage && review.requested_by !== me?.profile.id && userId !== me?.profile.id && (!review.reviewer_id || review.reviewer_id === me?.profile.id) && (
              <>
                <button type="button" onClick={() => decideReviewMutation.mutate('approved')} disabled={decideReviewMutation.isPending} className="text-emerald-700 hover:underline dark:text-emerald-300">approve</button>
                <button type="button" onClick={() => { setServerError(null); setConfirmRevoke(true); }} disabled={decideReviewMutation.isPending} className="text-red-700 hover:underline dark:text-red-300">เพิกถอนสิทธิ์ทั้งหมด</button>
                <button type="button" onClick={() => decideReviewMutation.mutate('exception')} disabled={decideReviewMutation.isPending} className="text-cyan-700 hover:underline dark:text-cyan-300">exception</button>
              </>
            )}
          </div>
        ) : (
          <p className="mt-2 text-xs text-ink-muted">No access review has been requested.</p>
        )}
      </section>
      {(effectiveQuery.isError || groupsQuery.isError || reviewQuery.isError) && <QueryError error={effectiveQuery.error ?? groupsQuery.error ?? reviewQuery.error} onRetry={() => { void effectiveQuery.refetch(); void groupsQuery.refetch(); void reviewQuery.refetch(); }} />}
      {confirmRevoke && <ConfirmModal title="ยืนยันการเพิกถอนสิทธิ์ทั้งหมด" description="ระบบจะถอดบทบาท ระงับกลุ่มสิทธิ์และสิทธิ์ยกเว้นที่อนุญาต และเพิกถอนทะเบียนสิทธิ์ของผู้ใช้นี้ทันที พร้อมเก็บประวัติการทบทวน" tone="danger" confirmLabel="เพิกถอนสิทธิ์ทั้งหมด" isPending={decideReviewMutation.isPending} onConfirm={() => decideReviewMutation.mutate('revoked')} onClose={() => setConfirmRevoke(false)}>
        {serverError && <p role="alert" className="text-sm text-red-600">{serverError}</p>}
      </ConfirmModal>}
      {serverError && <p className="mt-2 rounded-md bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300" role="alert">{serverError}</p>}
    </div>
  );
}

const inviteSchema = z.object({
  email: z.string().trim().email('กรุณากรอกอีเมลให้ถูกต้อง'),
  fullName: z.string().trim().min(1, 'กรุณากรอกชื่อ-สกุล'),
  employeeCode: z.string().trim().optional(),
  departmentId: z.string().optional(),
  positionId: z.string().optional(),
});

type InviteForm = z.infer<typeof inviteSchema>;

/**
 * สิ่งที่ผู้ใช้พิมพ์ตอนเข้าสู่ระบบ — บัญชีที่ไม่มีอีเมลจริงถูกผูกไว้กับอีเมลภายในของโดเมน no-email.invalid
 * ซึ่งไม่มีความหมายกับคนอ่านและใช้ติดต่อไม่ได้ จึงต้องแสดงชื่อผู้ใช้แทนทุกที่ที่เคยแสดงอีเมล
 */
function loginIdentityOf(user: UserListItem): string {
  return user.username ?? user.email;
}

function StatusBadge({ status }: { status: 'active' | 'inactive' }) {
  return (
    <Badge variant={status === 'active' ? 'success' : 'secondary'}>
      {status === 'active' ? 'ใช้งาน' : 'ระงับ'}
    </Badge>
  );
}

function InviteUserForm({
  departments,
  positions,
  onClose,
}: {
  departments: Department[];
  positions: Position[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<InviteForm>({ resolver: zodResolver(inviteSchema) });

  const mutation = useMutation({
    mutationFn: (values: InviteForm) =>
      apiFetch('/api/v1/users/invite', {
        method: 'POST',
        // <select> ที่ไม่ได้เลือก ("— ไม่ระบุ —") จะส่งค่าเป็น "" เสมอ — ต้องแปลงเป็น undefined
        // ก่อนส่ง มิฉะนั้น backend (z.string().guid().optional()) จะปฏิเสธด้วย "Invalid uuid"
        body: JSON.stringify({
          ...values,
          departmentId: values.departmentId || undefined,
          positionId: values.positionId || undefined,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      onClose();
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'เชิญผู้ใช้ไม่สำเร็จ'),
  });

  return (
    <form data-ui="form-grid"
      onSubmit={handleSubmit((values) => mutation.mutate(values))}
      className="mb-4 grid grid-cols-1 gap-3 rounded-md border border-hairline bg-surface p-4 sm:grid-cols-2 dark:border-hairline dark:bg-surface"
      noValidate
    >
      <div className="sm:col-span-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink dark:text-ink">เชิญผู้ใช้งานใหม่</h2>
        <button type="button" onClick={onClose} className="text-ink-muted hover:text-ink-secondary">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div>
        <label htmlFor="invite-email" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          อีเมล
        </label>
        <input
          id="invite-email"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('email')}
        />
        {errors.email && <p className="mt-1 text-xs text-red-600">{errors.email.message}</p>}
      </div>

      <div>
        <label htmlFor="invite-fullName" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          ชื่อ-สกุล
        </label>
        <input
          id="invite-fullName"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('fullName')}
        />
        {errors.fullName && <p className="mt-1 text-xs text-red-600">{errors.fullName.message}</p>}
      </div>

      <div>
        <label htmlFor="invite-employeeCode" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          รหัสพนักงาน (ถ้ามี)
        </label>
        <input
          id="invite-employeeCode"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('employeeCode')}
        />
      </div>

      <div>
        <label htmlFor="invite-department" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          หน่วยงาน
        </label>
        <select
          id="invite-department"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('departmentId')}
        >
          <option value="">— ไม่ระบุ —</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name_th}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="invite-position" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          ตำแหน่ง
        </label>
        <select
          id="invite-position"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('positionId')}
        >
          <option value="">— ไม่ระบุ —</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name_th}
            </option>
          ))}
        </select>
      </div>

      {serverError && <p className="sm:col-span-2 text-xs text-red-600">{serverError}</p>}

      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          ส่งคำเชิญ
        </button>
      </div>
    </form>
  );
}

/**
 * ชื่อผู้ใช้รับได้ทั้งตัวพิมพ์ใหญ่/เล็กตรงนี้ แล้ว Backend แปลงเป็นตัวพิมพ์เล็กให้ (ตอน login ก็เทียบแบบไม่สนตัวพิมพ์)
 * จึงไม่ต้องบังคับให้ผู้ดูแลพิมพ์เล็กเองให้เสียเวลา
 */
const createLocalUserSchema = z.object({
  username: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{3,32}$/, 'ใช้ได้เฉพาะ a-z, 0-9, จุด, ขีดล่าง และขีดกลาง ความยาว 3-32 ตัวอักษร'),
  password: z
    .string()
    .min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')
    .regex(/[a-z]/, 'ต้องมีตัวอักษรภาษาอังกฤษตัวเล็ก')
    .regex(/[A-Z]/, 'ต้องมีตัวอักษรภาษาอังกฤษตัวใหญ่')
    .regex(/[0-9]/, 'ต้องมีตัวเลข'),
  fullName: z.string().trim().min(1, 'กรุณากรอกชื่อ-สกุล'),
  employeeCode: z.string().trim().optional(),
  departmentId: z.string().optional(),
  positionId: z.string().optional(),
});

type CreateLocalUserForm = z.infer<typeof createLocalUserSchema>;

/** ช่องรหัสผ่านที่ผู้ดูแลต้องอ่านออกเพื่อนำไปแจ้งผู้ใช้ จึงมีปุ่มเปิด/ปิดการมองเห็นให้ตรวจทานก่อนบันทึก */
function PasswordField({
  id,
  label,
  error,
  registration,
}: {
  id: string;
  label: string;
  error?: string;
  registration: ReturnType<ReturnType<typeof useForm<CreateLocalUserForm>>['register']>;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          autoComplete="new-password"
          minLength={8}
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 pr-9 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...registration}
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
          className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-ink-muted hover:text-ink-secondary dark:hover:text-ink-muted"
        >
          {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/**
 * สร้างบัญชีให้ผู้ใช้ที่ไม่มีอีเมลองค์กร — ต่างจากการเชิญทางอีเมลตรงที่ไม่มีลิงก์ให้ผู้ใช้ไปตั้งรหัสผ่านเอง
 * ผู้ดูแลจึงตั้งรหัสผ่านเริ่มต้นให้แล้วแจ้งผู้ใช้ด้วยช่องทางอื่น และเปลี่ยนให้ใหม่ได้ภายหลังจากปุ่มในตาราง
 */
function CreateLocalUserForm({
  departments,
  positions,
  onClose,
}: {
  departments: Department[];
  positions: Position[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [serverError, setServerError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<CreateLocalUserForm>({ resolver: zodResolver(createLocalUserSchema) });

  const mutation = useMutation({
    mutationFn: (values: CreateLocalUserForm) =>
      apiFetch('/api/v1/users/local', {
        method: 'POST',
        body: JSON.stringify({
          ...values,
          departmentId: values.departmentId || undefined,
          positionId: values.positionId || undefined,
        }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      onClose();
    },
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'สร้างบัญชีไม่สำเร็จ'),
  });

  return (
    <form data-ui="form-grid"
      onSubmit={handleSubmit((values) => mutation.mutate(values))}
      className="mb-4 grid grid-cols-1 gap-3 rounded-md border border-hairline bg-surface p-4 sm:grid-cols-2 dark:border-hairline dark:bg-surface"
      noValidate
    >
      <div className="sm:col-span-2 flex items-center justify-between">
        <h2 className="text-sm font-semibold text-ink dark:text-ink">สร้างบัญชีด้วยชื่อผู้ใช้</h2>
        <button type="button" onClick={onClose} className="text-ink-muted hover:text-ink-secondary">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <p className="sm:col-span-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
        บัญชีนี้ไม่มีอีเมล จึงใช้ "ลืมรหัสผ่าน" ด้วยตนเองไม่ได้ กรุณาแจ้งชื่อผู้ใช้และรหัสผ่านให้เจ้าตัวด้วยช่องทางที่ปลอดภัย
        หากลืมรหัสผ่านภายหลัง ผู้ดูแลระบบเป็นผู้ตั้งให้ใหม่จากปุ่ม "ตั้งรหัสผ่านใหม่" ในตาราง
      </p>

      <div>
        <label htmlFor="local-username" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          ชื่อผู้ใช้ (สำหรับเข้าสู่ระบบ)
        </label>
        <input
          id="local-username"
          autoComplete="off"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('username')}
        />
        {errors.username ? (
          <p className="mt-1 text-xs text-red-600">{errors.username.message}</p>
        ) : (
          <p className="mt-1 text-xs text-ink-muted">ระบบจะบันทึกเป็นตัวพิมพ์เล็กทั้งหมด และเข้าสู่ระบบได้โดยไม่ต้องสนตัวพิมพ์</p>
        )}
      </div>

      <PasswordField
        id="local-password"
        label="รหัสผ่านเริ่มต้น"
        error={errors.password?.message}
        registration={register('password')}
      />

      <div>
        <label htmlFor="local-fullName" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          ชื่อ-สกุล
        </label>
        <input
          id="local-fullName"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('fullName')}
        />
        {errors.fullName && <p className="mt-1 text-xs text-red-600">{errors.fullName.message}</p>}
      </div>

      <div>
        <label htmlFor="local-employeeCode" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          รหัสพนักงาน (ถ้ามี)
        </label>
        <input
          id="local-employeeCode"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('employeeCode')}
        />
      </div>

      <div>
        <label htmlFor="local-department" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          หน่วยงาน
        </label>
        <select
          id="local-department"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('departmentId')}
        >
          <option value="">— ไม่ระบุ —</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name_th}
            </option>
          ))}
        </select>
      </div>

      <div>
        <label htmlFor="local-position" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
          ตำแหน่ง
        </label>
        <select
          id="local-position"
          className="w-full rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
          {...register('positionId')}
        >
          <option value="">— ไม่ระบุ —</option>
          {positions.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name_th}
            </option>
          ))}
        </select>
      </div>

      {serverError && <p className="sm:col-span-2 text-xs text-red-600">{serverError}</p>}

      <div className="sm:col-span-2">
        <button
          type="submit"
          disabled={isSubmitting}
          className="flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          สร้างบัญชี
        </button>
      </div>
    </form>
  );
}

const resetPasswordSchema = z.object({
  password: z
    .string()
    .min(8, 'รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร')
    .regex(/[a-z]/, 'ต้องมีตัวอักษรภาษาอังกฤษตัวเล็ก')
    .regex(/[A-Z]/, 'ต้องมีตัวอักษรภาษาอังกฤษตัวใหญ่')
    .regex(/[0-9]/, 'ต้องมีตัวเลข'),
});

type ResetPasswordForm = z.infer<typeof resetPasswordSchema>;

/** ผู้ดูแลตั้งรหัสผ่านใหม่ให้ผู้ใช้ — ทางเดียวที่บัญชีชื่อผู้ใช้กู้รหัสผ่านได้ เพราะไม่มีอีเมลรับลิงก์รีเซ็ต */
function ResetPasswordModal({ user, onClose }: { user: UserListItem; onClose: () => void }) {
  const [serverError, setServerError] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ResetPasswordForm>({ resolver: zodResolver(resetPasswordSchema) });

  const mutation = useMutation({
    mutationFn: (values: ResetPasswordForm) =>
      apiFetch(`/api/v1/users/${user.id}/reset-password`, { method: 'POST', body: JSON.stringify(values) }),
    onSuccess: onClose,
    onError: (error) => setServerError(error instanceof ApiError ? error.message : 'ตั้งรหัสผ่านใหม่ไม่สำเร็จ'),
  });

  return (
    <FormModal
      title="ตั้งรหัสผ่านใหม่"
      description={`สำหรับบัญชี ${user.username ?? user.email}`}
      size="sm"
      onClose={onClose}
    >
      <form onSubmit={handleSubmit((values) => mutation.mutate(values))} className="flex flex-col gap-3" noValidate>
        <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          ผู้ใช้จะเข้าสู่ระบบด้วยรหัสผ่านเดิมไม่ได้อีก กรุณาแจ้งรหัสผ่านใหม่ให้เจ้าตัวด้วยช่องทางที่ปลอดภัย
        </p>

        <div>
          <label htmlFor="reset-password" className="mb-1 block text-xs font-medium text-ink-secondary dark:text-ink-muted">
            รหัสผ่านใหม่
          </label>
          <div className="relative">
            <input
              id="reset-password"
              type={visible ? 'text' : 'password'}
              autoComplete="new-password"
              minLength={8}
              className="w-full rounded-md border border-hairline-control px-3 py-1.5 pr-9 text-sm dark:border-hairline-control dark:bg-surface-page"
              {...register('password')}
            />
            <button
              type="button"
              onClick={() => setVisible((v) => !v)}
              aria-label={visible ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน'}
              className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-ink-muted hover:text-ink-secondary dark:hover:text-ink-muted"
            >
              {visible ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
            </button>
          </div>
          {errors.password && <p className="mt-1 text-xs text-red-600">{errors.password.message}</p>}
        </div>

        {serverError && <p className="text-xs text-red-600" role="alert">{serverError}</p>}

        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-hairline-control px-4 py-1.5 text-sm dark:border-hairline-control dark:text-ink">
            ยกเลิก
          </button>
          <button
            type="submit"
            disabled={mutation.isPending}
            className="flex items-center gap-2 rounded-lg bg-primary-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {mutation.isPending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            บันทึกรหัสผ่านใหม่
          </button>
        </div>
      </form>
    </FormModal>
  );
}

function UserRolesPanel({ userId, allRoles }: { userId: string; allRoles: Role[] }) {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('role.manage');
  const refresh = () => { void queryClient.invalidateQueries({ queryKey: ['admin', 'users', userId] }); void queryClient.invalidateQueries({ queryKey: ['admin', 'roles'] }); };
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<UserRoleAssignment | null>(null);

  const rolesQuery = useQuery({
    queryKey: ['admin', 'users', userId, 'roles'],
    queryFn: () => apiFetch<UserRoleAssignment[]>(`/api/v1/users/${userId}/roles`),
  });

  const assignMutation = useMutation({
    mutationFn: (roleId: string) =>
      apiFetch(`/api/v1/users/${userId}/roles`, { method: 'POST', body: JSON.stringify({ roleId }) }),
    onSuccess: () => { setRemoveError(null); refresh(); },
    onError: (error) => setRemoveError(error instanceof Error ? error.message : 'มอบหมายบทบาทไม่สำเร็จ'),
  });

  const removeMutation = useMutation({
    mutationFn: (roleId: string) => apiFetch(`/api/v1/users/${userId}/roles/${roleId}`, { method: 'DELETE' }),
    onSuccess: () => { setPendingRemoval(null); setRemoveError(null); refresh(); },
    onError: (error) => setRemoveError(error instanceof ApiError ? error.message : 'ลบบทบาทไม่สำเร็จ'),
  });

  const assignedRoleIds = new Set((rolesQuery.data ?? []).map((r) => r.role_id));

  return (
    <div className="border-t border-hairline-row bg-surface-header p-4 dark:border-hairline dark:bg-surface-page/50">
      <p className="mb-2 text-xs font-medium text-ink-secondary dark:text-ink-muted">บทบาทของผู้ใช้นี้</p>
      <div className="flex flex-wrap gap-2">
        {(rolesQuery.data ?? []).map((r) => (
          <span
            key={r.id}
            className="flex items-center gap-1 rounded-full bg-primary-100 px-2.5 py-0.5 text-xs font-medium text-primary-800 dark:bg-primary-900 dark:text-primary-200"
          >
            {r.roles?.name_th}
            {canManage && <button
              type="button"
              onClick={() => { setRemoveError(null); setPendingRemoval(r); }}
              className="text-primary-600 hover:text-red-600"
              aria-label={`ลบบทบาท ${r.roles?.name_th}`}
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {(canManage ? allRoles : [])
          .filter((role) => role.status === 'active' && !assignedRoleIds.has(role.id))
          .map((role) => (
            <button
              key={role.id}
              type="button"
              onClick={() => assignMutation.mutate(role.id)}
              disabled={assignMutation.isPending}
              className="flex items-center gap-1 rounded-full border border-dashed border-hairline-control px-2.5 py-0.5 text-xs text-ink-secondary hover:border-primary-400 hover:text-primary-600 dark:border-hairline-control dark:text-ink-muted"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              {role.name_th}
            </button>
          ))}
      </div>
      {removeError && <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-950/30 dark:text-red-300" role="alert">{removeError}</p>}
      {rolesQuery.isError && <QueryError error={rolesQuery.error} onRetry={() => void rolesQuery.refetch()} />}
      {pendingRemoval && (
        <DeleteConfirmModal
          title="ยืนยันการถอดบทบาท"
          description={`บทบาท ${pendingRemoval.roles?.name_th ?? ''} จะถูกถอดออกจากผู้ใช้นี้`}
          confirmLabel="ถอดบทบาท"
          isPending={removeMutation.isPending}
          onClose={() => setPendingRemoval(null)}
          onConfirm={() => removeMutation.mutate(pendingRemoval.role_id)}
        >
          {removeError && <p role="alert" className="text-sm text-red-600">{removeError}</p>}
        </DeleteConfirmModal>
      )}
    </div>
  );
}

export function UsersPage() {
  const { hasPermission } = useAuth();
  const canReadRoles = hasPermission('role.view') || hasPermission('role.manage');
  const table = useTableParams<'search'>({ filters: ['search'] });
  const { page, pageSize, sort } = table;
  const { search } = table.filters;
  const debouncedSearch = useDebouncedValue(search);
  const [showInvite, setShowInvite] = useState(false);
  const [showCreateLocal, setShowCreateLocal] = useState(false);
  const [expandedUserId, setExpandedUserId] = useState<string | null>(null);
  const [pendingStatusChange, setPendingStatusChange] = useState<UserListItem | null>(null);
  const [pendingDeletion, setPendingDeletion] = useState<UserListItem | null>(null);
  const [pendingMfaChange, setPendingMfaChange] = useState<UserListItem | null>(null);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<UserListItem | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [mfaError, setMfaError] = useState<string | null>(null);
  const queryClient = useQueryClient();

  const usersQuery = useQuery({
    queryKey: ['admin', 'users', page, pageSize, sort?.key, sort?.order, debouncedSearch],
    queryFn: () =>
      apiFetch<PaginatedResult<UserListItem>>(
        `/api/v1/users?page=${page}&pageSize=${pageSize}${sort ? `&sort=${sort.key}&order=${sort.order}` : ''}${debouncedSearch ? `&search=${encodeURIComponent(debouncedSearch)}` : ''}`,
      ),
  });

  const departmentsQuery = useQuery({
    queryKey: ['admin', 'departments'],
    queryFn: () => apiFetch<Department[]>('/api/v1/departments'),
  });

  const positionsQuery = useQuery({
    queryKey: ['admin', 'positions'],
    queryFn: () => apiFetch<Position[]>('/api/v1/positions'),
  });

  const rolesQuery = useQuery({
    queryKey: ['admin', 'roles'],
    queryFn: () => apiFetch<Role[]>('/api/v1/roles'),
    enabled: canReadRoles,
  });

  const permissionsQuery = useQuery({
    queryKey: ['admin', 'permissions'],
    queryFn: () => apiFetch<Permission[]>('/api/v1/permissions'),
    enabled: canReadRoles,
  });

  const groupsQuery = useQuery({
    queryKey: ['admin', 'access-groups'],
    queryFn: () => apiFetch<AccessGroup[]>('/api/v1/access-groups'),
  });

  const allUsersQuery = useQuery({
    queryKey: ['admin', 'users', 'for-supervisor-picker'],
    queryFn: () => apiFetch<PaginatedResult<UserListItem>>('/api/v1/users?page=1&pageSize=100'),
  });
  const visibleUsers = usersQuery.data?.items ?? [];

  // ระงับ/เปิดใช้งานบัญชี — Backend สั่ง ban ที่ Supabase Auth ให้ด้วย และ middleware ตรวจสถานะทุก request
  // ผู้ใช้ที่ค้าง session อยู่จึงถูกตัดออกจากระบบทันทีโดยไม่ต้องรอ JWT หมดอายุ
  const statusMutation = useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'active' | 'inactive' }) =>
      apiFetch<{ authSyncPending?: boolean }>(`/api/v1/users/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }, { silent: true }),
    onSuccess: (result) => {
      showToast('success', result.authSyncPending ? 'บันทึกสถานะบัญชีแล้ว ระบบกำลังลองซิงก์การเข้าสู่ระบบอีกครั้ง' : 'บันทึกสถานะบัญชีแล้ว');
      setPendingStatusChange(null);
      setStatusError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (error) => setStatusError(error instanceof ApiError ? error.message : 'เปลี่ยนสถานะบัญชีไม่สำเร็จ'),
  });

  const mfaMutation = useMutation({
    mutationFn: ({ id, enabled }: { id: string; enabled: boolean }) =>
      apiFetch(`/api/v1/users/${id}/mfa`, { method: 'PATCH', body: JSON.stringify({ enabled }) }),
    onSuccess: () => {
      setPendingMfaChange(null);
      setMfaError(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (error) => setMfaError(error instanceof ApiError ? error.message : 'เปลี่ยนสถานะ 2FA ไม่สำเร็จ'),
  });

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <PageTitle eyebrow="บุคลากรและสิทธิ์ / ผู้ใช้งาน" title="จัดการผู้ใช้งาน" description="เชิญผู้ใช้เข้าระบบ กำหนดบทบาท และระงับบัญชีที่ไม่ได้ใช้งานแล้ว" />
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCreateLocal((v) => !v)}
            className="flex items-center gap-2 rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-medium text-ink hover:bg-surface-header dark:border-hairline-control dark:text-ink dark:hover:bg-slate-800"
          >
            <UserCog className="h-4 w-4" aria-hidden="true" />
            สร้างบัญชีด้วยชื่อผู้ใช้
          </button>
          <button
            type="button"
            onClick={() => setShowInvite((v) => !v)}
            className="flex items-center gap-2 rounded-lg bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            เชิญทางอีเมล
          </button>
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard icon={<UsersRound className="h-5 w-5" />} label="ผู้ใช้ทั้งหมด" value={usersQuery.data?.pagination.totalItems ?? 0} tone="primary" />
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="ใช้งาน (หน้านี้)" value={visibleUsers.filter((user) => user.status === 'active').length} tone="teal" />
        <StatCard icon={<UserMinus className="h-5 w-5" />} label="ระงับ (หน้านี้)" value={visibleUsers.filter((user) => user.status !== 'active').length} tone="gray" />
        <StatCard icon={<ShieldCheck className="h-5 w-5" />} label="บทบาทในระบบ" value={rolesQuery.data?.length ?? 0} note={`${departmentsQuery.data?.length ?? 0} หน่วยงาน`} tone="amber" />
      </div>

      {showInvite && departmentsQuery.data && positionsQuery.data && <FormModal title="เชิญผู้ใช้งาน" description="สร้างคำเชิญและผูกข้อมูลบุคลากรโดยใช้สิทธิ์เดิมของระบบ" size="lg" onClose={() => setShowInvite(false)}><InviteUserForm departments={departmentsQuery.data} positions={positionsQuery.data} onClose={() => setShowInvite(false)} /></FormModal>}

      {showCreateLocal && departmentsQuery.data && positionsQuery.data && <FormModal title="สร้างบัญชีด้วยชื่อผู้ใช้" description="สำหรับผู้ใช้ที่ไม่มีอีเมลองค์กร เข้าสู่ระบบด้วยชื่อผู้ใช้และรหัสผ่าน" size="lg" onClose={() => setShowCreateLocal(false)}><CreateLocalUserForm departments={departmentsQuery.data} positions={positionsQuery.data} onClose={() => setShowCreateLocal(false)} /></FormModal>}

      {resetPasswordTarget && <ResetPasswordModal user={resetPasswordTarget} onClose={() => setResetPasswordTarget(null)} />}

      {pendingStatusChange && (
        <ConfirmModal
          title={pendingStatusChange.status === 'active' ? 'ยืนยันการระงับบัญชี' : 'ยืนยันการเปิดใช้งานบัญชี'}
          description={
            pendingStatusChange.status === 'active'
              ? `${pendingStatusChange.full_name} จะถูกตัดออกจากระบบทันที และเข้าสู่ระบบใหม่ไม่ได้จนกว่าจะเปิดใช้งานอีกครั้ง ข้อมูลและประวัติการทำงานทั้งหมดยังอยู่ครบ`
              : `${pendingStatusChange.full_name} จะกลับมาเข้าสู่ระบบได้อีกครั้ง กรุณาตรวจสอบบทบาทและสิทธิ์ที่มีผลก่อนเปิดใช้งาน`
          }
          tone={pendingStatusChange.status === 'active' ? 'danger' : 'primary'}
          confirmLabel={pendingStatusChange.status === 'active' ? 'ระงับการใช้งาน' : 'เปิดใช้งาน'}
          cancelLabel="ไม่ใช่ตอนนี้"
          isPending={statusMutation.isPending}
          onConfirm={() =>
            statusMutation.mutate({
              id: pendingStatusChange.id,
              status: pendingStatusChange.status === 'active' ? 'inactive' : 'active',
            })
          }
          onClose={() => { setPendingStatusChange(null); setStatusError(null); }}
        >
          {statusError && <p role="alert" className="text-sm text-red-600">{statusError}</p>}
        </ConfirmModal>
      )}

      {pendingDeletion && <DeleteUserModal key={pendingDeletion.id} userId={pendingDeletion.id} identity={loginIdentityOf(pendingDeletion)} onClose={() => setPendingDeletion(null)} />}

      {pendingMfaChange && (
        <ConfirmModal
          title={pendingMfaChange.mfa_enabled ? 'ยืนยันการปิด 2FA' : 'ยืนยันการเปิด 2FA'}
          description={pendingMfaChange.mfa_enabled
            ? `${pendingMfaChange.full_name} จะไม่ต้องยืนยันตัวตนสองขั้นตอนในการเข้าสู่ระบบครั้งถัดไป และอุปกรณ์ Authenticator ที่ผูกไว้จะถูกลบ`
            : `${pendingMfaChange.full_name} จะต้องตั้งค่า Authenticator ในการเข้าสู่ระบบครั้งถัดไป โดยระบบจะแสดง QR ให้สแกน`}
          tone={pendingMfaChange.mfa_enabled ? 'danger' : 'primary'}
          confirmLabel={pendingMfaChange.mfa_enabled ? 'ปิด 2FA' : 'เปิด 2FA'}
          cancelLabel="ยกเลิก"
          isPending={mfaMutation.isPending}
          onConfirm={() => mfaMutation.mutate({ id: pendingMfaChange.id, enabled: !pendingMfaChange.mfa_enabled })}
          onClose={() => { setPendingMfaChange(null); setMfaError(null); }}
        >
          {mfaError && <p role="alert" className="text-sm text-red-600">{mfaError}</p>}
        </ConfirmModal>
      )}

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input
          type="search"
          placeholder="ค้นหาชื่อ อีเมล หรือชื่อผู้ใช้..."
          value={search}
          onChange={(e) => {
            table.setFilter('search', e.target.value, { replace: true });
          }}
          className="w-full max-w-sm rounded-md border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"
        />
        <ExportCsvButton
          disabled={!visibleUsers.length}
          fileName={`users-page-${page}.csv`}
          getRows={() => [
            ['ชื่อ-สกุล', 'อีเมล / ชื่อผู้ใช้', 'สถานะ', 'MFA Status', 'Last Login', 'Last Password Change', 'Account Source', 'Manager', 'Employment Status', 'เข้าร่วมเมื่อ'],
            ...visibleUsers.map((user) => [
              user.full_name,
              loginIdentityOf(user),
              user.status,
              user.mfa_status,
              user.last_login_at ? formatThaiDateTime(user.last_login_at) : '—',
              user.last_password_change_at ? formatThaiDateTime(user.last_password_change_at) : '—',
              user.account_source,
              user.manager?.full_name ?? '—',
              user.employment_status,
              formatThaiDate(user.created_at),
            ]),
          ]}
        />
      </div>

      {usersQuery.isLoading && (
        <div className="flex justify-center py-10" role="status">
          <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden="true" />
        </div>
      )}
      {usersQuery.isError && <QueryError error={usersQuery.error} onRetry={() => void usersQuery.refetch()} isRetrying={usersQuery.isFetching} />}

      {usersQuery.data && usersQuery.data.items.length === 0 && (
        <p className="py-10 text-center text-sm text-ink-secondary dark:text-ink-muted">ไม่พบผู้ใช้งาน</p>
      )}

      {usersQuery.data && usersQuery.data.items.length > 0 && (
        <div className="min-w-0">
          <DataTable
            mode="server"
            sort={sort}
            onSortChange={table.setSort}
            rowNumberStart={(page - 1) * pageSize + 1}
            containerClassName="users-table-container"
            className="users-list-table w-full text-left text-sm"
          >
            <thead className="bg-surface-header text-xs uppercase text-ink-secondary dark:bg-surface dark:text-ink-muted">
              <tr>
                <th className="px-4 py-2" data-sort-key="full_name">ชื่อ-สกุล</th>
                <th className="px-4 py-2" data-sort-key="email">อีเมล /<br />ชื่อผู้ใช้</th>
                <th className="px-4 py-2" data-sort-key="status">สถานะ</th>
                <th className="px-4 py-2">MFA<br />Status</th>
                <th className="px-4 py-2">Last<br />Login</th>
                <th className="px-4 py-2">Last Password<br />Change</th>
                <th className="px-4 py-2">Account<br />Source</th>
                <th className="px-4 py-2">Manager</th>
                <th className="px-4 py-2" data-sort-key="employment_status">Employment<br />Status</th>
                <th className="px-4 py-2" data-sort-key="created_at">เข้าร่วมเมื่อ</th>
                <th className="px-4 py-2 text-left">ดำเนินการ</th>
              </tr>
            </thead>
            <tbody>
              {usersQuery.data.items.map((user) => (
                <Fragment key={user.id}>
                  <tr className="border-t border-hairline-row dark:border-hairline">
                    <td className="px-4 py-2 text-ink dark:text-ink">{user.full_name}</td>
                    <td className="px-4 py-2 text-ink-secondary dark:text-ink-muted">
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="min-w-0 break-words [overflow-wrap:anywhere]">{loginIdentityOf(user)}</span>
                        {user.username && <Badge variant="secondary">ชื่อผู้ใช้</Badge>}
                      </span>
                    </td>
                    <td className="px-4 py-2">
                      <StatusBadge status={user.status} />
                    </td>
                    <td className="px-4 py-2">
                      <div className="flex min-w-0 flex-col items-start gap-1">
                        <Badge variant={user.mfa_status === 'enabled' ? 'success' : 'secondary'}>{user.mfa_status === 'enabled' ? 'enabled' : 'disabled'}</Badge>
                        <Button
                          size="sm"
                          variant={user.mfa_enabled ? 'danger' : 'outline'}
                          className="users-mfa-toggle"
                          aria-label={`${user.mfa_enabled ? 'ปิด' : 'เปิด'} 2FA ${loginIdentityOf(user)}`}
                          data-testid={`mfa-toggle-${user.id}`}
                          onClick={() => { setMfaError(null); setPendingMfaChange(user); }}
                        >
                          {user.mfa_enabled ? 'ปิด 2FA' : 'เปิด 2FA'}
                        </Button>
                      </div>
                    </td>
                    <td className="px-4 py-2 text-ink-secondary dark:text-ink-muted">{user.last_login_at ? formatThaiDate(user.last_login_at, 'd MMM yyyy HH:mm') : '—'}</td>
                    <td className="px-4 py-2 text-ink-secondary dark:text-ink-muted">{user.last_password_change_at ? formatThaiDate(user.last_password_change_at, 'd MMM yyyy HH:mm') : '—'}</td>
                    <td className="px-4 py-2"><Badge variant="secondary">{user.account_source}</Badge></td>
                    <td className="px-4 py-2 text-ink-secondary dark:text-ink-muted">{user.manager?.full_name ?? '—'}</td>
                    <td className="px-4 py-2"><Badge variant={user.employment_status === 'active' ? 'success' : user.employment_status === 'on_leave' ? 'warning' : 'secondary'}>{user.employment_status}</Badge></td>
                    <td className="px-4 py-2 text-ink-secondary dark:text-ink-muted">{formatThaiDate(user.created_at, 'd MMM yyyy')}</td>
                    <td className="px-4 py-2 text-left">
                      <RowActions
                        iconOnly
                        recordLabel={loginIdentityOf(user)}
                        actions={[
                          {
                            kind: 'custom',
                            icon: ShieldCheck,
                            label: 'จัดการบทบาท',
                            onClick: () => setExpandedUserId(expandedUserId === user.id ? null : user.id),
                          },
                          {
                            kind: 'custom',
                            icon: KeyRound,
                            label: 'ตั้งรหัสผ่านใหม่',
                            onClick: () => setResetPasswordTarget(user),
                          },
                          {
                            kind: 'custom',
                            icon: user.status === 'active' ? Ban : CheckCircle2,
                            label: user.status === 'active' ? 'ระงับการใช้งาน' : 'เปิดใช้งาน',
                            onClick: () => { setStatusError(null); setPendingStatusChange(user); },
                          },
                          {
                            kind: 'custom',
                            icon: UserMinus,
                            label: user.status === 'active' ? 'ลบไม่ได้ (ต้องระงับก่อน)' : 'ลบผู้ใช้งาน',
                            disabled: user.status === 'active',
                            permission: 'user.manage',
                            onClick: () => setPendingDeletion(user),
                          },
                        ]}
                      />
                      {expandedUserId === user.id && <DetailModal title={loginIdentityOf(user)} closeOnBackdrop={false} onClose={() => setExpandedUserId(null)}>{canReadRoles && <UserRolesPanel userId={user.id} allRoles={rolesQuery.data ?? []} />}
                        <SupervisorPanel user={user} allUsers={allUsersQuery.data?.items ?? []} />
                        <RequirePermission permission="role.manage">
                          <UserPermissionOverridesPanel userId={user.id} allPermissions={permissionsQuery.data ?? []} />
                        </RequirePermission>
                        <UserAccessGovernancePanel userId={user.id} allGroups={groupsQuery.data ?? []} />
                      </DetailModal>}
                    </td>
                  </tr>
                </Fragment>
              ))}
            </tbody>
          </DataTable>
        </div>
      )}

      {usersQuery.data && <TablePagination page={usersQuery.data.pagination.page} pageSize={pageSize} totalItems={usersQuery.data.pagination.totalItems} totalPages={usersQuery.data.pagination.totalPages} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />}
    </div>
  );
}
