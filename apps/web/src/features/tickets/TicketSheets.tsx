import { Eye } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormPageSettings } from '../../types/forms';
import { effectiveMarginMm, pageGeometry, paginateElement } from './formPagination';

function measureBlockHeight(element: HTMLElement): number {
  const style = window.getComputedStyle(element);
  return element.getBoundingClientRect().height
    + (Number.parseFloat(style.marginTop) || 0)
    + (Number.parseFloat(style.marginBottom) || 0);
}

export function TicketSheets({ html: interactiveFormHtml, settings }: { html: string; settings?: FormPageSettings }) {
  const [pages, setPages] = useState<string[]>([]);
  const measureRef = useRef<HTMLDivElement>(null);
  const geometry = useMemo(() => {
    return pageGeometry(settings?.size ?? 'A4', settings?.orientation ?? 'portrait', effectiveMarginMm(settings?.marginMm));
  }, [settings]);

  /**
   * จัดหน้าจากความสูงจริงของเนื้อหา โดยวัดในกล่องที่ซ่อนไว้นอกจอแต่ยังถูก layout จริง
   * (visibility:hidden ไม่ใช่ display:none ซึ่งจะทำให้ทุกความสูงเป็น 0)
   *
   * ไม่รอรูปหรือฟอนต์ก่อนจัดหน้ารอบแรก เพราะจะทำให้หน้าจอว่างค้างเมื่อรูปโหลดช้าหรือโหลดไม่ขึ้น
   * แต่จัดใหม่อีกครั้งเมื่อรูปหรือฟอนต์พร้อม ผลลัพธ์จึงถูกต้องโดยไม่ต้องแลกกับการรอ
   */
  useEffect(() => {
    if (!interactiveFormHtml) {
      setPages([]);
      return;
    }
    let cancelled = false;

    const measure = () => {
      const host = measureRef.current;
      if (cancelled || !host) return;
      host.innerHTML = interactiveFormHtml;
      const result = paginateElement(host, {
        pageHeightPx: geometry.contentHeightPx - 24,
        measureHeight: measureBlockHeight,
      });
      // ล้างทันทีหลังวัดเสร็จ ไม่ทิ้งสำเนาของเอกสารทั้งใบไว้ใน DOM ให้กินหน่วยความจำและ
      // ให้เครื่องมือค้นหา element เจอปุ่มกับช่องกรอกซ้ำสองชุด
      host.innerHTML = '';
      if (!cancelled) setPages(result.pages);
    };

    measure();

    /**
     * รูปที่ยังโหลดไม่เสร็จมีความสูง 0 ตอนวัด การจัดหน้ารอบแรกจึงอาจคลาดเคลื่อน
     * โหลดรูปไว้ล่วงหน้าแล้ววัดซ้ำอีกรอบเดียวเมื่อครบ — ไม่ใช่ผูก event กับรูปในหน้า
     * ซึ่งจะวัดใหม่ทุกครั้งที่ re-render จนวนไปมา
     */
    const sources = [...new Set(
      Array.from(new DOMParser().parseFromString(interactiveFormHtml, 'text/html').images)
        .map((image) => image.getAttribute('src') ?? '')
        .filter(Boolean),
    )];
    if (sources.length > 0) {
      void Promise.all(sources.map((source) => new Promise<void>((resolve) => {
        const image = new Image();
        image.onload = () => resolve();
        image.onerror = () => resolve();
        image.src = source;
      }))).then(measure);
    }
    const fonts = document.fonts;
    if (fonts) void fonts.ready.then(measure).catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [geometry.contentHeightPx, interactiveFormHtml]);
  const sheetStyle = {
    '--form-page-width': `${geometry.widthPx}px`,
    '--form-page-height': `${geometry.heightPx}px`,
    '--form-page-margin': `${geometry.marginPx}px`,
  } as React.CSSProperties;

  return <>
    <div
      ref={measureRef}
      aria-hidden="true"
      data-print-hide
      className="form-document"
      style={{ position: 'fixed', left: '-10000px', top: 0, width: `${geometry.contentWidthPx}px`, minHeight: 0, padding: 0, visibility: 'hidden' }}
    />

    {pages.map((pageHtml, index) => <article
      key={index}
      data-testid="ticket-form-sheet"
      aria-label={`หน้า ${index + 1} จาก ${pages.length}`}
      className="ticket-print-page form-document form-page-sheet bg-white text-slate-900 shadow-sm"
      style={sheetStyle}
    >
      <div dangerouslySetInnerHTML={{ __html: pageHtml }} />
      <p className="mt-2 text-right text-[9pt] text-ink-muted" aria-label={`เลขหน้า ${index + 1}`}>{index + 1}</p>
    </article>)}
    {pages.length > 0 && <p data-print-hide className="ticket-form-actions text-xs text-ink-secondary">
      <Eye className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
      แบ่งเป็น {pages.length} หน้า ขนาด {settings?.size ?? 'A4'} — สิ่งที่เห็นตรงกับที่จะพิมพ์ออกมา
    </p>}
  </>;
}
