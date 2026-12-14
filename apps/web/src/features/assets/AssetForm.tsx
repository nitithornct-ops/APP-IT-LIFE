import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { addMonths, format, parseISO } from 'date-fns';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Button } from '../../components/ui/Button';
import { ApiError, apiFetch } from '../../services/apiClient';
import type { AssetCategory } from '../../types/admin';
import { ASSET_CRITICALITIES, ASSET_TYPES, type Asset, type AssetModelCatalog, type AssetOption } from '../../types/assets';
import type { ContractOption, ContractVendorRef } from '../../types/vendorsContracts';

// Preserve an empty number as empty; Number('') would incorrectly save zero.
const amount = z.union([z.literal(''), z.coerce.number<number>().nonnegative()]).optional();
const schema = z.object({
  name: z.string().trim().min(1, 'กรุณากรอกชื่อทรัพย์สิน').max(150),
  categoryId: z.string().optional(), assetType: z.enum(ASSET_TYPES),
  lifecycleStatus: z.enum(['ordered', 'received', 'ready']).optional(),
  brand: z.string().trim().max(100).optional(), model: z.string().trim().max(100).optional(),
  serialNumber: z.string().trim().max(100).optional(), vendorId: z.string().optional(), contractId: z.string().optional(),
  location: z.string().trim().max(120).optional(), purchaseDate: z.string().optional(), warrantyExpire: z.string().optional(),
  price: amount,
  usefulLifeYears: z.union([z.literal(''), z.coerce.number<number>().int().min(1, 'ระบุอายุใช้งาน 1–50 ปี').max(50)]).optional(),
  depreciationMethod: z.enum(['straight_line', 'declining_balance', 'none']),
  depreciationRate: z.union([z.literal(''), z.coerce.number<number>().min(0).max(100)]).optional(),
  purchaseOrder: z.string().trim().max(120).optional(), invoiceNumber: z.string().trim().max(120).optional(),
  costCenter: z.string().trim().max(100).optional(), barcode: z.string().trim().max(120).optional(),
  assetModelCatalogId: z.string().optional(), parentAssetId: z.string().optional(),
  criticality: z.union([z.enum(ASSET_CRITICALITIES), z.literal('')]).optional(),
  patchStatus: z.string().trim().max(60).optional(), notes: z.string().trim().max(500).optional(), remark: z.string().trim().max(500).optional(),
});
type Values = z.infer<typeof schema>;
const fieldClass = 'mt-1 min-h-[44px] w-full rounded-lg border border-hairline-control bg-surface px-3 py-2 text-sm font-normal dark:bg-surface-page';
const groupClass = 'grid min-w-0 grid-cols-1 gap-4 border-t border-hairline pt-4 sm:grid-cols-3';

export function AssetForm({ asset, categories, vendors, contracts, models, assetOptions = [], onClose }: {
  asset?: Asset; categories: AssetCategory[]; vendors: ContractVendorRef[]; contracts: ContractOption[];
  models: AssetModelCatalog[]; assetOptions?: AssetOption[]; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const prefix = asset ? 'ed' : 'as';
  const { register, handleSubmit, setValue, getValues, formState: { errors } } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: asset?.name ?? '', categoryId: asset?.category_id ?? '', assetType: (asset?.asset_type as Values['assetType']) ?? 'Endpoint',
      lifecycleStatus: 'ready', brand: asset?.brand ?? '', model: asset?.model ?? '', serialNumber: asset?.serial_number ?? '',
      vendorId: asset?.vendor_id ?? '', contractId: asset?.contract_id ?? '', location: asset?.location ?? '',
      purchaseDate: asset?.purchase_date ?? '', warrantyExpire: asset?.warranty_expire ?? '', price: asset?.price ?? '',
      usefulLifeYears: asset?.useful_life_years ?? '', depreciationMethod: asset?.depreciation_method ?? 'straight_line',
      depreciationRate: asset?.depreciation_rate ?? '', purchaseOrder: asset?.purchase_order ?? '', invoiceNumber: asset?.invoice_number ?? '',
      costCenter: asset?.cost_center ?? '', barcode: asset?.barcode ?? '', assetModelCatalogId: asset?.asset_model_catalog_id ?? '',
      parentAssetId: asset?.parent_asset_id ?? '', criticality: (asset?.criticality as Values['criticality']) ?? '',
      patchStatus: asset?.patch_status ?? '', notes: asset?.notes ?? '', remark: asset?.remark ?? '',
    },
  });
  const mutation = useMutation({
    mutationFn: (values: Values) => {
      const empty = asset ? null : undefined;
      const payload = { ...values, lifecycleStatus: asset ? undefined : values.lifecycleStatus,
        categoryId: values.categoryId || empty, vendorId: values.vendorId || empty, contractId: values.contractId || empty,
        assetModelCatalogId: values.assetModelCatalogId || empty, parentAssetId: values.parentAssetId || empty,
        criticality: values.criticality || empty, price: values.price === '' ? empty : values.price,
        usefulLifeYears: values.usefulLifeYears === '' ? empty : values.usefulLifeYears,
        depreciationRate: values.depreciationRate === '' ? empty : values.depreciationRate,
      };
      return apiFetch(asset ? `/api/v1/assets/${asset.id}` : '/api/v1/assets', { method: asset ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['assets'] });
      if (asset) void queryClient.invalidateQueries({ queryKey: ['asset', asset.id] });
      onClose();
    },
  });
  function catalogWarranty(model: AssetModelCatalog | undefined, purchaseDate: string) {
    if (model?.default_warranty_months != null && purchaseDate) {
      setValue('warrantyExpire', format(addMonths(parseISO(purchaseDate), model.default_warranty_months), 'yyyy-MM-dd'), { shouldDirty: true });
    }
  }
  function chooseModel(id: string) {
    const model = models.find((item) => item.id === id);
    if (!model) return;
    setValue('assetType', model.asset_type as Values['assetType'], { shouldDirty: true });
    setValue('brand', model.brand ?? '', { shouldDirty: true }); setValue('model', model.model ?? '', { shouldDirty: true });
    setValue('usefulLifeYears', model.default_useful_life_years ?? '', { shouldDirty: true });
    setValue('depreciationMethod', model.depreciation_method, { shouldDirty: true });
    setValue('costCenter', model.default_cost_center ?? '', { shouldDirty: true });
    catalogWarranty(model, getValues('purchaseDate') ?? '');
  }
  const input = (key: keyof Values, label: string, type = 'text', extra: Record<string, string | number> = {}) => (
    <label className="block min-w-0 text-xs font-semibold text-ink-secondary" htmlFor={`${prefix}-${key}`}>
      {label}<input id={`${prefix}-${key}`} type={type} className={fieldClass} {...register(key)} {...extra}
        aria-invalid={Boolean(errors[key])} aria-describedby={errors[key] ? `${prefix}-${key}-error` : undefined}
        data-testid={key === 'name' ? (asset ? 'asset-edit-name' : 'asset-create-name') : undefined} />
      {errors[key] && <span id={`${prefix}-${key}-error`} role="alert" className="mt-1 block text-red-600">{errors[key]?.message}</span>}
    </label>
  );
  return <form onSubmit={handleSubmit((values) => mutation.mutate(values))} data-testid={asset ? 'asset-edit-form' : 'asset-create-form'} className="space-y-5 p-5" noValidate>
    <fieldset disabled={mutation.isPending} className="min-w-0 space-y-5">
      <fieldset className={groupClass}>
        <legend className="px-1 text-sm font-semibold text-ink">ข้อมูลทั่วไป</legend>
        {input('name', 'ชื่อทรัพย์สิน *')}
        <label className="text-xs font-semibold text-ink-secondary">หมวดหมู่<select className={fieldClass} {...register('categoryId')} data-testid={asset ? undefined : 'asset-create-category'}><option value="">— ไม่ระบุ —</option>{categories.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-ink-secondary">ประเภททรัพย์สิน<select className={fieldClass} {...register('assetType')}>{ASSET_TYPES.map((value) => <option key={value}>{value}</option>)}</select></label>
        <label className="text-xs font-semibold text-ink-secondary">รุ่นมาตรฐาน (Model Catalog)<select className={fieldClass} {...register('assetModelCatalogId', { onChange: (event) => chooseModel(event.target.value) })}><option value="">— ไม่ระบุ —</option>{models.map((item) => <option key={item.id} value={item.id}>{item.model_code} — {item.name}</option>)}</select></label>
        {input('brand', 'ยี่ห้อ')}{input('model', 'รุ่น')}{input('serialNumber', 'หมายเลขเครื่อง (S/N)')}{input('barcode', 'QR / Barcode')}{input('location', 'สถานที่')}
        {!asset && <label className="text-xs font-semibold text-ink-secondary">สถานะเริ่มต้น<select className={fieldClass} {...register('lifecycleStatus')}><option value="ready">พร้อมใช้</option><option value="ordered">สั่งซื้อ</option><option value="received">รับเข้า / รอเตรียมพร้อม</option></select></label>}
        {asset && <label className="text-xs font-semibold text-ink-secondary">ทรัพย์สินหลัก (Parent Asset)<select className={fieldClass} {...register('parentAssetId')}><option value="">— ไม่ระบุ —</option>{assetOptions.filter((item) => item.id !== asset.id).map((item) => <option key={item.id} value={item.id}>{item.asset_code} — {item.name}</option>)}</select></label>}
      </fieldset>
      <fieldset className={groupClass}>
        <legend className="px-1 text-sm font-semibold text-ink">การจัดซื้อ</legend>
        <label className="text-xs font-semibold text-ink-secondary">ผู้จำหน่าย<select className={fieldClass} {...register('vendorId')}><option value="">— ไม่ระบุ —</option>{vendors.map((item) => <option key={item.id} value={item.id}>{item.vendor_code} — {item.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-ink-secondary">สัญญาที่ครอบคลุม<select className={fieldClass} {...register('contractId')}><option value="">— ไม่ระบุ —</option>{contracts.map((item) => <option key={item.id} value={item.id}>{item.contract_number} — {item.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-ink-secondary">วันที่ซื้อ<input type="date" className={fieldClass} {...register('purchaseDate', { onChange: (event) => catalogWarranty(models.find((item) => item.id === getValues('assetModelCatalogId')), event.target.value) })} /></label>
        {input('purchaseOrder', 'เลขที่ใบสั่งซื้อ (PO)')}{input('invoiceNumber', 'เลขที่ใบแจ้งหนี้')}{input('costCenter', 'ศูนย์ต้นทุน (Cost Center)')}
      </fieldset>
      <fieldset className={groupClass}>
        <legend className="px-1 text-sm font-semibold text-ink">ประกันและค่าเสื่อม</legend>
        {input('warrantyExpire', 'วันสิ้นสุดประกัน', 'date')}{input('price', 'ราคา (บาท)', 'number', { min: 0, step: '0.01' })}
        {input('usefulLifeYears', 'อายุใช้งาน (ปี)', 'number', { min: 1, max: 50 })}
        <label className="text-xs font-semibold text-ink-secondary">วิธีคิดค่าเสื่อม<select className={fieldClass} {...register('depreciationMethod')}><option value="straight_line">เส้นตรง</option><option value="declining_balance">ยอดลดลง</option><option value="none">ไม่คิดค่าเสื่อม</option></select></label>
        {input('depreciationRate', 'อัตราค่าเสื่อม (%)', 'number', { min: 0, max: 100, step: '0.01' })}
      </fieldset>
      <fieldset className={groupClass}>
        <legend className="px-1 text-sm font-semibold text-ink">ข้อมูลเพิ่มเติม</legend>
        <label className="text-xs font-semibold text-ink-secondary">ความสำคัญ<select className={fieldClass} {...register('criticality')}><option value="">— ไม่ระบุ —</option>{ASSET_CRITICALITIES.map((value) => <option key={value}>{value}</option>)}</select></label>
        {input('patchStatus', 'สถานะ Patch')}{input('notes', 'หมายเหตุ')}{input('remark', 'ข้อสังเกต')}
      </fieldset>
    </fieldset>
    {mutation.isError && <p role="alert" className="text-sm text-red-600">{mutation.error instanceof ApiError ? mutation.error.message : 'บันทึกทรัพย์สินไม่สำเร็จ กรุณาลองใหม่'}</p>}
    <div className="flex justify-end gap-2 border-t border-hairline pt-4">
      <Button type="button" size="sm" variant="outline" disabled={mutation.isPending} onClick={onClose}>ยกเลิก</Button>
      <Button type="submit" size="sm" isLoading={mutation.isPending} data-testid={asset ? 'asset-edit-save' : 'asset-create-submit'}>บันทึก</Button>
    </div>
  </form>;
}
