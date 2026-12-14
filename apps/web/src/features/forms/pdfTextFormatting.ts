import { escapePdfmeInlineText } from '@itlife/shared';

export const pdfFontVariants = { bold: 'SarabunBold', italic: 'SarabunItalic', boldItalic: 'SarabunBoldItalic' };
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const blockTags = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI']);

/** Only emit our supported inline tags; authored text never becomes executable HTML. */
export function pdfInlineToHtml(text: string, formatted = true): string {
  if (!formatted) return escapeHtml(text).replace(/\n/g, '<br>');
  const stack: Array<{ marker: string; html: string }> = [{ marker: '', html: '' }];
  const append = (html: string) => { stack[stack.length - 1].html += html; };
  const close = () => {
    const frame = stack.pop()!;
    const tag = frame.marker === '**' ? 'strong' : frame.marker === '*' ? 'em' : 's';
    append(`<${tag}>${frame.html}</${tag}>`);
  };
  for (let index = 0; index < text.length;) {
    if (text[index] === '\\' && index + 1 < text.length) {
      append(escapeHtml(text[index + 1])); index += 2; continue;
    }
    if (text[index] === '`') {
      const end = text.indexOf('`', index + 1);
      if (end > index + 1) { append(`<code>${escapeHtml(text.slice(index + 1, end))}</code>`); index = end + 1; continue; }
    }
    if (text.startsWith('~~', index)) {
      if (stack[stack.length - 1].marker === '~~') close();
      else stack.push({ marker: '~~', html: '' });
      index += 2; continue;
    }
    if (text[index] === '*') {
      const run = text.slice(index).match(/^\*+/)![0].length;
      let remaining = run;
      if (index > 0) {
        while (remaining && stack.length > 1) {
          const top = stack[stack.length - 1];
          if (!/^\*+$/.test(top.marker) || top.marker.length > remaining || (remaining === 2 && top.marker === '*')) break;
          remaining -= top.marker.length; close();
        }
      }
      while (remaining > 0) {
        const marker = remaining >= 2 ? '**' : '*';
        stack.push({ marker, html: '' }); remaining -= marker.length;
      }
      index += run; continue;
    }
    append(text[index] === '\n' ? '<br>' : escapeHtml(text[index])); index += 1;
  }
  while (stack.length > 1) { const frame = stack.pop()!; append(escapeHtml(frame.marker) + frame.html); }
  return stack[0].html;
}

/** Convert the limited rich editor to the same inline format used by the PDF renderer. */
export function pdfHtmlToInline(node: Node): string {
  type Style = { bold?: boolean; italic?: boolean; strike?: boolean; code?: boolean };
  const runs: Array<Style & { text: string }> = [];
  const append = (text: string, style: Style = {}) => {
    if (!text) return;
    const last = runs.at(-1);
    if (last && Boolean(last.bold) === Boolean(style.bold) && Boolean(last.italic) === Boolean(style.italic) && Boolean(last.strike) === Boolean(style.strike) && Boolean(last.code) === Boolean(style.code)) last.text += text;
    else runs.push({ ...style, text });
  };
  const lineBreak = () => { if (runs.length && !runs.at(-1)!.text.endsWith('\n')) append('\n'); };
  const visit = (current: Node, inherited: Style = {}) => {
    if (current.nodeType === Node.TEXT_NODE) { append(current.textContent ?? '', inherited); return; }
    if (!(current instanceof Element)) { Array.from(current.childNodes).forEach((child) => visit(child, inherited)); return; }
    if (['SCRIPT', 'STYLE', 'IMG', 'UL', 'OL'].includes(current.tagName)) return;
    if (current.tagName === 'BR') { append('\n'); return; }
    const isBlock = blockTags.has(current.tagName);
    if (isBlock) lineBreak();
    const css = (current as HTMLElement).style;
    const style: Style = {
      bold: css.fontWeight ? /bold/i.test(css.fontWeight) || Number(css.fontWeight) >= 600 : inherited.bold || ['B', 'STRONG'].includes(current.tagName),
      italic: css.fontStyle ? css.fontStyle === 'italic' : inherited.italic || ['I', 'EM'].includes(current.tagName),
      strike: inherited.strike || ['S', 'STRIKE', 'DEL'].includes(current.tagName),
      code: inherited.code || current.tagName === 'CODE',
    };
    Array.from(current.childNodes).forEach((child) => visit(child, style));
    if (isBlock) { if (!current.childNodes.length) append('\n'); else lineBreak(); }
  };
  visit(node);
  // Flat styled runs avoid ambiguous nested delimiters in the PDF inline parser.
  return runs.map((run) => {
    if (run.code) return '`' + run.text.replace(/`/g, '') + '`';
    let text = run.text.split(/({{\s*[a-zA-Z0-9_]+\s*}})/g).map((part) => /^{{.*}}$/.test(part) ? part : escapePdfmeInlineText(part)).join('');
    const marker = run.bold && run.italic ? '***' : run.bold ? '**' : run.italic ? '*' : '';
    if (marker && text.trim()) text = marker + text + marker;
    if (run.strike && text.trim()) text = `~~${text}~~`;
    return text;
  }).join('');
}

export function pdfEditorText(element: HTMLElement): string {
  return pdfHtmlToInline(element).replace(/\n$/, '');
}

export function pdfListItems(element: HTMLElement): string[] {
  if (!element.querySelector('ul, ol')) return pdfEditorText(element).split('\n');
  const items: string[] = [];
  const visit = (parent: Element, level: number, insideList: boolean) => {
    let buffer = '';
    const flush = () => {
      if (buffer.trim()) items.push(...buffer.trimEnd().split('\n').map((line) => '\t'.repeat(level) + line));
      buffer = '';
    };
    for (const item of Array.from(parent.childNodes)) {
      if (item instanceof Element && item.tagName === 'LI') {
        flush();
        items.push('\t'.repeat(level) + pdfHtmlToInline(item).trimEnd());
        for (const nested of Array.from(item.querySelectorAll('ul, ol')).filter((list) => list.parentElement?.closest('ul, ol') === parent)) visit(nested, level + 1, true);
      } else if (item instanceof Element && ['UL', 'OL'].includes(item.tagName)) {
        // Chromium's native indent can put a nested list beside an LI.
        flush(); visit(item, insideList ? level + 1 : level, true);
      } else if (item instanceof Element && item.querySelector('ul, ol')) {
        flush(); visit(item, level, insideList);
      } else buffer += pdfHtmlToInline(item);
    }
    flush();
  };
  visit(element, 0, false);
  return items;
}

export function pdfListToHtml(items: string[], style: 'bullet' | 'ordered', formatted = true): string {
  const tag = style === 'ordered' ? 'ol' : 'ul';
  if (!items.length) items = [''];
  // The list engine encodes each nesting level as a leading tab.
  let html = `<${tag}>`;
  let level = 0;
  items.forEach((item, index) => {
    const nextLevel = Math.min(item.match(/^\t*/)?.[0].length ?? 0, level + (index ? 1 : 0));
    if (nextLevel > level) html += `<${tag}>`;
    else if (nextLevel < level) html += `</li></${tag}>`.repeat(level - nextLevel) + '</li>';
    else if (index) html += '</li>';
    html += `<li>${pdfInlineToHtml(item.trimStart(), formatted)}`;
    level = nextLevel;
  });
  return html + '</li>' + `</${tag}></li>`.repeat(level) + `</${tag}>`;
}
