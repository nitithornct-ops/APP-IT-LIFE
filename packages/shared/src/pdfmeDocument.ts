/** Keep source data literal when placed inside an authored, formatted caption. */
export function escapePdfmeInlineText(value: string): string {
  return value.replace(/([\\`*~[\]()])/g, '\\$1');
}

/** Common data binding used by both document preview and the API PDF renderer. */
export function pdfmeDocumentInputs(
  template: { schemas: Array<Array<{ name: string; type: string; readOnly?: boolean; content?: string; dataKey?: string; textFormat?: string }>> },
  values: Record<string, unknown>,
  strict = false,
): Record<string, string> {
  const stringify = (value: unknown): string => value == null ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);
  return Object.fromEntries(template.schemas.flat().filter((field) => !field.readOnly).map((field) => {
    const key = field.dataKey ?? field.name;
    // Older designers saved uploaded artwork as editable image fields without a data key.
    // Bound placeholders, especially signatures, must never inherit sample artwork.
    const artwork = field.type === 'image' && !field.dataKey && key !== 'org_logo'
      && !/(^|_)signature(_|$)/i.test(key) && field.content;
    const input = Object.hasOwn(values, key) ? values[key] : undefined;
    let value = input ?? (strict ? (artwork || '') : field.content) ?? '';
    if (field.type === 'checkbox') return [field.name, value === true || value === 'true' ? 'true' : 'false'];
    if (field.type === 'table' && Array.isArray(value)) value = JSON.stringify(value.map((row) => Array.isArray(row) ? row.map(stringify) : []));
    const format = (text: string) => field.textFormat === 'inline-markdown' ? escapePdfmeInlineText(text) : text;
    if (field.type === 'list') {
      let items: unknown[] = Array.isArray(value) ? value : value ? String(value).split(/\r?\n/) : [];
      if (typeof value === 'string') { try { const parsed: unknown = JSON.parse(value); if (Array.isArray(parsed)) items = parsed; } catch { /* Plain source data may be newline-delimited. */ } }
      return [field.name, JSON.stringify(items.map((item) => Object.hasOwn(values, field.dataKey ?? field.name) ? format(stringify(item)) : stringify(item)))];
    }
    let rendered = typeof value === 'boolean' ? (value ? 'ใช่' : 'ไม่ใช่') : stringify(value);
    if (field.type === 'text') {
      if (Object.hasOwn(values, field.dataKey ?? field.name)) rendered = format(rendered);
      else rendered = rendered.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (token, key: string) => Object.hasOwn(values, key) ? format(stringify(values[key])) : token);
    }
    if (['image', 'signature'].includes(field.type) && rendered && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(rendered)) throw new Error(`รูปภาพช่อง ${field.name} ต้องเป็น PNG/JPEG ที่ฝังในเอกสาร`);
    return [field.name, rendered];
  }));
}

/** Resolve captions such as "ผู้แจ้ง: {{requester_name}}" without changing the saved master. */
export function bindPdfmeCaptions<T extends { schemas: Array<Array<{ type: string; content?: string; head?: unknown; textFormat?: string }>> }>(template: T, values: Record<string, unknown>, strict = false): T {
  const replace = (text: string, formatted = false) => text.replace(/{{\s*([a-zA-Z0-9_]+)\s*}}/g, (token, key: string) => Object.hasOwn(values, key) ? (formatted ? escapePdfmeInlineText(String(values[key] ?? '')) : String(values[key] ?? '')) : strict ? '' : token);
  return { ...template, schemas: template.schemas.map((page) => page.map((field) => {
    if (['text', 'qrcode'].includes(field.type) && typeof field.content === 'string') return { ...field, content: replace(field.content, field.textFormat === 'inline-markdown') };
    if (field.type === 'list' && field.content) return { ...field, content: JSON.stringify((JSON.parse(field.content) as string[]).map((item) => replace(item, field.textFormat === 'inline-markdown'))) };
    if (field.type === 'table') {
      let content = field.content;
      if (content) {
        try { content = JSON.stringify((JSON.parse(content) as string[][]).map((row) => row.map((cell) => replace(cell)))); } catch { /* Validation reports malformed table data. */ }
      }
      return { ...field, content, head: Array.isArray(field.head) ? field.head.map((item) => replace(String(item))) : field.head };
    }
    return field;
  })) };
}
