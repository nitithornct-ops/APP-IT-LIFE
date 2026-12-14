import { useMemo, useRef } from 'react';
import { type FormFieldDefinition } from '../../types/forms';
import { isFormFieldVisible } from './formFields';
import { PdfDataField } from './PdfDataField';

const fieldClass = 'mt-1 min-h-10 w-full rounded-lg border border-hairline-control bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary-500 dark:border-hairline-control dark:bg-surface-page dark:text-white';

export function StructuredFieldPanel({ schema, values, onChange, readOnly = false }: { schema: FormFieldDefinition[]; values: Record<string, unknown>; onChange: (values: Record<string, unknown>) => void; readOnly?: boolean }) {
  const visibleFields = useMemo(() => schema.filter((field) => isFormFieldVisible(field, values)), [schema, values]);
  const currentValues = useRef(values);
  currentValues.current = values;
  if (!schema.length) return null;
  const setValue = (key: string, value: unknown) => onChange({ ...currentValues.current, [key]: value });
  return <section className="rounded-xl border border-primary-200 bg-primary-50/60 p-4 dark:border-primary-900 dark:bg-primary-950/20" data-testid="structured-field-panel">
    <div><h3 className="font-bold text-ink dark:text-white">ข้อมูลแบบ Structured</h3><p className="text-xs text-ink-secondary">ฟิลด์ที่เป็น Required และเงื่อนไขจะแสดงตาม Schema ของ Template</p></div>
    <div className="mt-4 grid gap-4 md:grid-cols-2">{visibleFields.map((field) => ['table', 'image'].includes(field.type) ? <div key={field.key} className="md:col-span-2 text-sm font-semibold"><p>{field.label}{field.required ? ' *' : ''}</p><PdfDataField field={field} value={values[field.key]} onChange={(value) => setValue(field.key, value)} readOnly={readOnly} /></div> : <label key={field.key} className={`text-sm font-semibold ${field.type === 'textarea' ? 'md:col-span-2' : ''}`}>
      <span>{field.label}{field.required && <span className="ml-1 text-red-600">*</span>}</span>
      {field.helpText && <span className="mt-1 block text-xs font-normal text-ink-secondary">{field.helpText}</span>}
      {field.type === 'textarea' && <textarea disabled={readOnly} rows={3} value={String(values[field.key] ?? '')} onChange={(event) => setValue(field.key, event.target.value)} className={fieldClass} />}
      {field.type === 'select' && <select disabled={readOnly} value={String(values[field.key] ?? '')} onChange={(event) => setValue(field.key, event.target.value)} className={fieldClass}><option value="">— เลือก —</option>{(field.options ?? []).map((option) => <option key={option} value={option}>{option}</option>)}</select>}
      {field.type === 'checkbox' && <span className="mt-2 flex items-center gap-2"><input type="checkbox" disabled={readOnly} checked={values[field.key] === true} onChange={(event) => setValue(field.key, event.target.checked)} /><span className="text-sm font-normal">ยืนยันรายการนี้</span></span>}
      {(field.type === 'text' || field.type === 'number' || field.type === 'date' || field.type === 'acknowledgement' || field.type === 'signature') && <input type={field.type === 'number' ? 'number' : field.type === 'date' ? 'date' : 'text'} disabled={readOnly} value={String(values[field.key] ?? '')} onChange={(event) => setValue(field.key, event.target.value)} className={fieldClass} />}
    </label>)}</div>
  </section>;
}
