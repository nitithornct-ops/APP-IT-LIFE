import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Asset, AssetModelCatalog } from '../../types/assets';
import { AssetForm } from './AssetForm';
import { ReturnForm } from './AssetDetailPage';

const mocks = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('../../services/apiClient', async (original) => ({ ...await original<typeof import('../../services/apiClient')>(), apiFetch: mocks.apiFetch }));
vi.mock('../../stores/authContext', () => ({ useAuth: () => ({ hasPermission: () => true }) }));
afterEach(() => { cleanup(); mocks.apiFetch.mockReset(); });
function mount(content: React.ReactNode) {
  return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><MemoryRouter>{content}</MemoryRouter></QueryClientProvider>);
}
const emptyOptions = { categories: [], vendors: [], contracts: [], models: [] };

describe('asset form behavior', () => {
  it('creates a ready asset without converting unspecified cost to zero', async () => {
    mocks.apiFetch.mockResolvedValue({});
    mount(<AssetForm {...emptyOptions} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('ชื่อทรัพย์สิน *'), { target: { value: 'เครื่องทดสอบ' } });
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalled());
    const body = JSON.parse(mocks.apiFetch.mock.calls[0][1].body);
    expect(body).toMatchObject({ name: 'เครื่องทดสอบ', lifecycleStatus: 'ready' });
    expect(body).not.toHaveProperty('price');
    expect(body).not.toHaveProperty('usefulLifeYears');
  });
  it('actually clears relationships and numeric fields on an existing asset', async () => {
    mocks.apiFetch.mockResolvedValue({});
    const asset = { id: 'asset-1', name: 'อุปกรณ์เดิม', asset_type: 'Endpoint', category_id: 'category-1', vendor_id: 'vendor-1', contract_id: 'contract-1', asset_model_catalog_id: 'model-1', parent_asset_id: 'parent-1', price: 1200, useful_life_years: 5, depreciation_rate: 20 } as Asset;
    mount(<AssetForm {...emptyOptions} asset={asset} onClose={vi.fn()} />);
    for (const label of ['หมวดหมู่', 'ผู้จำหน่าย', 'สัญญาที่ครอบคลุม', 'รุ่นมาตรฐาน (Model Catalog)', 'ทรัพย์สินหลัก (Parent Asset)']) fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
    for (const label of ['ราคา (บาท)', 'อายุใช้งาน (ปี)', 'อัตราค่าเสื่อม (%)']) fireEvent.change(screen.getByLabelText(label), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }));
    await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalled());
    expect(JSON.parse(mocks.apiFetch.mock.calls[0][1].body)).toMatchObject({ categoryId: null, vendorId: null, contractId: null, assetModelCatalogId: null, parentAssetId: null, price: null, usefulLifeYears: null, depreciationRate: null });
  });
  it('fills catalog defaults visibly and calculates warranty from the purchase date', () => {
    const model = { id: 'model-1', model_code: 'NB', name: 'Notebook', asset_type: 'Endpoint', brand: 'Dell', model: 'Latitude', default_useful_life_years: 5, default_warranty_months: 12, depreciation_method: 'declining_balance', default_cost_center: 'IT' } as AssetModelCatalog;
    mount(<AssetForm {...emptyOptions} models={[model]} onClose={vi.fn()} />);
    fireEvent.change(screen.getByLabelText('วันที่ซื้อ'), { target: { value: '2026-11-25' } });
    fireEvent.change(screen.getByLabelText('รุ่นมาตรฐาน (Model Catalog)'), { target: { value: model.id } });
    expect(screen.getByLabelText('ยี่ห้อ')).toHaveValue('Dell');
    expect(screen.getByLabelText('รุ่น', { exact: true })).toHaveValue('Latitude');
    expect(screen.getByLabelText('อายุใช้งาน (ปี)')).toHaveValue(5);
    expect(screen.getByLabelText('วันสิ้นสุดประกัน')).toHaveValue('2027-11-25');
    expect(screen.getByLabelText('วิธีคิดค่าเสื่อม')).toHaveValue('declining_balance');
  });
  it('preserves the draft when saving fails and allows retry', async () => {
    mocks.apiFetch.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValue({});
    const close = vi.fn();
    mount(<AssetForm {...emptyOptions} onClose={close} />);
    fireEvent.change(screen.getByLabelText('ชื่อทรัพย์สิน *'), { target: { value: 'เครื่องเดิม' } });
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('ชื่อทรัพย์สิน *')).toHaveValue('เครื่องเดิม');
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^บันทึก$/ }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
  });
  it('collects complete return evidence for a document-backed loan', () => {
    const submit = vi.fn();
    mount(<ReturnForm activeLoan={{ id: 'loan-1', borrowed_at: '2026-11-01', due_at: '2026-11-30', status: 'active' }} employees={[{ id: 'receiver-1', employee_code: 'EMP-1', first_name_th: 'ผู้รับ', last_name_th: 'คืน', status: 'active' } as never]} onSubmit={submit} isLoading={false} error={null} />);
    fireEvent.change(screen.getByLabelText('ผู้รับคืน *'), { target: { value: 'receiver-1' } });
    fireEvent.change(screen.getByLabelText('วันที่คืน'), { target: { value: '2026-11-25' } });
    fireEvent.change(screen.getByLabelText('ผลการคืน'), { target: { value: 'damaged' } });
    fireEvent.change(screen.getByLabelText('สภาพหลังคืน *'), { target: { value: 'หน้าจอแตก' } });
    fireEvent.change(screen.getByLabelText('รายละเอียดความเสียหายหรือสูญหาย *'), { target: { value: 'ตกขณะใช้งาน' } });
    fireEvent.click(screen.getByRole('button', { name: 'บันทึกการคืน' }));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({ assetLoanId: 'loan-1', returnedAt: '2026-11-25', returnReceiverEmployeeId: 'receiver-1', conditionAfter: 'หน้าจอแตก', returnOutcome: 'damaged', damageNotes: 'ตกขณะใช้งาน' }));
  });
});
