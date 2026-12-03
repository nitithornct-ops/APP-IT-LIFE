import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Fragment, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable, DataTableRow } from './DataTable';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** เนื้อหาเฉพาะเซลล์ข้อมูล โดยตัดคอลัมน์ "ลำดับ" ที่ตารางเติมให้ทุกโมดูลออก */
function dataCellTexts(): (string | null)[] {
  return screen.getAllByRole('cell')
    .filter((cell) => cell.getAttribute('data-label') !== 'ลำดับ')
    .map((cell) => cell.textContent);
}

describe('DataTable', () => {
  it('keeps the correct mobile field labels when a preceding column is hidden', () => {
    render(
      <DataTable rowNumber={false}>
        <thead><tr><th>รหัส</th><th>ชื่อ</th><th>สถานที่</th></tr></thead>
        <tbody><tr><td>AST-001</td><td>เครื่องสำรอง</td><td>อาคารสำนักงาน</td></tr></tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: /คอลัมน์/ }));
    fireEvent.click(screen.getByRole('button', { name: 'รหัส' }));

    expect(screen.getByText('AST-001').closest('td')).not.toBeVisible();
    expect(screen.getByText('เครื่องสำรอง').closest('td')).toHaveAttribute('data-label', 'ชื่อ');
    expect(screen.getByText('อาคารสำนักงาน').closest('td')).toHaveAttribute('data-label', 'สถานที่');
  });

  it('groups multiple cell paragraphs together and labels rows inside a Fragment', () => {
    const longName = 'เครื่องคอมพิวเตอร์สำหรับฝ่ายวางแผนและพัฒนาระบบสารสนเทศประจำอาคารสำนักงาน';
    render(
      <DataTable mode="server" toolbar={false} pagination={false}>
        <thead><tr><th>ทรัพย์สิน</th><th>สถานะ</th></tr></thead>
        <tbody>
          <Fragment>
            <tr><td><p>{longName}</p><p>AST-001</p><div>ฝ่ายเทคโนโลยีสารสนเทศ</div></td><td>ใช้งาน</td></tr>
            <tr><td colSpan={2}>ประวัติการเปลี่ยนผู้รับผิดชอบ</td></tr>
          </Fragment>
        </tbody>
      </DataTable>,
    );

    const cell = screen.getByText(longName).closest('td');
    expect(cell).toHaveAttribute('data-label', 'ทรัพย์สิน');
    expect(cell?.children).toHaveLength(1);
    expect(cell?.firstElementChild?.children).toHaveLength(3);
    const expanded = screen.getByText('ประวัติการเปลี่ยนผู้รับผิดชอบ').closest('td');
    expect(expanded).toHaveAttribute('data-table-spanning', 'true');
    expect(expanded).toHaveAttribute('colspan', '3');
    expect(expanded).not.toHaveAttribute('data-label');
  });

  it('keeps horizontal table opt-out and its original cell content available', () => {
    render(
      <DataTable cardOnMobile={false} rowNumber={false} toolbar={false} pagination={false}>
        <thead><tr><th>สิทธิ์</th></tr></thead>
        <tbody><tr><td><span>ticket.view</span></td></tr></tbody>
      </DataTable>,
    );

    const cell = screen.getByText('ticket.view').closest('td');
    expect(cell?.firstElementChild?.tagName).toBe('SPAN');
    expect(screen.getByRole('table')).not.toHaveClass('data-table-cards');
  });

  it('uses the global 10-row pagination and changes only table rows', () => {
    render(
      <DataTable>
        <thead><tr><th>รายการ</th></tr></thead>
        <tbody>{Array.from({ length: 12 }, (_, index) => <tr key={index}><td>แถว {index + 1}</td></tr>)}</tbody>
      </DataTable>,
    );

    expect(screen.getByText('แถว 1')).toBeVisible();
    expect(screen.queryByText('แถว 11')).not.toBeInTheDocument();
    expect(screen.getByText('รายการ 1–10 จาก 12')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'หน้าถัดไป' }));
    expect(screen.getByText('แถว 11')).toBeVisible();
    expect(screen.queryByText('แถว 1')).not.toBeInTheDocument();
    expect(screen.getByText('หน้า 2 / 2')).toBeVisible();
  });

  it('supports the standard page-size choices', () => {
    render(
      <DataTable>
        <tbody>{Array.from({ length: 30 }, (_, index) => <tr key={index}><td>รายการ {index + 1}</td></tr>)}</tbody>
      </DataTable>,
    );

    fireEvent.change(screen.getByRole('combobox', { name: 'จำนวนรายการต่อหน้า' }), { target: { value: '25' } });
    expect(screen.getByText('รายการ 1–25 จาก 30')).toBeVisible();
    expect(screen.getByText('รายการ 25')).toBeVisible();
    expect(screen.queryByText('รายการ 26')).not.toBeInTheDocument();
  });

  it('searches rows and filters a selected column', () => {
    render(
      <DataTable>
        <thead><tr><th>ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody>
          <tr><td>Printer A</td><td>ใช้งาน</td></tr>
          <tr><td>Notebook B</td><td>ซ่อมบำรุง</td></tr>
          <tr><td>Notebook C</td><td>ใช้งาน</td></tr>
        </tbody>
      </DataTable>,
    );

    fireEvent.change(screen.getByRole('searchbox', { name: 'ค้นหาในตาราง' }), { target: { value: 'Notebook' } });
    expect(screen.queryByText('Printer A')).not.toBeInTheDocument();
    expect(screen.getByText('Notebook B')).toBeVisible();

    fireEvent.change(screen.getByRole('combobox', { name: 'เลือกคอลัมน์สำหรับกรอง' }), { target: { value: '1' } });
    fireEvent.change(screen.getByRole('textbox', { name: 'ค่าที่ต้องการกรองใน สถานะ' }), { target: { value: 'ใช้งาน' } });
    expect(screen.queryByText('Notebook B')).not.toBeInTheDocument();
    expect(screen.getByText('Notebook C')).toBeVisible();
  });

  it('allows columns to be hidden while keeping at least one visible', () => {
    render(
      <DataTable>
        <thead><tr><th>ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody><tr><td>Printer A</td><td>ใช้งาน</td></tr></tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: /คอลัมน์/ }));
    fireEvent.click(screen.getByRole('button', { name: 'สถานะ' }));
    expect(screen.getByText('ใช้งาน')).not.toBeVisible();
    expect(screen.getByText('Printer A')).toBeVisible();
  });

  it('exports the filtered visible rows as CSV', () => {
    const createObjectURL = vi.fn(() => 'blob:table-export');
    const revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });

    render(
      <DataTable exportFileName="assets.csv">
        <thead><tr><th>ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody>
          <tr><td>Printer A</td><td>ใช้งาน</td></tr>
          <tr><td>Notebook B</td><td>ซ่อมบำรุง</td></tr>
        </tbody>
      </DataTable>,
    );

    fireEvent.change(screen.getByRole('searchbox', { name: 'ค้นหาในตาราง' }), { target: { value: 'Printer' } });
    fireEvent.click(screen.getByRole('button', { name: 'ส่งออกหน้านี้' }));
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:table-export');
    click.mockRestore();
  });

  it('ส่งออกเซลล์ที่ขึ้นต้นด้วยสูตรเป็นข้อความ ไม่ให้ Excel รันเป็นสูตร', () => {
    const written: string[] = [];
    class RecordingBlob {
      constructor(parts: string[]) { written.push(parts.join('')); }
    }
    vi.stubGlobal('Blob', RecordingBlob);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:table-export') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });

    render(
      <DataTable exportFileName="assets.csv">
        <thead><tr><th>ชื่อ</th><th>หมายเหตุ</th></tr></thead>
        <tbody><tr><td>=cmd|' /C calc'!A0</td><td>ปกติ</td></tr></tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ส่งออกหน้านี้' }));
    vi.unstubAllGlobals();

    expect(written).toHaveLength(1);
    expect(written[0]).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(written[0]).not.toContain(`,"=cmd`);
  });

  it('mode="server" แยก search/filter/pagination ไปให้หน้า แต่ยังเลือกคอลัมน์และส่งออกหน้าปัจจุบันได้', () => {
    render(
      <DataTable mode="server">
        <thead><tr><th>ชื่อ</th></tr></thead>
        <tbody>{Array.from({ length: 12 }, (_, index) => <tr key={index}><td>แถว {index + 1}</td></tr>)}</tbody>
      </DataTable>,
    );

    expect(screen.queryByRole('searchbox', { name: 'ค้นหาในตาราง' })).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'เลือกคอลัมน์สำหรับกรอง' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ส่งออกหน้านี้' })).toBeVisible();
    expect(screen.getByRole('button', { name: /คอลัมน์/ })).toBeVisible();
    expect(screen.queryByRole('navigation', { name: 'การแบ่งหน้าตาราง' })).not.toBeInTheDocument();
  });

  it('mode="server" ปิดการส่งออกหน้าปัจจุบันได้เมื่อหน้ามีตัวส่งออกผลที่กรองแล้ว', () => {
    render(
      <DataTable mode="server" currentPageExport={false}>
        <thead><tr><th>ชื่อ</th></tr></thead>
        <tbody><tr><td>แถว 1</td></tr></tbody>
      </DataTable>,
    );

    expect(screen.queryByRole('button', { name: 'ส่งออกหน้านี้' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /คอลัมน์/ })).toBeVisible();
  });

  it('mode="server" แสดงทุกแถวที่หน้าส่งมาโดยไม่ตัดหน้าเอง', () => {
    render(
      <DataTable mode="server">
        <thead><tr><th>ชื่อ</th></tr></thead>
        <tbody>{Array.from({ length: 12 }, (_, index) => <tr key={index}><td>แถว {index + 1}</td></tr>)}</tbody>
      </DataTable>,
    );

    expect(screen.getByText('แถว 1')).toBeVisible();
    expect(screen.getByText('แถว 12')).toBeVisible();
  });
  it('เรียงขึ้น/ลง/กลับค่าเดิม เมื่อกดหัวคอลัมน์ที่มี data-sort-key', () => {
    render(
      <DataTable pagination={false} toolbar={false}>
        <thead><tr><th data-sort-key="name">ชื่อ</th></tr></thead>
        <tbody>
          <tr><td>บี</td></tr>
          <tr><td>เอ</td></tr>
          <tr><td>ซี</td></tr>
        </tbody>
      </DataTable>,
    );

    const header = screen.getByRole('button', { name: 'ชื่อ' });
    const names = dataCellTexts;

    expect(names()).toEqual(['บี', 'เอ', 'ซี']);

    fireEvent.click(header);
    expect(names()).toEqual(['ซี', 'บี', 'เอ']);

    fireEvent.click(header);
    expect(names()).toEqual(['เอ', 'บี', 'ซี']);

    fireEvent.click(header);
    expect(names()).toEqual(['บี', 'เอ', 'ซี']);
  });

  it('ประกาศ aria-sort ตามทิศทางที่เรียงอยู่', () => {
    render(
      <DataTable pagination={false} toolbar={false}>
        <thead><tr><th data-sort-key="name">ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody><tr><td>เอ</td><td>ใช้งาน</td></tr></tbody>
      </DataTable>,
    );

    const sortable = screen.getByRole('columnheader', { name: /ชื่อ/ });
    expect(sortable).toHaveAttribute('aria-sort', 'none');
    // คอลัมน์ที่ไม่ได้ประกาศ data-sort-key ต้องไม่กลายเป็นปุ่ม
    expect(screen.getByRole('columnheader', { name: 'สถานะ' })).not.toHaveAttribute('aria-sort');
    expect(screen.queryByRole('button', { name: 'สถานะ' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'ชื่อ' }));
    expect(sortable).toHaveAttribute('aria-sort', 'ascending');
    fireEvent.click(screen.getByRole('button', { name: 'ชื่อ' }));
    expect(sortable).toHaveAttribute('aria-sort', 'descending');
  });

  it('ใช้ data-sort-value แทนข้อความที่แสดง เพื่อให้วันที่และตัวเลขเรียงถูก', () => {
    render(
      <DataTable pagination={false} toolbar={false}>
        <thead><tr><th data-sort-key="due">ครบกำหนด</th></tr></thead>
        <tbody>
          <tr><td data-sort-value="2026-03-01">1 มี.ค. 2569</td></tr>
          <tr><td data-sort-value="2026-01-15">15 ม.ค. 2569</td></tr>
          <tr><td data-sort-value="2026-02-20">20 ก.พ. 2569</td></tr>
        </tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ครบกำหนด' }));
    expect(dataCellTexts()).toEqual(['15 ม.ค. 2569', '20 ก.พ. 2569', '1 มี.ค. 2569']);
  });

  it('ดันแถวที่ไม่มีค่าไปท้ายเสมอ ไม่ว่าจะเรียงขึ้นหรือลง', () => {
    render(
      <DataTable pagination={false} toolbar={false}>
        <thead><tr><th data-sort-key="score">คะแนน</th></tr></thead>
        <tbody>
          <tr><td>3</td></tr>
          <tr><td /></tr>
          <tr><td>1</td></tr>
        </tbody>
      </DataTable>,
    );

    const header = screen.getByRole('button', { name: 'คะแนน' });
    const scores = dataCellTexts;

    fireEvent.click(header);
    expect(scores()).toEqual(['1', '3', '']);
    fireEvent.click(header);
    expect(scores()).toEqual(['3', '1', '']);
  });

  it('mode="server" ไม่เรียงเอง แต่แจ้ง onSortChange ให้หน้าไปยิง API', () => {
    const onSortChange = vi.fn();
    render(
      <DataTable mode="server" sort={null} onSortChange={onSortChange}>
        <thead><tr><th data-sort-key="due_at">ครบกำหนด SLA</th></tr></thead>
        <tbody>
          <tr><td>บี</td></tr>
          <tr><td>เอ</td></tr>
        </tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ครบกำหนด SLA' }));
    expect(onSortChange).toHaveBeenCalledWith({ key: 'due_at', order: 'asc' });
    // ลำดับแถวต้องไม่ถูกแตะ เพราะ API เป็นคนเรียง
    expect(dataCellTexts()).toEqual(['บี', 'เอ']);
  });

  it('mode="server" หมุน asc → desc → ล้างค่า ตามสถานะที่หน้าส่งมา', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(
      <DataTable mode="server" sort={{ key: 'due_at', order: 'asc' }} onSortChange={onSortChange}>
        <thead><tr><th data-sort-key="due_at">ครบกำหนด SLA</th></tr></thead>
        <tbody><tr><td>เอ</td></tr></tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'ครบกำหนด SLA' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'due_at', order: 'desc' });

    rerender(
      <DataTable mode="server" sort={{ key: 'due_at', order: 'desc' }} onSortChange={onSortChange}>
        <thead><tr><th data-sort-key="due_at">ครบกำหนด SLA</th></tr></thead>
        <tbody><tr><td>เอ</td></tr></tbody>
      </DataTable>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'ครบกำหนด SLA' }));
    expect(onSortChange).toHaveBeenLastCalledWith(null);
  });
  it('data-sort-label ตั้งชื่อปุ่มได้ เมื่อหัวคอลัมน์รวมหลายอย่าง', () => {
    const onSortChange = vi.fn();
    render(
      <DataTable mode="server" sort={null} onSortChange={onSortChange}>
        <thead><tr><th data-sort-key="due_at" data-sort-label="เรียงตามวันครบกำหนด SLA">สถานะ/SLA</th></tr></thead>
        <tbody><tr><td>เอ</td></tr></tbody>
      </DataTable>,
    );

    // หัวคอลัมน์ต้องยังหาเจอด้วยชื่อของมันเอง ไม่ใช่ถูกคำขยายของปุ่มกลบทับ
    expect(screen.getByRole('columnheader', { name: /สถานะ\/SLA/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /เรียงตามวันครบกำหนด SLA/ }));
    expect(onSortChange).toHaveBeenCalledWith({ key: 'due_at', order: 'asc' });
  });
  it('จำคอลัมน์ที่ซ่อนและจำนวนแถวต่อหน้าไว้เมื่อมี tableId', () => {
    const markup = (
      <DataTable tableId="assets">
        <thead><tr><th>ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody>{Array.from({ length: 30 }, (_, index) => <tr key={index}><td>แถว {index + 1}</td><td>ใช้งาน</td></tr>)}</tbody>
      </DataTable>
    );

    const first = render(markup);
    fireEvent.click(screen.getByRole('button', { name: /คอลัมน์/ }));
    fireEvent.click(screen.getByRole('button', { name: 'สถานะ' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'จำนวนรายการต่อหน้า' }), { target: { value: '25' } });
    expect(screen.getAllByText('ใช้งาน')[0]).not.toBeVisible();
    first.unmount();

    render(markup);
    expect(screen.getAllByText('ใช้งาน')[0]).not.toBeVisible();
    expect(screen.getByRole('combobox', { name: 'จำนวนรายการต่อหน้า' })).toHaveValue('25');
  });

  it('ไม่จำอะไรเลยเมื่อไม่ได้ระบุ tableId', () => {
    const before = localStorage.length;
    render(
      <DataTable>
        <thead><tr><th>ชื่อ</th><th>สถานะ</th></tr></thead>
        <tbody><tr><td>แถว 1</td><td>ใช้งาน</td></tr></tbody>
      </DataTable>,
    );
    fireEvent.click(screen.getByRole('button', { name: /คอลัมน์/ }));
    fireEvent.click(screen.getByRole('button', { name: 'สถานะ' }));
    expect(localStorage.length).toBe(before);
  });

  it('แสดงทุกคอลัมน์ได้จากปุ่มกลางของทุกตาราง', () => {
    localStorage.setItem('itlife-table:complete-columns', JSON.stringify({ hidden: ['Status'] }));
    render(
      <DataTable tableId="complete-columns">
        <thead><tr><th>Name</th><th>Status</th></tr></thead>
        <tbody><tr><td>Asset 1</td><td>Active</td></tr></tbody>
      </DataTable>,
    );

    expect(screen.getByText('Status', { selector: 'th' })).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'แสดงทั้งหมด' }));
    expect(screen.getByText('Status', { selector: 'th' })).toBeVisible();
    expect(JSON.parse(localStorage.getItem('itlife-table:complete-columns') ?? '{}')).toEqual({ hidden: [], pageSize: 10 });
  });

  it('ค่าที่เสียใน localStorage ไม่ทำให้ตารางพัง', () => {
    localStorage.setItem('itlife-table:broken', '{ not json');
    render(
      <DataTable tableId="broken">
        <thead><tr><th>ชื่อ</th></tr></thead>
        <tbody><tr><td>แถว 1</td></tr></tbody>
      </DataTable>,
    );
    expect(screen.getByText('แถว 1')).toBeVisible();
  });
  it('เลือกทีละแถวและแจ้ง id กลับไปให้หน้า', () => {
    const onSelectionChange = vi.fn();
    render(
      <DataTable mode="server" selectable selectedIds={[]} onSelectionChange={onSelectionChange}>
        <thead><tr><th>เรื่อง</th></tr></thead>
        <tbody>
          <tr data-row-id="t-1"><td>ใบที่ 1</td></tr>
          <tr data-row-id="t-2"><td>ใบที่ 2</td></tr>
        </tbody>
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'เลือกรายการ t-2' }));
    expect(onSelectionChange).toHaveBeenCalledWith(['t-2']);
  });

  it('เลือกทั้งหน้าแล้วกดซ้ำเพื่อยกเลิกเฉพาะแถวในหน้านี้', () => {
    const onSelectionChange = vi.fn();
    const rows = (
      <tbody>
        <tr data-row-id="t-1"><td>ใบที่ 1</td></tr>
        <tr data-row-id="t-2"><td>ใบที่ 2</td></tr>
      </tbody>
    );

    const { rerender } = render(
      <DataTable mode="server" selectable selectedIds={['จากหน้าอื่น']} onSelectionChange={onSelectionChange}>
        <thead><tr><th>เรื่อง</th></tr></thead>
        {rows}
      </DataTable>,
    );

    fireEvent.click(screen.getByRole('checkbox', { name: 'เลือกทุกรายการในหน้านี้' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['จากหน้าอื่น', 't-1', 't-2']);

    rerender(
      <DataTable mode="server" selectable selectedIds={['จากหน้าอื่น', 't-1', 't-2']} onSelectionChange={onSelectionChange}>
        <thead><tr><th>เรื่อง</th></tr></thead>
        {rows}
      </DataTable>,
    );
    // ยกเลิกทั้งหน้าแล้วต้องไม่ไปลบรายการที่เลือกไว้จากหน้าอื่น
    fireEvent.click(screen.getByRole('checkbox', { name: 'เลือกทุกรายการในหน้านี้' }));
    expect(onSelectionChange).toHaveBeenLastCalledWith(['จากหน้าอื่น']);
  });

  it('แสดงแถบสรุปพร้อมปุ่มของหน้าเมื่อมีรายการที่เลือกอยู่', () => {
    render(
      <DataTable
        mode="server"
        selectable
        itemLabel="ใบงาน"
        selectedIds={['t-1', 't-2']}
        onSelectionChange={vi.fn()}
        selectionActions={<button type="button">มอบหมาย</button>}
      >
        <thead><tr><th>เรื่อง</th></tr></thead>
        <tbody><tr data-row-id="t-1"><td>ใบที่ 1</td></tr></tbody>
      </DataTable>,
    );

    expect(screen.getByRole('status')).toHaveTextContent('เลือก 2 ใบงาน');
    expect(screen.getByRole('button', { name: 'มอบหมาย' })).toBeVisible();
  });

  it('แถวที่ไม่มี data-row-id ได้ช่องว่างแทนช่องเลือก คอลัมน์จึงไม่เหลื่อม', () => {
    render(
      <DataTable mode="server" selectable selectedIds={[]} onSelectionChange={vi.fn()}>
        <thead><tr><th>เรื่อง</th></tr></thead>
        <tbody>
          <tr data-row-id="t-1"><td>ใบที่ 1</td></tr>
          <tr><td colSpan={1}>แถวขยาย</td></tr>
        </tbody>
      </DataTable>,
    );

    expect(screen.getAllByRole('checkbox')).toHaveLength(2);
    const expandedRow = screen.getByText('แถวขยาย').closest('tr');
    expect(expandedRow?.querySelectorAll('td')).toHaveLength(2);
  });

  it('ใส่เลขลำดับให้ทุกแถวและนับต่อจากหน้าก่อนหน้า', () => {
    render(
      <DataTable>
        <thead><tr><th>รายการ</th></tr></thead>
        <tbody>{Array.from({ length: 12 }, (_, index) => <tr key={index}><td>แถว {index + 1}</td></tr>)}</tbody>
      </DataTable>,
    );

    const numbers = () => screen.getAllByRole('cell')
      .filter((cell) => cell.getAttribute('data-label') === 'ลำดับ')
      .map((cell) => cell.textContent);

    expect(screen.getByRole('columnheader', { name: 'ลำดับ' })).toBeVisible();
    expect(numbers()).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '10']);

    fireEvent.click(screen.getByRole('button', { name: 'หน้าถัดไป' }));
    expect(numbers()).toEqual(['11', '12']);
  });

  it('mode="server" เริ่มนับจาก rowNumberStart ที่หน้าส่งมา เพราะตารางไม่รู้ว่าอยู่หน้าไหน', () => {
    render(
      <DataTable mode="server" rowNumberStart={21}>
        <thead><tr><th>รายการ</th></tr></thead>
        <tbody><tr><td>แถว A</td></tr><tr><td>แถว B</td></tr></tbody>
      </DataTable>,
    );

    expect(screen.getAllByRole('cell')
      .filter((cell) => cell.getAttribute('data-label') === 'ลำดับ')
      .map((cell) => cell.textContent)).toEqual(['21', '22']);
  });

  it('แถวขยายที่เป็น colSpan เดียวกินคอลัมน์ลำดับเพิ่ม แทนการรับเลขของตัวเอง', () => {
    render(
      <DataTable pagination={false} toolbar={false}>
        <thead><tr><th>เรื่อง</th><th>สถานะ</th></tr></thead>
        <tbody>
          <tr><td>ใบที่ 1</td><td>ใช้งาน</td></tr>
          <tr><td colSpan={2}>รายละเอียดเพิ่มเติม</td></tr>
          <tr><td>ใบที่ 2</td><td>ใช้งาน</td></tr>
        </tbody>
      </DataTable>,
    );

    expect(screen.getAllByRole('cell')
      .filter((cell) => cell.getAttribute('data-label') === 'ลำดับ')
      .map((cell) => cell.textContent)).toEqual(['1', '2']);
    expect(screen.getByText('รายละเอียดเพิ่มเติม')).toHaveAttribute('colspan', '3');
  });

  it('keeps custom row numbers and field labels stable across child updates and column changes', () => {
    function CustomRow({ name }: { name: string }) {
      const [expanded, setExpanded] = useState(false);
      return <DataTableRow><td>{name}</td><td><button type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'ปิดรายละเอียด' : 'เปิดรายละเอียด'}</button></td></DataTableRow>;
    }
    render(<DataTable mode="server" rowNumberStart={21}>
      <thead><tr><th>รายการ</th><th>ดำเนินการ</th></tr></thead>
      <tbody><CustomRow name="Workflow A" /><CustomRow name="Workflow B" /></tbody>
    </DataTable>);
    const numbers = () => screen.getAllByRole('cell').filter((cell) => cell.getAttribute('data-label') === 'ลำดับ').map((cell) => cell.textContent);
    expect(numbers()).toEqual(['21', '22']);
    expect(screen.getByText('Workflow A').closest('td')).toHaveAttribute('data-label', 'รายการ');
    fireEvent.click(screen.getAllByRole('button', { name: 'เปิดรายละเอียด' })[0]);
    expect(numbers()).toEqual(['21', '22']);
    fireEvent.click(screen.getByRole('button', { name: /คอลัมน์/ }));
    fireEvent.click(screen.getByRole('button', { name: 'รายการ' }));
    expect(screen.getByText('Workflow A')).not.toBeVisible();
    expect(screen.getByRole('button', { name: 'ปิดรายละเอียด' }).closest('td')).toHaveAttribute('data-label', 'ดำเนินการ');
    expect(numbers()).toEqual(['21', '22']);
  });

  it('numbers grouped permission rows continuously while spanning group headings', () => {
    render(<DataTable pagination={false} toolbar={false}>
      <thead><tr><th>Permission</th><th>Role</th></tr></thead>
      <tbody>
        <Fragment><tr><td colSpan={2}>Tickets</td></tr><tr><td>ticket.view</td><td>ALLOW</td></tr></Fragment>
        <Fragment><tr><td colSpan={2}>Assets</td></tr><tr><td>asset.view</td><td>ALLOW</td></tr></Fragment>
      </tbody>
    </DataTable>);
    expect(screen.getByText('Tickets')).toHaveAttribute('colspan', '3');
    expect(screen.getByText('Assets')).toHaveAttribute('colspan', '3');
    expect(screen.getAllByRole('cell').filter((cell) => cell.getAttribute('data-label') === 'ลำดับ').map((cell) => cell.textContent)).toEqual(['1', '2']);
  });

  it('exports server page ordinals matching the visible table', () => {
    const written: string[] = [];
    vi.stubGlobal('Blob', class { constructor(parts: string[]) { written.push(parts.join('')); } });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:table-export') });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    render(<DataTable mode="server" rowNumberStart={21}>
      <thead><tr><th>รายการ</th></tr></thead><tbody><tr><td>Asset A</td></tr><tr><td>Asset B</td></tr></tbody>
    </DataTable>);
    fireEvent.click(screen.getByRole('button', { name: 'ส่งออกหน้านี้' }));
    expect(written[0]).toContain('"21","Asset A"');
    expect(written[0]).toContain('"22","Asset B"');
  });

  it('ปิดคอลัมน์ลำดับได้สำหรับตารางที่แถวไม่ใช่ "รายการที่ N"', () => {
    render(
      <DataTable rowNumber={false}>
        <thead><tr><th>สิทธิ์</th></tr></thead>
        <tbody><tr><td>ticket.view</td></tr></tbody>
      </DataTable>,
    );

    expect(screen.queryByRole('columnheader', { name: 'ลำดับ' })).not.toBeInTheDocument();
    expect(dataCellTexts()).toEqual(['ticket.view']);
  });

  it('ไม่มีช่องเลือกเลยเมื่อไม่ได้เปิด selectable', () => {
    render(
      <DataTable mode="server">
        <thead><tr><th>เรื่อง</th></tr></thead>
        <tbody><tr data-row-id="t-1"><td>ใบที่ 1</td></tr></tbody>
      </DataTable>,
    );
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
