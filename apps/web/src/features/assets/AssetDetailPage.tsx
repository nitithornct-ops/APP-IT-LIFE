import { getListReturnTo } from '../../components/shell/listNavigation';
import { DataTable } from '../../components/table/DataTable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, ExternalLink, Loader2, Paperclip, QrCode, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams, useLocation } from 'react-router-dom';
import { RequirePermission } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader } from '../../components/ui/Card';
import { Modal } from '../../components/ui/Modal';
import { PageTitle } from '../../components/ui/PageTitle';
import { QueryError } from '../../components/ui/QueryError';
import { useAuth } from '../../stores/authContext';
import { AssetForm } from './AssetForm';
import { ApiError, apiFetch } from '../../services/apiClient';
import type { AssetCategory, Department, EmployeeOption } from '../../types/admin';
import type { Asset, AssetAttachment, AssetDetail, AssetLifecycleStatus, AssetModelCatalog, AssetOption, AssetReferenceOptions } from '../../types/assets';
import type { ContractVendorRef } from '../../types/vendorsContracts';
import { formatThaiDate } from '../../utils/date';
import { ASSET_AUDIT_RESULTS, ASSET_LIFECYCLE_LABELS, ASSET_LIFECYCLE_STATUSES, assetLifecycleTone, assetStatusTone, employeeName, formatMoney } from './assetDisplay';

type ActionMode = null | 'assign' | 'return' | 'transfer' | 'repair-send' | 'repair-return' | 'verify';

function useAssetMutation(id: string, path: string, invalidateAlso?: string[]) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => apiFetch(`/api/v1/assets/${id}${path}`, { method: 'POST', body: JSON.stringify(body) }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['asset', id] });
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      for (const key of ['asset-borrow', 'asset-options', 'employee-assignments', 'asset-loan']) void queryClient.invalidateQueries({ queryKey: [key] });
      for (const key of invalidateAlso ?? []) void queryClient.invalidateQueries({ queryKey: [key] });
    },
  });
}

function ActionPanel({ asset, activeLoan, employees, departments, vendors, onDone }: { asset: Asset; activeLoan: AssetDetail['activeLoan']; employees: EmployeeOption[]; departments: Department[]; vendors: ContractVendorRef[]; onDone: () => void }) {
  const assetId = asset.id;
  const [mode, setMode] = useState<ActionMode>(null);
  const assign = useAssetMutation(assetId, '/assign', ['employee-assignments']);
  const returnMut = useAssetMutation(assetId, '/return');
  const transfer = useAssetMutation(assetId, '/transfer');
  const repairSend = useAssetMutation(assetId, '/send-to-repair');
  const repairReturn = useAssetMutation(assetId, '/return-from-repair');
  const verify = useAssetMutation(assetId, '/verify');

  const tabs: { key: ActionMode; label: string; permission: string }[] = [
    { key: 'assign', label: 'มอบหมายใช้งาน', permission: 'asset.transfer' },
    { key: 'return', label: 'คืน', permission: 'asset.transfer' },
    { key: 'transfer', label: 'โอนย้าย', permission: 'asset.transfer' },
    { key: 'repair-send', label: 'ส่งซ่อม', permission: 'asset.transfer' },
    { key: 'repair-return', label: 'รับคืนจากซ่อม', permission: 'asset.transfer' },
    { key: 'verify', label: 'ตรวจนับ (Stocktake)', permission: 'asset.update' },
  ];

  const available = asset.status === 'พร้อมใช้งาน' && ['ready', 'returned'].includes(asset.lifecycle_status) && !asset.owner_employee_id && !activeLoan;
  const eligible = (key: ActionMode) => {
    if (key === 'verify') return true;
    if (asset.lifecycle_status === 'disposed' || ['จำหน่าย/เลิกใช้', 'สูญหาย'].includes(asset.status)) return false;
    if (key === 'assign') return available;
    if (key === 'return') return Boolean(asset.owner_employee_id || activeLoan);
    if (key === 'transfer') return asset.status === 'ใช้งานอยู่' && !activeLoan;
    if (key === 'repair-send') return ['ready', 'returned', 'checked_out'].includes(asset.lifecycle_status) && !activeLoan;
    return key === 'repair-return' && asset.lifecycle_status === 'repair' && !activeLoan;
  };

  const done = () => {
    setMode(null);
    onDone();
  };

  const actionTitle: Record<Exclude<ActionMode, null>, string> = {
    assign: 'มอบหมายทรัพย์สินใช้งาน',
    return: 'รับคืนทรัพย์สิน',
    transfer: 'โอนย้ายทรัพย์สิน',
    'repair-send': 'ส่งทรัพย์สินซ่อม',
    'repair-return': 'รับคืนทรัพย์สินจากซ่อม',
    verify: 'ตรวจนับทรัพย์สิน (Stocktake)',
  };

  const actionPending = assign.isPending || returnMut.isPending || transfer.isPending || repairSend.isPending || repairReturn.isPending || verify.isPending;

  return (
    <>
      <Card>
        <CardHeader>ดำเนินการทรัพย์สิน</CardHeader>
        <CardBody>
          <p className="mb-3 text-xs text-ink-secondary">การยืมพร้อมเอกสารและผู้อนุมัติ ให้ใช้เมนู <RouterLink to="/asset-borrow" className="font-semibold text-primary-700 underline dark:text-primary-300">ยืม / คืน</RouterLink></p>
          <div className="flex flex-wrap gap-2">
          {tabs.filter((tab) => eligible(tab.key)).map((tab) => (
            <RequirePermission key={tab.key} permission={tab.permission}>
              <button
                type="button"
                data-testid={`asset-action-${tab.key}`}
                aria-haspopup="dialog"
                onClick={() => setMode(mode === tab.key ? null : tab.key)}
                className={`rounded-full px-3 py-1 text-xs font-semibold ${mode === tab.key ? 'bg-primary-700 text-white' : 'border border-hairline-control text-ink-secondary dark:border-hairline-control dark:text-ink-muted'}`}
              >
                {tab.label}
              </button>
            </RequirePermission>
          ))}
          </div>
        </CardBody>
      </Card>

      {mode && (
        <Modal title={actionTitle[mode]} size="lg" closeDisabled={actionPending} onClose={() => setMode(null)} testId={`asset-action-dialog-${mode}`}>
          <div className="p-5">
            {mode === 'assign' && (
              <AssignForm
                employees={employees}
                departments={departments}
                onSubmit={(v) => assign.mutate(v, { onSuccess: done })}
                isLoading={assign.isPending}
                error={assign.error instanceof ApiError ? assign.error.message : null}
              />
            )}
            {mode === 'return' && (
              <ReturnForm activeLoan={activeLoan} employees={employees} onSubmit={(v) => returnMut.mutate(v, { onSuccess: done })} isLoading={returnMut.isPending} error={returnMut.error instanceof ApiError ? returnMut.error.message : null} />
            )}
            {mode === 'transfer' && (
              <TransferForm
                employees={employees}
                departments={departments}
                onSubmit={(v) => transfer.mutate(v, { onSuccess: done })}
                isLoading={transfer.isPending}
                error={transfer.error instanceof ApiError ? transfer.error.message : null}
              />
            )}
            {mode === 'repair-send' && (
              <RepairSendForm vendors={vendors} onSubmit={(v) => repairSend.mutate(v, { onSuccess: done })} isLoading={repairSend.isPending} error={repairSend.error instanceof ApiError ? repairSend.error.message : null} />
            )}
            {mode === 'repair-return' && (
              <RepairReturnForm onSubmit={(v) => repairReturn.mutate(v, { onSuccess: done })} isLoading={repairReturn.isPending} error={repairReturn.error instanceof ApiError ? repairReturn.error.message : null} />
            )}
            {mode === 'verify' && (
              <VerifyForm onSubmit={(v) => verify.mutate(v, { onSuccess: done })} isLoading={verify.isPending} error={verify.error instanceof ApiError ? verify.error.message : null} />
            )}
          </div>
        </Modal>
      )}
    </>
  );
}

function AssignForm({ employees, departments, onSubmit, isLoading, error }: { employees: EmployeeOption[]; departments: Department[]; onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null }) {
  const [toEmployeeId, setToEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [location, setLocation] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <div data-ui="form-grid" data-testid="asset-form-assign" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ผู้รับ/ผู้ถือครอง</label>
        <select value={toEmployeeId} onChange={(e) => setToEmployeeId(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page">
          <option value="">— เลือกพนักงาน —</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>{[e.prefix_th, e.first_name_th, e.last_name_th].filter(Boolean).join(' ')}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หน่วยงาน</label>
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page">
          <option value="">— ไม่ระบุ —</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{d.name_th}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">สถานที่</label>
        <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">กำหนดคืน</label>
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หมายเหตุ</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button
          size="sm"
          isLoading={isLoading}
          disabled={!toEmployeeId}
          data-testid="asset-assign-submit"
          onClick={() => onSubmit({ toEmployeeId, departmentId: departmentId || undefined, location: location || undefined, dueDate: dueDate || undefined, notes: notes || undefined })}
        >
          บันทึกการมอบหมาย
        </Button>
      </div>
    </div>
  );
}

export function ReturnForm({ activeLoan, employees, onSubmit, isLoading, error }: {
  activeLoan: AssetDetail['activeLoan']; employees: EmployeeOption[]; onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null;
}) {
  const { hasPermission } = useAuth();
  const [location, setLocation] = useState('');
  const [condition, setCondition] = useState('');
  const [notes, setNotes] = useState('');
  const [returnedAt, setReturnedAt] = useState(() => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()));
  const [receiverId, setReceiverId] = useState('');
  const [outcome, setOutcome] = useState('good');
  const [damageNotes, setDamageNotes] = useState('');
  return <form data-testid="asset-form-return" className="grid grid-cols-1 gap-4 sm:grid-cols-2" onSubmit={(event) => {
    event.preventDefault();
    onSubmit({ location: location || undefined, notes: notes || undefined, returnedAt,
      assetLoanId: activeLoan?.id, returnReceiverEmployeeId: receiverId, conditionAfter: condition, returnOutcome: outcome, damageNotes: damageNotes || undefined,
    });
  }}>
    <label className="text-xs font-semibold">วันที่คืน<input required type="date" min={activeLoan?.borrowed_at} value={returnedAt} onChange={(event) => setReturnedAt(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3" /></label>
    <label className="text-xs font-semibold">สถานที่รับคืน<input value={location} onChange={(event) => setLocation(event.target.value)} placeholder="คลัง IT" className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3" /></label>
    <>
      <label className="text-xs font-semibold">ผู้รับคืน *<select required value={receiverId} onChange={(event) => setReceiverId(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3"><option value="">— เลือกผู้รับคืน —</option>{employees.filter((item) => item.status === 'active').map((item) => <option key={item.id} value={item.id}>{item.employee_code} — {item.first_name_th} {item.last_name_th}</option>)}</select></label>
      <label className="text-xs font-semibold">ผลการคืน<select value={outcome} onChange={(event) => setOutcome(event.target.value)} className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3"><option value="good">ปกติ / พร้อมใช้</option><option value="damaged">ชำรุด / ส่งซ่อม</option>{hasPermission('asset.dispose') && <option value="lost">สูญหาย</option>}</select></label>
    </>
    <label className="text-xs font-semibold sm:col-span-2">สภาพหลังคืน *<textarea required value={condition} onChange={(event) => setCondition(event.target.value)} maxLength={1000} className="mt-1 min-h-[88px] w-full rounded-lg border border-hairline-control bg-surface p-3" /></label>
    {outcome !== 'good' && <label className="text-xs font-semibold sm:col-span-2">รายละเอียดความเสียหายหรือสูญหาย *<textarea required value={damageNotes} onChange={(event) => setDamageNotes(event.target.value)} maxLength={1000} className="mt-1 min-h-[88px] w-full rounded-lg border border-hairline-control bg-surface p-3" /></label>}
    <label className="text-xs font-semibold sm:col-span-2">หมายเหตุ<input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3" /></label>
    {error && <p role="alert" className="text-sm text-red-600 sm:col-span-2">{error}</p>}
    <div className="flex justify-end sm:col-span-2"><Button type="submit" size="sm" isLoading={isLoading} data-testid="asset-return-submit">บันทึกการคืน</Button></div>
  </form>;
}

function TransferForm({ employees, departments, onSubmit, isLoading, error }: { employees: EmployeeOption[]; departments: Department[]; onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null }) {
  const [toEmployeeId, setToEmployeeId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [location, setLocation] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <div data-ui="form-grid" data-testid="asset-form-transfer" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ผู้รับใหม่</label>
        <select value={toEmployeeId} onChange={(e) => setToEmployeeId(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page">
          <option value="">— ไม่เปลี่ยนผู้รับ —</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>{[e.prefix_th, e.first_name_th, e.last_name_th].filter(Boolean).join(' ')}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หน่วยงานปลายทาง</label>
        <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page">
          <option value="">— ไม่ระบุ —</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>{d.name_th}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">สถานที่ปลายทาง</label>
        <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">กำหนดคืน</label>
        <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หมายเหตุ</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button
          size="sm"
          isLoading={isLoading}
          disabled={!toEmployeeId && !departmentId && !location}
          data-testid="asset-transfer-submit"
          onClick={() => onSubmit({ toEmployeeId: toEmployeeId || undefined, departmentId: departmentId || undefined, location: location || undefined, dueDate: dueDate || undefined, notes: notes || undefined })}
        >
          บันทึกการโอนย้าย
        </Button>
      </div>
    </div>
  );
}

function RepairSendForm({ vendors, onSubmit, isLoading, error }: { vendors: ContractVendorRef[]; onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null }) {
  const [vendorId, setVendorId] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [location, setLocation] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <div data-ui="form-grid" data-testid="asset-form-repair-send" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ผู้ให้บริการซ่อม</label>
        <select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page"><option value="">— ระบุชื่อเอง —</option>{vendors.filter((vendor) => vendor.status === 'Active').map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.vendor_code} — {vendor.name}</option>)}</select>
      </div>
      {!vendorId && <div><label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ชื่อผู้ให้บริการ (กรณีไม่มีในทะเบียน)</label><input value={vendorName} onChange={(e) => setVendorName(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" /></div>}
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">สถานที่</label>
        <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หมายเหตุ</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button size="sm" isLoading={isLoading} data-testid="asset-repair-send-submit" onClick={() => onSubmit({ vendorId: vendorId || undefined, vendorName: vendorName || undefined, location: location || undefined, notes: notes || undefined })}>
          บันทึกส่งซ่อม
        </Button>
      </div>
    </div>
  );
}

function RepairReturnForm({ onSubmit, isLoading, error }: { onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null }) {
  const [location, setLocation] = useState('');
  const [condition, setCondition] = useState('');
  const [notes, setNotes] = useState('');
  return (
    <div data-ui="form-grid" data-testid="asset-form-repair-return" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">สถานที่รับคืน</label>
        <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="คลัง IT" className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">สภาพหลังซ่อม</label>
        <input value={condition} onChange={(e) => setCondition(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">หมายเหตุ</label>
        <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button size="sm" isLoading={isLoading} data-testid="asset-repair-return-submit" onClick={() => onSubmit({ location: location || undefined, condition: condition || undefined, notes: notes || undefined })}>
          บันทึกรับคืนจากซ่อม
        </Button>
      </div>
    </div>
  );
}

function VerifyForm({ onSubmit, isLoading, error }: { onSubmit: (v: Record<string, unknown>) => void; isLoading: boolean; error: string | null }) {
  const [result, setResult] = useState<string>(ASSET_AUDIT_RESULTS[0]);
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');
  return (
    <div data-ui="form-grid" data-testid="asset-form-verify" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <p className="text-xs text-ink-secondary sm:col-span-2">ผล “ไม่พบ/สูญหาย” จะบันทึกเป็นข้อยกเว้นจากการตรวจนับ การนำทรัพย์สินออกจากทะเบียนต้องแจ้งสูญหายพร้อมเหตุผลแยกต่างหาก</p>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ผลการตรวจนับ</label>
        <select value={result} onChange={(e) => setResult(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page">
          {ASSET_AUDIT_RESULTS.map((r) => (
            <option key={r} value={r}>{r}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">ตำแหน่งจริง (ถ้าผิดตำแหน่ง)</label>
        <input value={location} onChange={(e) => setLocation(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      <div className="sm:col-span-2">
        <label className="mb-1 block text-xs font-semibold text-ink-secondary dark:text-ink-muted">บันทึกเพิ่มเติม</label>
        <input value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-hairline-control px-3 py-1.5 text-sm dark:border-hairline-control dark:bg-surface-page" />
      </div>
      {error && <p className="text-xs text-red-600 sm:col-span-2">{error}</p>}
      <div className="flex justify-end sm:col-span-2">
        <Button size="sm" isLoading={isLoading} data-testid="asset-verify-submit" onClick={() => onSubmit({ result, location: location || undefined, note: note || undefined })}>
          บันทึกผลตรวจนับ
        </Button>
      </div>
    </div>
  );
}

function AssetLifecyclePanel({ asset, events, onDone }: { asset: AssetDetail['asset']; events: AssetDetail['lifecycleEvents']; onDone: () => void }) {
  const { hasPermission } = useAuth();
  const current = asset.lifecycle_status;
  const next: AssetLifecycleStatus | null = current === 'ordered' ? 'received' : ['received', 'returned'].includes(current) ? 'ready' : null;
  const [notes, setNotes] = useState('');
  const [showDispose, setShowDispose] = useState(false);
  const [disposalStatus, setDisposalStatus] = useState('จำหน่าย/เลิกใช้');
  const mutation = useMutation({
    mutationFn: (toStatus: AssetLifecycleStatus) => apiFetch(`/api/v1/assets/${asset.id}/lifecycle`, { method: 'POST', body: JSON.stringify({ toStatus, notes: notes.trim() || undefined }) }),
    onSuccess: () => { setNotes(''); onDone(); },
  });
  const dispose = useMutation({
    mutationFn: () => apiFetch(`/api/v1/assets/${asset.id}/status`, { method: 'POST', body: JSON.stringify({ status: disposalStatus, remark: notes.trim() }) }),
    onSuccess: () => { setNotes(''); setShowDispose(false); onDone(); },
  });
  return <Card data-testid="asset-lifecycle-panel">
    <CardHeader className="flex flex-wrap items-center justify-between gap-2"><span>วงจรชีวิตทรัพย์สิน</span><Badge variant={assetLifecycleTone[current]}>{ASSET_LIFECYCLE_LABELS[current]}</Badge></CardHeader>
    <CardBody className="space-y-4">
      <div className="flex flex-wrap gap-2">{ASSET_LIFECYCLE_STATUSES.map((status) => <span key={status} className={`rounded-lg border px-3 py-2 text-xs ${current === status ? 'border-primary-500 bg-primary-50 font-semibold text-primary-800 dark:bg-primary-950 dark:text-primary-200' : 'border-hairline text-ink-secondary'}`}>{ASSET_LIFECYCLE_LABELS[status]}</span>)}</div>
      {next && hasPermission('asset.update') && <Button size="sm" variant="outline" isLoading={mutation.isPending} onClick={() => mutation.mutate(next)} data-testid={`asset-lifecycle-${next}`}>เปลี่ยนเป็น{ASSET_LIFECYCLE_LABELS[next]}</Button>}
      {hasPermission('asset.dispose') && ['ready', 'returned'].includes(current) && !asset.owner_employee_id && <Button size="sm" variant="danger" onClick={() => setShowDispose(true)} data-testid="asset-retire">จำหน่าย / แจ้งสูญหาย</Button>}
      {mutation.isError && <p role="alert" className="text-sm text-red-600">{mutation.error instanceof ApiError ? mutation.error.message : 'เปลี่ยนสถานะไม่สำเร็จ กรุณาลองใหม่'}</p>}
      {events.length > 0 && <div className="border-t border-hairline pt-3 text-xs"><p className="mb-2 font-semibold text-ink-secondary">ประวัติวงจรชีวิตล่าสุด</p>{events.slice(0, 5).map((event) => <div key={event.id} className="flex flex-wrap justify-between gap-2 py-1"><span>{event.from_status ? ASSET_LIFECYCLE_LABELS[event.from_status] : 'เริ่มต้น'} → {ASSET_LIFECYCLE_LABELS[event.to_status]}{event.notes ? ` · ${event.notes}` : ''}</span><span className="text-ink-muted">{formatThaiDate(event.event_date, 'd MMM yyyy')}</span></div>)}</div>}
      {showDispose && <Modal title="จำหน่ายหรือแจ้งสูญหาย" size="lg" onClose={() => setShowDispose(false)} closeDisabled={dispose.isPending}>
        <form className="space-y-4 p-5" onSubmit={(event) => { event.preventDefault(); dispose.mutate(); }}>
          <p className="text-sm text-ink-secondary">ทรัพย์สินจะออกจากทะเบียนใช้งานและไม่สามารถยืมหรือส่งซ่อมต่อได้ ประวัติเดิมยังคงเก็บไว้</p>
          <label className="block text-sm font-semibold">ผลการดำเนินการ<select className="mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3" value={disposalStatus} onChange={(event) => setDisposalStatus(event.target.value)}><option>จำหน่าย/เลิกใช้</option><option>สูญหาย</option></select></label>
          <label className="block text-sm font-semibold">เหตุผล *<textarea required maxLength={500} className="mt-1 min-h-[88px] w-full rounded-lg border border-hairline-control bg-surface p-3" value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
          {dispose.isError && <p role="alert" className="text-sm text-red-600">{dispose.error instanceof ApiError ? dispose.error.message : 'ดำเนินการไม่สำเร็จ กรุณาลองใหม่'}</p>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={dispose.isPending} onClick={() => setShowDispose(false)}>ยกเลิก</Button><Button type="submit" variant="danger" isLoading={dispose.isPending} disabled={!notes.trim()}>บันทึก{disposalStatus}</Button></div>
        </form>
      </Modal>}
    </CardBody>
  </Card>;
}

function AssetAttachments({ assetId, attachments, onDone }: { assetId: string; attachments: AssetAttachment[]; onDone: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append('file', file);
      form.append('module', 'asset');
      form.append('targetTable', 'assets');
      form.append('targetId', assetId);
      return apiFetch('/api/v1/files', { method: 'POST', body: form });
    },
    onSuccess: () => { setError(null); if (inputRef.current) inputRef.current.value = ''; onDone(); },
    onError: (value) => setError(value instanceof ApiError ? value.message : 'อัปโหลดไฟล์ไม่สำเร็จ'),
  });
  const openAttachment = async (id: string) => {
    try {
      const result = await apiFetch<{ url: string }>(`/api/v1/files/${id}/signed-url`);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch {
      setError('เปิดไฟล์ไม่สำเร็จ');
    }
  };

  return <Card>
    <CardHeader className="flex items-center gap-2"><Paperclip className="h-4 w-4" />ไฟล์แนบ ({attachments.length})</CardHeader>
    <CardBody className="space-y-3">
      <RequirePermission permission="asset.update">
        <div className="flex flex-wrap items-center gap-2"><input ref={inputRef} type="file" accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.txt" onChange={(event) => { const file = event.target.files?.[0]; if (file) upload.mutate(file); }} disabled={upload.isPending} className="max-w-full text-sm" /><Upload className="h-4 w-4 text-ink-muted" />{upload.isPending && <span className="text-xs text-ink-secondary">กำลังอัปโหลด...</span>}</div>
      </RequirePermission>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {attachments.length === 0 ? <p className="text-sm text-ink-muted">ยังไม่มีเอกสารแนบ</p> : <div className="space-y-1">{attachments.map((attachment) => <button key={attachment.id} type="button" onClick={() => void openAttachment(attachment.id)} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface-header dark:hover:bg-slate-800"><span className="min-w-0 truncate">{attachment.original_filename}</span><span className="flex shrink-0 items-center gap-1 text-xs text-primary-700 dark:text-primary-300"><ExternalLink className="h-3.5 w-3.5" />เปิด</span></button>)}</div>}
    </CardBody>
  </Card>;
}

export function AssetDetailPage() {
  const { hasPermission } = useAuth();
  const location = useLocation();
  const listReturnTo = getListReturnTo(location.state, '/assets');
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [showEdit, setShowEdit] = useState(false);

  const detailQuery = useQuery({
    queryKey: ['asset', id],
    queryFn: () => apiFetch<AssetDetail>(`/api/v1/assets/${id}`),
    enabled: Boolean(id),
  });
  const categoriesQuery = useQuery({ queryKey: ['admin', 'asset-categories'], queryFn: () => apiFetch<AssetCategory[]>('/api/v1/asset-categories') });
  const modelsQuery = useQuery({ queryKey: ['assets', 'models'], queryFn: () => apiFetch<AssetModelCatalog[]>('/api/v1/assets/models') });
  const assetOptionsQuery = useQuery({ queryKey: ['assets', 'options'], queryFn: () => apiFetch<AssetOption[]>('/api/v1/assets/options') });
  const employeesQuery = useQuery({ queryKey: ['employee-options'], queryFn: () => apiFetch<EmployeeOption[]>('/api/v1/employees/options') });
  const departmentsQuery = useQuery({ queryKey: ['admin', 'departments'], queryFn: () => apiFetch<Department[]>('/api/v1/departments') });
  const referencesQuery = useQuery({ queryKey: ['assets', 'reference-options'], queryFn: () => apiFetch<AssetReferenceOptions>('/api/v1/assets/reference-options'), enabled: hasPermission('asset.update') || hasPermission('asset.transfer') });

  const qrMutation = useMutation({
    mutationFn: () => apiFetch(`/api/v1/assets/${id}/qr`, { method: 'POST', body: '{}' }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['asset', id] }),
  });

  if (detailQuery.isError) return <QueryError title="โหลดรายละเอียดทรัพย์สินไม่สำเร็จ" error={detailQuery.error} onRetry={() => void detailQuery.refetch()} isRetrying={detailQuery.isFetching} />;
  if (detailQuery.isLoading) {
    return (
      <div className="flex justify-center py-16" role="status">
        <Loader2 className="h-6 w-6 animate-spin text-ink-muted" aria-hidden="true" />
      </div>
    );
  }
  if (!detailQuery.data) return null;

  const { asset, movements, maintenance, licenses, activeLoan } = detailQuery.data;
  const optionsError = [categoriesQuery, modelsQuery, assetOptionsQuery, referencesQuery].find((query) => query.isError);

  return (
    <div className="flex flex-col gap-4" data-testid="asset-detail-page">
      <button type="button" onClick={() => navigate(listReturnTo)} className="flex w-fit items-center gap-1 text-sm text-ink-secondary hover:text-ink dark:text-ink-muted">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        กลับไปทะเบียนทรัพย์สิน
      </button>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <PageTitle eyebrow="ทรัพย์สินและโครงสร้างพื้นฐาน / ทะเบียนทรัพย์สิน" title={<>{asset.name}</>} description={<>{asset.asset_code}</>} />
        <div className="flex items-center gap-2">
          <Badge variant={assetStatusTone[asset.status]}>{asset.status}</Badge>
          <RequirePermission permission="asset.update">
            <Button size="sm" variant="outline" onClick={() => setShowEdit(true)} data-testid="asset-detail-edit-toggle" aria-haspopup="dialog">
              แก้ไข
            </Button>
          </RequirePermission>
        </div>
      </div>

      {showEdit && (
        <Modal title={`แก้ไขทรัพย์สิน: ${asset.name}`} size="xl" onClose={() => setShowEdit(false)} testId="asset-edit-dialog">
          {optionsError ? <QueryError title="เตรียมแบบฟอร์มไม่สำเร็จ" error={optionsError.error} onRetry={() => { void categoriesQuery.refetch(); void modelsQuery.refetch(); void assetOptionsQuery.refetch(); void referencesQuery.refetch(); }} /> : categoriesQuery.data && referencesQuery.data && modelsQuery.data && assetOptionsQuery.data ? (
            <AssetForm asset={asset} categories={categoriesQuery.data} vendors={referencesQuery.data.vendors} contracts={referencesQuery.data.contracts} models={modelsQuery.data} assetOptions={assetOptionsQuery.data} onClose={() => setShowEdit(false)} />
          ) : (
            <div className="flex items-center justify-center gap-2 px-5 py-12 text-sm text-ink-secondary" role="status">
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
              กำลังเตรียมแบบฟอร์ม...
            </div>
          )}
        </Modal>
      )}

      <AssetLifecyclePanel asset={asset} events={detailQuery.data.lifecycleEvents ?? []} onDone={() => { void queryClient.invalidateQueries({ queryKey: ['asset', id] }); void queryClient.invalidateQueries({ queryKey: ['assets'] }); }} />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>รายละเอียดทรัพย์สิน</CardHeader>
          <CardBody className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            <Info label="หมวดหมู่" value={asset.category?.name ?? '—'} />
            <Info label="ประเภท (ISMS)" value={asset.asset_type} />
            <Info label="ยี่ห้อ/รุ่น" value={[asset.brand, asset.model].filter(Boolean).join(' / ') || '—'} />
            <Info label="S/N" value={asset.serial_number ?? '—'} />
            <Info label="ผู้จำหน่าย" value={asset.vendor?.name ?? asset.vendor_name ?? '—'} />
            <Info label="สัญญา" value={asset.contract ? `${asset.contract.contract_number} — ${asset.contract.name}` : '—'} />
            <Info label="สถานที่" value={asset.location ?? '—'} />
            <Info label="ผู้ถือครอง" value={employeeName(asset.owner)} />
            <Info label="หน่วยงาน" value={asset.department?.name_th ?? '—'} />
            <Info label="กำหนดคืน" value={asset.loan_due_date ? formatThaiDate(asset.loan_due_date, 'd MMM yyyy') : '—'} />
            <Info label="วันที่ซื้อ" value={asset.purchase_date ? formatThaiDate(asset.purchase_date, 'd MMM yyyy') : '—'} />
            <Info label="หมดประกัน" value={asset.warranty_expire ? formatThaiDate(asset.warranty_expire, 'd MMM yyyy') : '—'} />
            <Info label="Purchase Order" value={asset.purchase_order ?? '—'} />
            <Info label="Invoice" value={asset.invoice_number ?? '—'} />
            <Info label="Cost Center" value={asset.cost_center ?? '—'} />
            <Info label="QR / Barcode" value={asset.barcode ?? 'ใช้ Asset Code เป็น QR'} />
            <Info label="ราคา / มูลค่าคงเหลือ" value={`${formatMoney(asset.price)} / ${formatMoney(asset.bookValue)} บาท`} />
            <Info label="ค่าเสื่อม" value={asset.depreciationPct !== null ? `${asset.depreciationPct}%` : '—'} />
            <Info label="ความสำคัญ (ISMS)" value={asset.criticality ?? '—'} />
            <Info label="สถานะ Patch (ISMS)" value={asset.patch_status ?? '—'} />
            <Info label="ตรวจนับล่าสุด" value={asset.last_audit_date ? `${formatThaiDate(asset.last_audit_date, 'd MMM yyyy')} (${asset.audit_status ?? ''})` : 'ยังไม่เคยตรวจนับ'} />
            <Info label="Physical Verification" value={asset.physical_verification_status === 'verified' ? 'Verified' : asset.physical_verification_status === 'exception' ? 'Exception' : 'Pending'} />
            <Info label="Parent Asset" value={asset.parent_asset_id ?? 'ไม่มี'} />
            <Info label="CMDB CI" value={detailQuery.data.configurationItem ? `${detailQuery.data.configurationItem.ci_code} — ${detailQuery.data.configurationItem.name}` : 'ยังไม่มี CI'} />
            {(detailQuery.data.children ?? []).length > 0 && <Info label="Child Assets" value={(detailQuery.data.children ?? []).map((child) => `${child.asset_code} — ${child.name}`).join(', ')} />}
            {asset.notes && <div className="col-span-full"><Info label="หมายเหตุ" value={asset.notes} /></div>}
          </CardBody>
        </Card>

        <Card>
          <CardHeader className="flex items-center justify-between">
            <span>QR Code</span>
            <RequirePermission permission="asset.update">
              <button type="button" onClick={() => qrMutation.mutate()} data-testid="asset-qr-regenerate" aria-label="สร้าง QR Code ใหม่" className="text-primary-700 hover:underline dark:text-primary-300">
                <QrCode className="h-4 w-4" aria-hidden="true" />
              </button>
            </RequirePermission>
          </CardHeader>
          <CardBody className="flex flex-col items-center gap-3">
            {asset.qr_code_url && <img src={asset.qr_code_url} alt={`QR ${asset.asset_code}`} className="h-40 w-40" />}

            {qrMutation.isError && <p role="alert" className="text-xs text-red-600">{qrMutation.error instanceof ApiError ? qrMutation.error.message : 'สร้าง QR ไม่สำเร็จ กรุณาลองใหม่'}</p>}
          </CardBody>
        </Card>
      </div>

      {[employeesQuery, departmentsQuery, referencesQuery].some((query) => query.isError) && <QueryError title="โหลดตัวเลือกดำเนินการไม่สำเร็จ" error={[employeesQuery, departmentsQuery, referencesQuery].find((query) => query.isError)?.error} onRetry={() => { void employeesQuery.refetch(); void departmentsQuery.refetch(); void referencesQuery.refetch(); }} />}
      <ActionPanel
        asset={asset}
        activeLoan={activeLoan}
        employees={employeesQuery.data ?? []}
        departments={departmentsQuery.data ?? []}
        vendors={referencesQuery.data?.vendors ?? []}
        onDone={() => void queryClient.invalidateQueries({ queryKey: ['asset', id] })}
      />

      <AssetAttachments assetId={asset.id} attachments={detailQuery.data.attachments ?? []} onDone={() => void queryClient.invalidateQueries({ queryKey: ['asset', id] })} />

      <Card>
        <CardHeader>ประวัติการเคลื่อนไหว</CardHeader>
        <CardBody>
          {movements.length === 0 && <p className="text-sm text-ink-muted">ยังไม่มีประวัติ</p>}
          {movements.length > 0 && (
            <div className="overflow-x-auto">
              <DataTable className="w-full text-left text-sm">
                <thead className="text-xs uppercase text-ink-secondary dark:text-ink-muted">
                  <tr>
                    <th className="px-2 py-2">วันที่</th>
                    <th className="px-2 py-2">รายการ</th>
                    <th className="px-2 py-2">จาก</th>
                    <th className="px-2 py-2">ถึง</th>
                    <th className="px-2 py-2">หมายเหตุ</th>
                  </tr>
                </thead>
                <tbody>
                  {movements.map((m) => (
                    <tr key={m.id} className="border-t border-hairline-row dark:border-hairline">
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{formatThaiDate(m.action_date, 'd MMM yyyy HH:mm')}</td>
                      <td className="px-2 py-2">{m.status_label ?? m.action_type}</td>
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{employeeName(m.from_employee)}</td>
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{m.to_employee ? employeeName(m.to_employee) : (m.vendor?.name ?? m.vendor_name ?? '—')}</td>
                      <td className="px-2 py-2 text-ink-secondary dark:text-ink-muted">{m.notes ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </DataTable>
            </div>
          )}
        </CardBody>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>ประวัติ PM/บำรุงรักษา</CardHeader>
          <CardBody>
            {maintenance.length === 0 && <p className="text-sm text-ink-muted">ยังไม่มีแผน PM</p>}
            {maintenance.map((p) => (
              <div key={p.id} className="flex items-center justify-between border-b border-hairline-row py-1.5 text-sm last:border-0 dark:border-hairline">
                <span>{formatThaiDate(p.plan_date, 'd MMM yyyy')}</span>
                <span className="text-ink-secondary dark:text-ink-muted">{p.status}</span>
              </div>
            ))}
          </CardBody>
        </Card>
        <Card>
          <CardHeader>License ที่เกี่ยวข้อง</CardHeader>
          <CardBody>
            {licenses.length === 0 && <p className="text-sm text-ink-muted">ไม่มี License ที่ผูกกับทรัพย์สินนี้</p>}
            {licenses.map((l) => (
              <div key={l.id} className="flex items-center justify-between border-b border-hairline-row py-1.5 text-sm last:border-0 dark:border-hairline">
                <span>{l.software_name}</span>
                <span className="text-ink-secondary dark:text-ink-muted">{l.expire_date ? formatThaiDate(l.expire_date, 'd MMM yyyy') : '—'}</span>
              </div>
            ))}
            {(detailQuery.data.legacyLicenseCandidates?.length ?? 0) > 0 && <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200"><p className="font-semibold">ข้อมูล License เดิมที่ต้องตรวจสอบ</p><p className="mt-1">รายการต่อไปนี้อ้างอิงจากข้อความเดิม ยังไม่ยืนยันว่าได้รับการจัดสรรกับเครื่องนี้</p><ul className="mt-2 list-disc pl-5">{detailQuery.data.legacyLicenseCandidates?.map((license) => <li key={license.id}>{license.software_name}</li>)}</ul></div>}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs font-semibold text-ink-muted">{label}</p>
      <p className="text-ink dark:text-ink">{value}</p>
    </div>
  );
}
