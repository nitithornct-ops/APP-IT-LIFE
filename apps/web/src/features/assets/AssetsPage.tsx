import { DetailLink as Link } from '../../components/ui/DetailLink';
import { DataTable, TablePagination } from '../../components/table/DataTable';
import { useTableParams } from '../../hooks/useTableParams';
import { ExportAllButton } from '../../components/table/ExportAllButton';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { Boxes, CalendarClock, ClipboardCheck, Loader2, Plus, Repeat2, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocation } from 'react-router-dom';
import { z } from 'zod';
import { BulkActionModal, BulkResultSummary, bulkFieldClass, bulkTextareaClass, type BulkResult } from '../../components/table/BulkAction';
import { RowActions } from '../../components/table/RowActions';
import { MissingPermissionNotice, RequirePermission } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { QueryError } from '../../components/ui/QueryError';
import { Modal } from '../../components/ui/Modal';
import { FilterBar, filterControlClass } from '../../components/ui/FilterBar';
import { AssetForm } from './AssetForm';
import { PageTitle } from '../../components/ui/PageTitle';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import type { AssetCategory, Department, EmployeeOption, PaginatedResult } from '../../types/admin';
import type { Asset, AssetModelCatalog, AssetRegisterSummary, AssetReferenceOptions } from '../../types/assets';
import { ASSET_LIFECYCLE_LABELS, ASSET_STATUSES, ASSET_TYPES, assetLifecycleTone, assetStatusTone } from './assetDisplay';

/** การยืม ส่งซ่อม และจำหน่ายให้ใช้คำสั่งเฉพาะที่เก็บรายละเอียดครบ */
const BULK_ASSET_STATUSES = ['พร้อมใช้งาน'] as const;

type AssetBulkResult = BulkResult<{ id: string; assetCode: string; status: string }>;

const modelCatalogSchema = z.object({
  modelCode: z.string().trim().min(1, 'กรุณาระบุรหัส Model'),
  name: z.string().trim().min(1, 'กรุณาระบุชื่อ Model'),
  assetType: z.enum(ASSET_TYPES),
  brand: z.string().trim().optional(),
  model: z.string().trim().optional(),
  defaultUsefulLifeYears: z.union([z.literal(''), z.coerce.number<number>().int().positive().max(50)]).optional(),
  defaultWarrantyMonths: z.union([z.literal(''), z.coerce.number<number>().int().nonnegative().max(240)]).optional(),
  defaultCostCenter: z.string().trim().optional(),
});
type ModelCatalogForm = z.infer<typeof modelCatalogSchema>;

function CreateModelCatalogForm({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<ModelCatalogForm>({ resolver: zodResolver(modelCatalogSchema), defaultValues: { assetType: 'Endpoint' } });
  const mutation = useMutation({
    mutationFn: (values: ModelCatalogForm) => apiFetch('/api/v1/assets/models', { method: 'POST', body: JSON.stringify({ ...values, defaultUsefulLifeYears: values.defaultUsefulLifeYears === '' ? undefined : values.defaultUsefulLifeYears, defaultWarrantyMonths: values.defaultWarrantyMonths === '' ? undefined : values.defaultWarrantyMonths }) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['assets', 'models'] }); onClose(); },
    onError: (value) => setError(value instanceof ApiError ? value.message : 'สร้าง Model ไม่สำเร็จ'),
  });
  return <form data-ui="form-grid" onSubmit={handleSubmit((values) => mutation.mutate(values))} className="grid gap-3 p-5 sm:grid-cols-2" noValidate>
    <label className="text-xs font-semibold">Model Code<input className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('modelCode')} />{errors.modelCode && <span className="mt-1 block text-red-600">{errors.modelCode.message}</span>}</label>
    <label className="text-xs font-semibold">ชื่อ Model<input className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('name')} />{errors.name && <span className="mt-1 block text-red-600">{errors.name.message}</span>}</label>
    <label className="text-xs font-semibold">Asset Type<select className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('assetType')}>{ASSET_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></label>
    <label className="text-xs font-semibold">ยี่ห้อ<input className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('brand')} /></label>
    <label className="text-xs font-semibold">รุ่น<input className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('model')} /></label>
    <label className="text-xs font-semibold">อายุใช้งาน (ปี)<input type="number" className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('defaultUsefulLifeYears')} /></label>
    <label className="text-xs font-semibold">ประกัน (เดือน)<input type="number" className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('defaultWarrantyMonths')} /></label>
    <label className="text-xs font-semibold">Cost Center<input className="mt-1 w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm font-normal dark:border-hairline-control dark:bg-surface-page" {...register('defaultCostCenter')} /></label>
    {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
    <div className="flex justify-end gap-2 border-t border-hairline pt-3 sm:col-span-2 dark:border-hairline"><Button type="button" size="sm" variant="outline" onClick={onClose} disabled={mutation.isPending}>ยกเลิก</Button><Button type="submit" size="sm" isLoading={isSubmitting || mutation.isPending}>บันทึก Model</Button></div>
  </form>;
}

/**
 * แผงดำเนินการกับทรัพย์สินที่เลือกไว้หลายชิ้น
 * เลือกได้ทีละอย่างเช่นเดียวกับหน้า Ticket เพื่อให้ประวัติการเคลื่อนไหว (asset_movements)
 * อ่านแล้วรู้ว่าเกิดอะไรขึ้น
 */
function BulkAssetPanel({
  ids,
  employees,
  canUpdate,
  canTransfer,
  onClose,
  onDone,
}: {
  ids: string[];
  employees: EmployeeOption[];
  canUpdate: boolean;
  canTransfer: boolean;
  onClose: () => void;
  onDone: (result: AssetBulkResult) => void;
}) {
  const actions = [
    ...(canUpdate ? ([['status', 'เปลี่ยนสถานะ'], ['location', 'ย้ายสถานที่']] as const) : []),
    ...(canTransfer ? ([['owner', 'มอบหมาย/รับคืน']] as const) : []),
  ];
  const [action, setAction] = useState<'status' | 'location' | 'owner'>(actions[0]![0]);
  const [status, setStatus] = useState<string>(BULK_ASSET_STATUSES[0]);
  const [location, setLocation] = useState('');
  const [ownerEmployeeId, setOwnerEmployeeId] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => apiFetch<AssetBulkResult>('/api/v1/assets/bulk', {
      method: 'PATCH',
      body: JSON.stringify({
        ids,
        notes: notes.trim() || undefined,
        ...(action === 'status' ? { status } : {}),
        ...(action === 'location' ? { location: location.trim() } : {}),
        // ช่องว่าง = รับคืนเข้าคลัง ซึ่ง api แยกออกจาก "ไม่ได้สั่งเปลี่ยนผู้ถือครอง" ด้วย null
        ...(action === 'owner' ? { ownerEmployeeId: ownerEmployeeId || null } : {}),
      }),
    }),
    onSuccess: onDone,
    onError: (mutationError) => setError(mutationError instanceof ApiError ? mutationError.message : 'ดำเนินการไม่สำเร็จ'),
  });

  return (
    <BulkActionModal
      count={ids.length}
      itemLabel="รายการ"
      isPending={mutation.isPending}
      error={error}
      onClose={onClose}
      onSubmit={() => {
        if (action === 'location' && !location.trim()) {
          setError('กรุณากรอกสถานที่ปลายทาง');
          return;
        }
        setError(null);
        mutation.mutate();
      }}
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {actions.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setAction(value)}
              className={`h-9 rounded-lg px-3 text-sm font-semibold ${action === value ? 'bg-primary-600 text-white' : 'border border-hairline-control text-ink-secondary dark:border-hairline-control dark:text-ink-muted'}`}
            >
              {label}
            </button>
          ))}
        </div>

        {action === 'status' && (
          <label className="block text-sm">
            <span className="font-semibold text-ink dark:text-ink">สถานะใหม่</span>
            <select aria-label="สถานะใหม่" value={status} onChange={(event) => setStatus(event.target.value)} className={bulkFieldClass}>
              {BULK_ASSET_STATUSES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
            <p className="mt-1 text-xs text-ink-secondary">
              ใช้เตรียมรายการที่รับเข้าหรือรับคืนให้พร้อมใช้งาน การยืม ส่งซ่อม และจำหน่ายให้ใช้คำสั่งเฉพาะเพื่อบันทึกรายละเอียดให้ครบ
            </p>
          </label>
        )}

        {action === 'location' && (
          <label className="block text-sm">
            <span className="font-semibold text-ink dark:text-ink">สถานที่ปลายทาง</span>
            <input
              aria-label="สถานที่ปลายทาง"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
              maxLength={120}
              className={bulkFieldClass}
            />
          </label>
        )}

        {action === 'owner' && (
          <label className="block text-sm">
            <span className="font-semibold text-ink dark:text-ink">ผู้ถือครอง</span>
            <select aria-label="ผู้ถือครอง" value={ownerEmployeeId} onChange={(event) => setOwnerEmployeeId(event.target.value)} className={bulkFieldClass}>
              <option value="">รับคืนเข้าคลัง (ล้างผู้ถือครอง)</option>
              {employees.map((person) => (
                <option key={person.id} value={person.id}>{`${person.first_name_th} ${person.last_name_th}`}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-ink-secondary">
              ชิ้นที่ถูกจำหน่าย/สูญหายไปแล้วจะถูกข้ามและรายงานกลับพร้อมรหัสทรัพย์สิน
            </p>
          </label>
        )}

        <label className="block text-sm">
          <span className="font-semibold text-ink dark:text-ink">หมายเหตุ (ไม่บังคับ)</span>
          <textarea
            aria-label="หมายเหตุ"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={500}
            rows={3}
            className={bulkTextareaClass}
          />
        </label>
      </div>
    </BulkActionModal>
  );
}

export function AssetsPage() {
  const location = useLocation();
  const [showCreate, setShowCreate] = useState(false);
  const [showModelCatalog, setShowModelCatalog] = useState(false);
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canCreateAsset = hasPermission('asset.create');
  const canUpdateAsset = hasPermission('asset.update');
  const canTransferAsset = hasPermission('asset.transfer');
  // รายการที่เลือกอยู่นอก URL เพราะเป็นสิ่งที่ทำแล้วจบ ไม่ใช่สถานะที่ควรแชร์ผ่านลิงก์
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showBulk, setShowBulk] = useState(false);
  const [bulkResult, setBulkResult] = useState<AssetBulkResult | null>(null);
  const table = useTableParams<'status' | 'categoryId' | 'search' | 'departmentId' | 'ownerEmployeeId' | 'location' | 'warranty'>({ filters: ['status', 'categoryId', 'search', 'departmentId', 'ownerEmployeeId', 'location', 'warranty'] });
  const { page, pageSize, sort } = table;
  const { status, categoryId, search, departmentId, ownerEmployeeId, location: locationFilter, warranty } = table.filters;
  const debouncedSearch = useDebouncedValue(search);
  const debouncedLocation = useDebouncedValue(locationFilter);

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'asset-categories'],
    queryFn: () => apiFetch<AssetCategory[]>('/api/v1/asset-categories'),
  });
  const modelsQuery = useQuery({
    queryKey: ['assets', 'models'],
    queryFn: () => apiFetch<AssetModelCatalog[]>('/api/v1/assets/models'),
  });
  const employeeOptionsQuery = useQuery({
    queryKey: ['employee-options'],
    queryFn: () => apiFetch<EmployeeOption[]>('/api/v1/employees/options'),
    enabled: true,
  });
  const departmentsQuery = useQuery({ queryKey: ['admin', 'departments'], queryFn: () => apiFetch<Department[]>('/api/v1/departments') });
  const referencesQuery = useQuery({ queryKey: ['assets', 'reference-options'], queryFn: () => apiFetch<AssetReferenceOptions>('/api/v1/assets/reference-options'), enabled: showCreate && canCreateAsset });

  const filterParams = new URLSearchParams();
  for (const [key, value] of Object.entries({ status, categoryId, search: debouncedSearch, departmentId, ownerEmployeeId, location: debouncedLocation, warranty })) {
    if (value) filterParams.set(key, value);
  }
  const assetListParams = `page=${page}&pageSize=${pageSize}${sort ? `&sort=${encodeURIComponent(sort.key)}&order=${sort.order}` : ''}&${filterParams}`;
  const assetsQuery = useQuery({
    queryKey: ['assets', 'list', assetListParams],
    queryFn: () => apiFetch<PaginatedResult<Asset>>(`/api/v1/assets?${assetListParams}`),
  });
  const summaryQuery = useQuery({ queryKey: ['assets', 'summary', filterParams.toString()], queryFn: () => apiFetch<AssetRegisterSummary>(`/api/v1/assets/summary?${filterParams}`) });
  const optionsError = [categoriesQuery, modelsQuery, referencesQuery].find((query) => query.isError);
  const categoryById = new Map((categoriesQuery.data ?? []).map((c) => [c.id, c.name]));
  const items = assetsQuery.data?.items ?? [];
  const kpi = summaryQuery.data;
  const activeFilterCount = Object.values(table.filters).filter(Boolean).length;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PageTitle eyebrow="ทรัพย์สินและโครงสร้างพื้นฐาน / ทะเบียนทรัพย์สิน" title="ทะเบียนทรัพย์สิน IT" description="Asset Register — ยืม/คืน/โอนย้าย/ส่งซ่อม/ตรวจนับ" />
        <div className="flex items-center gap-2">
          <RequirePermission permission="asset.update"><Button size="sm" variant="outline" onClick={() => setShowModelCatalog(true)} aria-haspopup="dialog">Model Catalog</Button></RequirePermission>
          {canCreateAsset && (
            <Button size="sm" onClick={() => setShowCreate(true)} data-testid="asset-create-toggle" aria-haspopup="dialog">
              <Plus className="h-4 w-4" aria-hidden="true" />
              เพิ่มทรัพย์สิน
            </Button>
          )}
        </div>
      </div>

      {!canCreateAsset && <MissingPermissionNotice action="เพิ่มทรัพย์สิน" permission="asset.create" />}
      <p className="text-xs text-ink-secondary">ตัวเลขสรุปตามตัวกรอง ครอบคลุมทุกหน้า</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5 [&_[data-ui=kpi-value]]:whitespace-nowrap max-sm:[&_[data-ui=stat]]:flex-col max-sm:[&_[data-ui=stat]]:items-start">
        <StatCard icon={<Boxes className="h-5 w-5" aria-hidden="true" />} label="ทั้งหมด" value={kpi?.total ?? '—'} tone="primary" />
        <StatCard icon={<Boxes className="h-5 w-5" aria-hidden="true" />} label="พร้อมใช้งาน" value={kpi?.available ?? '—'} tone="teal" />
        <StatCard icon={<Boxes className="h-5 w-5" aria-hidden="true" />} label="ใช้งานอยู่" value={kpi?.inUse ?? '—'} tone="gray" />
        <StatCard icon={<Boxes className="h-5 w-5" aria-hidden="true" />} label="ซ่อมบำรุง" value={kpi?.maintenance ?? '—'} tone="amber" />
        <StatCard icon={<Boxes className="h-5 w-5" aria-hidden="true" />} label="ตัดจำหน่าย" value={kpi?.retired ?? '—'} tone="gray" />
      </div>

      {summaryQuery.isError && <QueryError title="โหลดสรุปทรัพย์สินไม่สำเร็จ" error={summaryQuery.error} onRetry={() => void summaryQuery.refetch()} isRetrying={summaryQuery.isFetching} />}
      <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_300px]">
      <Card className="min-w-0">
        <CardHeader>รายการทรัพย์สิน</CardHeader>
        <CardBody>
          <FilterBar searchValue={search} onSearchChange={(value) => table.setFilter('search', value, { replace: true })}
            searchPlaceholder="ค้นหาชื่อ รหัสทรัพย์สิน หรือ S/N..." searchLabel="ค้นหาทรัพย์สิน"
            activeFilterCount={activeFilterCount} onClear={table.reset} resultCount={assetsQuery.data?.pagination.totalItems}
            actions={<ExportAllButton disabled={!items.length} url={`/api/v1/assets/export?${assetListParams}`} />}
            filters={<>
              <select aria-label="หมวดหมู่" className={filterControlClass} value={categoryId} onChange={(event) => table.setFilter('categoryId', event.target.value)}><option value="">ทุกหมวดหมู่</option>{(categoriesQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
              <select aria-label="สถานะ" className={filterControlClass} value={status} onChange={(event) => table.setFilter('status', event.target.value)}><option value="">ทุกสถานะ</option>{ASSET_STATUSES.map((value) => <option key={value}>{value}</option>)}</select>
              <select aria-label="แผนก" className={filterControlClass} value={departmentId} onChange={(event) => table.setFilter('departmentId', event.target.value)}><option value="">ทุกแผนก</option>{(departmentsQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name_th}</option>)}</select>
              <select aria-label="ผู้ถือครอง" className={filterControlClass} value={ownerEmployeeId} onChange={(event) => table.setFilter('ownerEmployeeId', event.target.value)}><option value="">ผู้ถือครองทั้งหมด</option><option value="unassigned">ยังไม่มีผู้ถือครอง</option>{(employeeOptionsQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.employee_code} — {item.first_name_th} {item.last_name_th}</option>)}</select>
              <input aria-label="สถานที่" placeholder="สถานที่" className={filterControlClass} value={locationFilter} onChange={(event) => table.setFilter('location', event.target.value, { replace: true })} />
              <select aria-label="ประกัน" className={filterControlClass} value={warranty} onChange={(event) => table.setFilter('warranty', event.target.value)}><option value="">ประกันทั้งหมด</option><option value="expiring">ประกันหมดใน 60 วัน</option><option value="expired">ประกันหมดแล้ว</option><option value="none">ไม่ระบุประกัน</option></select>
            </>} />
          {[categoriesQuery, departmentsQuery, employeeOptionsQuery].some((query) => query.isError) && <QueryError title="โหลดตัวเลือกตัวกรองไม่สำเร็จ" error={[categoriesQuery, departmentsQuery, employeeOptionsQuery].find((query) => query.isError)?.error} onRetry={() => { void categoriesQuery.refetch(); void departmentsQuery.refetch(); void employeeOptionsQuery.refetch(); }} />}

          {assetsQuery.isLoading && (
            <div className="flex justify-center py-8" role="status">
              <Loader2 className="h-5 w-5 animate-spin text-ink-muted" aria-hidden="true" />
            </div>
          )}

          {assetsQuery.isError && (
            <QueryError title="โหลดรายการทรัพย์สินไม่สำเร็จ" error={assetsQuery.error} onRetry={() => void assetsQuery.refetch()} isRetrying={assetsQuery.isFetching} />
          )}

          {!assetsQuery.isError && assetsQuery.data && items.length === 0 && <EmptyState icon={<Boxes className="h-10 w-10" aria-hidden="true" />} title="ไม่พบทรัพย์สิน" />}

          {assetsQuery.data && items.length > 0 && (
            <div className="overflow-x-auto">
              <DataTable
                mode="server"
                tableId="asset-register"
                pagination={false}
                currentPageExport={false}
                sort={sort}
                onSortChange={table.setSort}
                rowNumberStart={(page - 1) * pageSize + 1}
                freezeFirstColumn
                cardOnMobile
                itemLabel="รายการ"
                selectable={canUpdateAsset || canTransferAsset}
                selectedIds={selectedIds}
                onSelectionChange={setSelectedIds}
                selectionActions={<Button type="button" size="sm" onClick={() => setShowBulk(true)}>ดำเนินการกับที่เลือก</Button>}
                className="w-full text-left text-sm"
              >
                <thead className="text-xs uppercase text-ink-secondary dark:text-ink-muted">
                  <tr>
                    <th className="min-w-[200px] px-2 py-2" data-sort-key="name">ทรัพย์สิน</th>
                    <th className="px-2 py-2">ผู้ถือครอง</th>
                    <th className="px-2 py-2" data-sort-key="location">สถานที่</th>
                    <th className="min-w-[120px] px-2 py-2">สถานะ</th>
                    <th className="px-2 py-2 text-right">ดำเนินการ</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((a) => (
                    <tr key={a.id} data-row-id={a.id} data-testid={`asset-row-${a.id}`} className="border-t border-hairline-row dark:border-hairline">
                      <td className="px-2 py-2" data-label="ทรัพย์สิน">
                        <p className="font-mono text-xs text-ink-secondary">{a.asset_code}</p>
                        <Link to={`/assets/${a.id}`} state={{ listReturnTo: `${location.pathname}${location.search}` }} className="font-medium text-primary-700 hover:underline dark:text-primary-300">
                          {a.name}
                        </Link>
                        <p className="mt-1 text-xs text-ink-muted">{a.category?.name ?? (a.category_id ? categoryById.get(a.category_id) : null) ?? 'ไม่ระบุหมวดหมู่'}{a.serial_number ? ` · S/N ${a.serial_number}` : ''}</p>
                      </td>
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted" data-label="ผู้ถือครอง">
                        {a.owner ? `${a.owner.first_name_th} ${a.owner.last_name_th}` : '—'}
                        {a.department && <p className="mt-1 text-xs text-ink-muted">{a.department.name_th}</p>}
                      </td>
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted" data-label="สถานที่">{a.location ?? '—'}</td>
                      <td className="px-2 py-2" data-label="สถานะ">
                        <div className="space-y-1 whitespace-nowrap">{['ordered', 'received'].includes(a.lifecycle_status) ? <Badge variant={assetLifecycleTone[a.lifecycle_status]}>{ASSET_LIFECYCLE_LABELS[a.lifecycle_status]}</Badge> : <><Badge variant={assetStatusTone[a.status]}>{a.status}</Badge>{a.lifecycle_status !== 'ready' && <p className="text-xs text-ink-muted">{ASSET_LIFECYCLE_LABELS[a.lifecycle_status]}</p>}</>}</div>
                      </td>
                      <td className="px-2 py-2 text-right">
                        <RowActions recordLabel={a.asset_code} actions={[
                          { kind: 'view', to: `/assets/${a.id}` },
                          { kind: 'delete', permission: 'asset.dispose', deleteEndpoint: `/api/v1/record-deletions/assets/${a.id}` },
                        ]} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}

          {assetsQuery.data && <TablePagination page={assetsQuery.data.pagination.page} pageSize={pageSize} totalItems={assetsQuery.data.pagination.totalItems} totalPages={assetsQuery.data.pagination.totalPages} onPageChange={table.setPage} onPageSizeChange={table.setPageSize} />}
        </CardBody>
      </Card>

      <aside className="flex min-w-0 flex-col gap-3" aria-label="สรุปทรัพย์สินตามตัวกรอง">
        <Card>
          <CardHeader className="flex items-center gap-2"><Repeat2 className="h-4 w-4 text-primary-600" /><span>สถานะตามตัวกรอง • ทุกหน้า</span></CardHeader>
          <CardBody className="space-y-3">
            {[
              ['ใช้งานอยู่', kpi?.inUse ?? 0, 'bg-primary-600'],
              ['พร้อมใช้งาน', kpi?.available ?? 0, 'bg-teal-600'],
              ['สั่งซื้อ/รอพร้อมใช้', kpi?.pending ?? 0, 'bg-sky-500'],
              ['ซ่อมบำรุง', kpi?.maintenance ?? 0, 'bg-amber-500'],
              ['ตัดจำหน่าย', kpi?.retired ?? 0, 'bg-slate-300'],
              ['สูญหาย', kpi?.lost ?? 0, 'bg-red-500'],
            ].map(([label, value, color]) => (
              <div key={String(label)}>
                <div className="mb-1 flex items-center justify-between text-xs"><span className="text-ink-secondary dark:text-ink-muted">{label}</span><span className="font-mono font-semibold">{kpi ? value : '—'}</span></div>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-header dark:bg-surface"><div className={`h-full rounded-full ${color}`} style={{ width: `${kpi?.total ? (Number(value) / kpi.total) * 100 : 0}%` }} /></div>
              </div>
            ))}
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-amber-600" /><span>ประกันและแผน PM</span></CardHeader>
          <CardBody className="space-y-3 text-sm">
            <div className="flex items-center justify-between"><span className="text-ink-secondary">ประกันหมดใน 60 วัน</span><span className="font-mono font-bold text-amber-700">{kpi?.warrantyExpiring ?? '—'}</span></div>
            <div className="flex items-center justify-between"><span className="text-ink-secondary">ประกันหมดแล้ว</span><span className="font-mono font-bold text-red-700">{kpi?.warrantyExpired ?? '—'}</span></div>
            <div className="flex items-center justify-between"><span className="text-ink-secondary">แผน PM ที่ยังไม่เสร็จ</span><span className="font-mono font-bold">{kpi?.pendingMaintenance ?? '—'}</span></div>
            <Link to="/maintenance" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300"><ClipboardCheck className="h-3.5 w-3.5" />เปิดแผนบำรุงรักษา</Link>
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center gap-2"><CalendarClock className="h-4 w-4 text-primary-600" /><span>ยืม / คืน</span></CardHeader>
          <CardBody className="space-y-3 text-sm">
            <div className="flex items-center justify-between"><span className="text-ink-secondary">ยืม/ถือครองอยู่</span><span className="font-mono font-bold">{kpi?.activeLoans ?? '—'}</span></div>
            <div className="flex items-center justify-between"><span className="text-ink-secondary">เกินกำหนด</span><span className="font-mono font-bold text-red-700">{kpi?.overdueLoans ?? '—'}</span></div>
            <Link to="/asset-borrow" className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline dark:text-primary-300"><Repeat2 className="h-3.5 w-3.5" />จัดการยืมและรับคืน</Link>
          </CardBody>
        </Card>
      </aside>
      </div>

      {bulkResult && <BulkResultSummary result={bulkResult} itemLabel="รายการ" onDismiss={() => setBulkResult(null)} />}

      {showBulk && (
        <BulkAssetPanel
          ids={selectedIds}
          employees={employeeOptionsQuery.data ?? []}
          canUpdate={canUpdateAsset}
          canTransfer={canTransferAsset}
          onClose={() => setShowBulk(false)}
          onDone={(result) => {
            setShowBulk(false);
            setBulkResult(result);
            // เหลือเฉพาะชิ้นที่ทำไม่สำเร็จไว้ให้เลือกต่อ ผู้ใช้จะได้ลองแก้เฉพาะที่เหลือ
            setSelectedIds(result.failed.map((item) => item.id));
            void queryClient.invalidateQueries({ queryKey: ['assets'] });
          }}
        />
      )}

      {showModelCatalog && <Modal title="Asset Model Catalog" size="lg" onClose={() => setShowModelCatalog(false)}><CreateModelCatalogForm onClose={() => setShowModelCatalog(false)} /></Modal>}

      {showCreate && canCreateAsset && (
        <Modal title="เพิ่มทรัพย์สิน" size="xl" onClose={() => setShowCreate(false)} testId="asset-create-dialog">
          {optionsError ? <QueryError title="เตรียมแบบฟอร์มไม่สำเร็จ" error={optionsError.error} onRetry={() => { void categoriesQuery.refetch(); void modelsQuery.refetch(); void referencesQuery.refetch(); }} /> : categoriesQuery.data && referencesQuery.data && modelsQuery.data ? (
            <AssetForm
              categories={categoriesQuery.data}
              vendors={referencesQuery.data.vendors}
              contracts={referencesQuery.data.contracts}
              models={modelsQuery.data}
              onClose={() => setShowCreate(false)}
            />
          ) : (
            <div className="flex items-center justify-center gap-2 px-5 py-12 text-sm text-ink-secondary" role="status">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              กำลังเตรียมแบบฟอร์ม...
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}
