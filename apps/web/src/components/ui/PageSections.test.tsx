import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PageSections } from './PageSections';

afterEach(cleanup);

describe('page sections', () => {
  it('keeps a draft while switching sections with the keyboard', () => {
    render(<PageSections label="หมวดทดสอบ" sections={[
      { id: 'details', label: 'ข้อมูล', content: <label>ชื่อรายการ<input defaultValue="" /></label> },
      { id: 'history', label: 'ประวัติ', content: <p>ประวัติรายการ</p> },
    ]} />);
    const field = screen.getByRole('textbox', { name: 'ชื่อรายการ' });
    fireEvent.change(field, { target: { value: 'ยังไม่บันทึก' } });
    const first = screen.getByRole('tab', { name: 'ข้อมูล' });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'ประวัติ' })).toHaveFocus();
    expect(screen.getByRole('tabpanel', { name: 'ประวัติ' })).toBeVisible();
    fireEvent.keyDown(screen.getByRole('tab', { name: 'ประวัติ' }), { key: 'Home' });
    expect(screen.getByRole('textbox', { name: 'ชื่อรายการ' })).toHaveValue('ยังไม่บันทึก');
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1);
  });

  it('omits restricted sections and falls back when the selected section disappears', () => {
    const { rerender } = render(<PageSections label="หมวดทดสอบ" defaultSection="manage" sections={[
      { id: 'details', label: 'ข้อมูล', content: 'ข้อมูลรายการ' },
      { id: 'manage', label: 'จัดการ', content: 'จัดการรายการ' },
    ]} />);
    expect(screen.getByRole('tabpanel', { name: 'จัดการ' })).toBeVisible();
    rerender(<PageSections label="หมวดทดสอบ" sections={[
      { id: 'details', label: 'ข้อมูล', content: 'ข้อมูลรายการ' },
      { id: 'manage', label: 'จัดการ', content: 'จัดการรายการ', hidden: true },
    ]} />);
    expect(screen.queryByRole('tab', { name: 'จัดการ' })).not.toBeInTheDocument();
    expect(screen.getByRole('tabpanel', { name: 'ข้อมูล' })).toBeVisible();
  });
});
