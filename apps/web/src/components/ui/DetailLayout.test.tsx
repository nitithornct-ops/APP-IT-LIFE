import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, expect, it } from 'vitest';
import { DetailLayout } from './DetailLayout';

afterEach(cleanup);
function Draft() {
  const [note, setNote] = useState('');
  return <label>บันทึกที่ยังไม่ส่ง<input value={note} onChange={(event) => setNote(event.target.value)} /></label>;
}
it('preserves form state when the main and sidebar order changes', () => {
  const layout = (first: boolean) => <DetailLayout asideFirstOnMobile={first} aside={<Draft />}><p>รายละเอียด</p></DetailLayout>;
  const { rerender } = render(layout(true));
  fireEvent.change(screen.getByLabelText('บันทึกที่ยังไม่ส่ง'), { target: { value: 'ข้อความก่อนเปลี่ยนสถานะ' } });
  rerender(layout(false));
  expect(screen.getByLabelText('บันทึกที่ยังไม่ส่ง')).toHaveValue('ข้อความก่อนเปลี่ยนสถานะ');
  rerender(layout(true));
  expect(screen.getByLabelText('บันทึกที่ยังไม่ส่ง')).toHaveValue('ข้อความก่อนเปลี่ยนสถานะ');
});
