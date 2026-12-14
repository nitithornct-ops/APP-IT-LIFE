import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PdfTextEditor } from './PdfTextEditor';

afterEach(cleanup);

describe('PDF block editing', () => {
  it('preserves an authored block and its data binding when converting text to a list', () => {
    const apply = vi.fn();
    render(<PdfTextEditor fieldNames={['requester_name']} onClose={vi.fn()} request={{
      schema: { name: 'requester_caption', type: 'text', position: { x: 24, y: 80 }, width: 120, height: 18, readOnly: false, dataKey: 'requester_name', fontSize: 16, fontName: 'Sarabun' },
      value: 'ผู้แจ้ง', canExpand: true, apply, cancel: vi.fn(),
    }} />);
    fireEvent.change(screen.getByLabelText('ชนิดข้อความ PDF'), { target: { value: 'bullet' } });
    fireEvent.click(screen.getByRole('button', { name: 'นำข้อความไปใช้' }));
    const changes = Object.fromEntries(apply.mock.calls[0][0].map((change: { key: string; value: unknown }) => [change.key, change.value]));
    expect(changes).toMatchObject({ type: 'list', name: 'requester_caption', position: { x: 24, y: 80 }, width: 120, height: 18, readOnly: false, dataKey: 'requester_name', listStyle: 'bullet', content: '["ผู้แจ้ง"]' });
  });
});
