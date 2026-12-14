import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ListTree, Loader2, Plus } from 'lucide-react';
import { useState } from 'react';
import { RequirePermission } from '../../components/RequirePermission';
import { DataTable } from '../../components/table/DataTable';
import { RowActions } from '../../components/table/RowActions';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { Modal } from '../../components/ui/Modal';
import { QueryError } from '../../components/ui/QueryError';
import { ApiError, apiFetch } from '../../services/apiClient';
import { sortNewestFirst } from '../../utils/recordOrder';
import type { CauseCode } from '../../types/causeCodes';
import type { TicketCategory } from '../../types/admin';

/**
 * ทะเบียนรหัสสาเหตุการปิดงาน (design handoff 3j — ชิปสาเหตุ)
 *
 * อยู่ใน Master Data เพราะเป็นข้อมูลอ้างอิงชุดเดียวกับหมวดหมู่ Ticket ที่มันผูกอยู่
 * รหัสแก้ไม่ได้หลังสร้าง — รายงานย้อนหลังและ tag ของบทความ KB อ้างถึงรหัสนี้ ถ้าเปลี่ยนได้
 * ข้อมูลเก่าจะถูกตีความใหม่ย้อนหลังโดยที่ไม่มีใครตั้งใจ ตั้งผิดให้ปิดใช้แล้วสร้างใหม่แทน
 */

const fieldClass =
  'mt-1 h-10 w-full rounded-[7px] border border-hairline-control px-3 text-[13px] outline-none focus:border-primary-500 focus:ring-1 focus:ring-primary-100 dark:border-hairline-control dark:bg-surface-page dark:text-ink';

function CreateCauseCodeForm({ cause, categories, onClose }: { cause?: CauseCode; categories: TicketCategory[]; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState(cause?.code ?? '');
  const [name, setName] = useState(cause?.name ?? '');
  const [description, setDescription] = useState(cause?.description ?? '');
  const [categoryId, setCategoryId] = useState(cause?.category_id ?? '');
  const [effectiveDate, setEffectiveDate] = useState(cause?.effective_date ?? new Date().toISOString().slice(0, 10));
  const [sortOrder, setSortOrder] = useState(String(cause?.sort_order ?? 100));
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => {
      const body = {
        ...(cause ? {} : { code: code.trim().toUpperCase() }),
        name: name.trim(),
        description: description.trim() || null,
        categoryId: categoryId || null,
        effectiveDate: effectiveDate || undefined,
        sortOrder: Number(sortOrder),
      };
      return apiFetch(cause ? `/api/v1/cause-codes/${cause.id}` : '/api/v1/cause-codes', {
        method: cause ? 'PATCH' : 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'cause-codes'] });
      void queryClient.invalidateQueries({ queryKey: ['cause-codes'] });
      onClose();
    },
    onError: (reason: unknown) =>
      setError(reason instanceof ApiError || reason instanceof Error ? reason.message : `${cause ? 'แก้ไข' : 'เพิ่ม'}รหัสสาเหตุไม่สำเร็จ`),
  });

  return (
    <form data-ui="form-stack"
      className="space-y-3 p-5"
      onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        mutation.mutate();
      }}
    >
      <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
        รหัส
        <input
          required
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          disabled={Boolean(cause)}
          placeholder="NET_CABLE"
          maxLength={32}
          className={`${fieldClass} font-mono`}
        />
        <span className="mt-1 block text-[10.5px] font-normal text-ink-muted">
          ตัวพิมพ์ใหญ่ ตัวเลข ขีดกลางหรือขีดล่าง — แก้รหัสไม่ได้หลังสร้าง
        </span>
      </label>

      <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
        ชื่อที่ช่างเห็น
        <input required value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className={fieldClass} />
      </label>

      <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
        คำอธิบาย (ไม่บังคับ)
        <input value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} className={fieldClass} />
      </label>

      <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
        ใช้กับหมวดหมู่
        <select value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={fieldClass}>
          <option value="">ทุกหมวดหมู่</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>{category.name}</option>
          ))}
        </select>
      </label>

      <div data-ui="form-grid" className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
          Effective Date
          <input type="date" value={effectiveDate} onChange={(event) => setEffectiveDate(event.target.value)} className={fieldClass} />
        </label>
        <label className="block text-xs font-semibold text-ink-secondary dark:text-ink-muted">
          Sort Order
          <input type="number" min={0} step={1} value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} className={fieldClass} />
        </label>
      </div>

      {error && <p className="text-[12px] text-danger-700 dark:text-red-300" role="alert">{error}</p>}

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" size="sm" variant="outline" onClick={onClose}>ยกเลิก</Button>
        <Button type="submit" size="sm" disabled={mutation.isPending}>
          {mutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
          {cause ? 'บันทึกการแก้ไข' : 'บันทึก'}
        </Button>
      </div>
    </form>
  );
}

export function CauseCodesSection() {
  const queryClient = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const [editingCause, setEditingCause] = useState<CauseCode | null>(null);

  const query = useQuery({
    queryKey: ['admin', 'cause-codes'],
    queryFn: () => apiFetch<CauseCode[]>('/api/v1/cause-codes?includeInactive=true'),
  });

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'ticket-categories'],
    queryFn: () => apiFetch<TicketCategory[]>('/api/v1/ticket-categories'),
  });

  const toggle = useMutation({
    mutationFn: (cause: CauseCode) =>
      apiFetch(`/api/v1/cause-codes/${cause.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !cause.is_active }),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'cause-codes'] });
      void queryClient.invalidateQueries({ queryKey: ['cause-codes'] });
    },
  });

  return (
    <Card>
      <CardHeader className="flex items-center justify-between">
        <span>รหัสสาเหตุการปิดงาน</span>
        <RequirePermission permission="cause_code.manage">
          <Button size="sm" variant="outline" onClick={() => setShowCreate(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            เพิ่มรหัสสาเหตุ
          </Button>
        </RequirePermission>
      </CardHeader>
      <CardBody>
        {showCreate && (
          <Modal title="เพิ่มรหัสสาเหตุ" size="md" onClose={() => setShowCreate(false)}>
            <CreateCauseCodeForm categories={categoriesQuery.data ?? []} onClose={() => setShowCreate(false)} />
          </Modal>
        )}
        {editingCause && (
          <Modal title="แก้ไขรหัสสาเหตุ" size="md" onClose={() => setEditingCause(null)}>
            <CreateCauseCodeForm cause={editingCause} categories={categoriesQuery.data ?? []} onClose={() => setEditingCause(null)} />
          </Modal>
        )}

        {query.isLoading && (
          <div className="flex justify-center py-8" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden="true" />
          </div>
        )}

        {query.isError && (
          <QueryError error={query.error} title="โหลดทะเบียนสาเหตุไม่สำเร็จ" onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
        )}

        {query.data && query.data.length === 0 && (
          <EmptyState
            icon={<ListTree className="h-10 w-10" aria-hidden="true" />}
            title="ยังไม่มีรหัสสาเหตุ"
            message="ช่างจะยังบันทึกสาเหตุเป็นข้อความได้ตามปกติ แต่ระบบจะยังจัดกลุ่มว่าปัญหาใดเกิดซ้ำบ่อยไม่ได้"
          />
        )}

        {query.data && query.data.length > 0 && (
          <div className="overflow-x-auto">
            <DataTable className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-ink-secondary dark:text-ink-muted">
                <tr>
                  <th className="px-2 py-2">รหัส</th>
                  <th className="px-2 py-2">ชื่อ</th>
                  <th className="px-2 py-2">หมวดหมู่</th>
                  <th className="px-2 py-2">สถานะ</th>
                  <th className="px-2 py-2">Effective / Sort</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {sortNewestFirst(query.data).map((cause) => (
                  <tr key={cause.id} className="border-t border-hairline-row dark:border-hairline">
                    <td className="px-2 py-2 font-mono text-[12px] text-ink-secondary dark:text-ink-muted">{cause.code}</td>
                    <td className="px-2 py-2">
                      <span className="font-medium text-ink dark:text-ink">{cause.name}</span>
                      {cause.description && (
                        <span className="mt-0.5 block text-[11px] text-ink-muted">{cause.description}</span>
                      )}
                    </td>
                    <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{cause.category?.name ?? 'ทุกหมวดหมู่'}</td>
                    <td className="px-2 py-2">
                      <Badge variant={cause.is_active ? 'success' : 'secondary'}>{cause.is_active ? 'ใช้งาน' : 'ปิดใช้'}</Badge>
                    </td>
                    <td className="px-2 py-2 text-xs text-ink-secondary dark:text-ink-muted"><div>{cause.effective_date}</div><div>#{cause.sort_order}</div></td>
                    <td className="px-2 py-2 text-right">
                      <RowActions recordLabel={cause.code} actions={[
                        { kind: 'edit', permission: 'cause_code.manage', onClick: () => setEditingCause(cause) },
                        { kind: 'custom', label: cause.is_active ? 'ปิดใช้' : 'เปิดใช้', permission: 'cause_code.manage', disabled: toggle.isPending, onClick: () => toggle.mutate(cause) },
                      ]} />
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
