import { useState } from 'react';
import type { FormFieldDefinition } from '../../types/forms';
import { DataTable } from '../../components/table/DataTable';
import { Button } from '../../components/ui/Button';
import { preparePdfmeImage } from './pdfmePlugins';

export function PdfDataField({ field, value, onChange, readOnly }: { field: FormFieldDefinition; value: unknown; onChange: (value: unknown) => void; readOnly: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (field.type === 'image') return <div className="mt-2 space-y-2">
    {typeof value === 'string' && /^data:image\/(png|jpeg);base64,/.test(value) && <img src={value} alt={field.label} className="max-h-36 max-w-full object-contain" />}
    {!readOnly && <input type="file" accept="image/png,image/jpeg" aria-label={field.label} disabled={busy} onChange={async (event) => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file) return;
      setBusy(true); setError('');
      try { onChange(await preparePdfmeImage(file)); } catch (cause) { setError(cause instanceof Error ? cause.message : 'อ่านรูปไม่สำเร็จ'); } finally { setBusy(false); }
    }} />}
    {!readOnly && value != null && value !== '' && <Button size="sm" variant="ghost" onClick={() => onChange('')}>นำรูปออก</Button>}
    {busy && <p role="status" className="text-xs">กำลังเตรียมรูปภาพ…</p>}{error && <p role="alert" className="text-xs text-rose-600">{error}</p>}
  </div>;
  const head = field.options?.length ? field.options : ['รายการ', 'จำนวน', 'หมายเหตุ'];
  const rows = Array.isArray(value) ? value.filter(Array.isArray).map((row) => head.map((_, index) => String(row[index] ?? ''))) : [];
  return <div className="mt-2 space-y-2">
    <div className="max-w-full overflow-x-auto"><DataTable fitColumns={false} toolbar={false} pagination={false} showAllColumnsButton={false} cardOnMobile={false} className="w-full text-sm"><thead><tr>{head.map((name, index) => <th key={index} className="border p-2">{name}</th>)}{!readOnly && <th className="border p-2">แถว</th>}</tr></thead><tbody>
      {rows.map((row, index) => <tr key={index}>{row.map((cell, column) => <td key={column} className="border p-1"><input disabled={readOnly} value={cell} aria-label={`${field.label} แถว ${index + 1} ${head[column]}`} className="min-h-10 w-full min-w-24 rounded border px-2 text-ink" onChange={(event) => onChange(rows.map((item, rowIndex) => rowIndex === index ? item.map((text, colIndex) => colIndex === column ? event.target.value : text) : item))} /></td>)}{!readOnly && <td className="border p-1"><Button size="sm" variant="ghost" onClick={() => onChange(rows.filter((_, rowIndex) => rowIndex !== index))} aria-label={`นำแถว ${index + 1} ออก`}>นำออก</Button></td>}</tr>)}
    </tbody></DataTable></div>
    {!readOnly && <Button size="sm" variant="outline" disabled={rows.length >= 1000} onClick={() => onChange([...rows, head.map(() => '')])}>เพิ่มแถว</Button>}
  </div>;
}
