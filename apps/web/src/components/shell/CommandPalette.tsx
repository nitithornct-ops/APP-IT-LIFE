import { useQuery } from '@tanstack/react-query';
import { Loader2, Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDebouncedValue } from '../../hooks/useDebouncedValue';
import { useNavItems } from '../../hooks/useNavItems';
import type { NavItem } from '../../config/navigation';
import { apiFetch } from '../../services/apiClient';
import { cn } from '../../utils/cn';

/** ค้นหาด่วน (Ctrl+K / Cmd+K) — สืบทอดแนวคิดจาก .cmdk-overlay ของระบบเดิม */

interface SearchResultItem {
  id: string;
  title: string;
  subtitle: string;
  path: string;
}

interface SearchResultGroup {
  module: string;
  label: string;
  items: SearchResultItem[];
}

interface CmdbSearchResult {
  items: Array<{
    id: string;
    ci_code: string;
    name: string;
    ci_type: string;
    environment: string;
    status: string;
  }>;
}

/** หนึ่งบรรทัดที่กดได้ ไม่ว่าจะมาจากเมนูหรือจากข้อมูลจริง — ปุ่มลูกศรเลื่อนข้ามกลุ่มได้เป็นเส้นเดียว */
interface PaletteRow {
  key: string;
  label: string;
  hint?: string;
  path: string;
  icon?: NavItem['icon'];
}

/** ต้องตรงกับ searchQuerySchema ฝั่ง api — ต่ำกว่านี้ยิงไปก็ถูกปฏิเสธกลับมาเปล่า ๆ */
const MIN_QUERY_LENGTH = 2;

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const resultsRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const groups = useNavItems();
  const canSearchCmdb = groups.some((group) => group.items.some((item) => item.path === '/cmdb'));

  const trimmed = query.trim();
  // หน่วงก่อนยิง เพราะทุกตัวอักษรที่พิมพ์คือการค้นข้ามหลายตารางพร้อมกัน
  const debouncedQuery = useDebouncedValue(trimmed, 250);
  const canSearchRecords = debouncedQuery.length >= MIN_QUERY_LENGTH;

  const recordsQuery = useQuery({
    queryKey: ['global-search', debouncedQuery],
    queryFn: () => apiFetch<{ groups: SearchResultGroup[] }>(`/api/v1/search?q=${encodeURIComponent(debouncedQuery)}`),
    enabled: open && canSearchRecords,
    staleTime: 30_000,
  });

  // ใช้ list endpoint เดิมของ CMDB เพื่อเติมผล CI โดยไม่ขยาย API contract และยิงเฉพาะผู้ใช้ที่เห็นเมนู CMDB
  const cmdbQuery = useQuery({
    queryKey: ['global-search', 'cmdb', debouncedQuery],
    queryFn: () => apiFetch<CmdbSearchResult>(`/api/v1/cmdb/items?page=1&pageSize=5&search=${encodeURIComponent(debouncedQuery)}`),
    enabled: open && canSearchRecords && canSearchCmdb,
    staleTime: 30_000,
  });

  const menuSections = useMemo(() => {
    const needle = trimmed.toLowerCase();
    return groups.map((group) => ({
      label: group.title,
      rows: group.items
        .filter((item) => !needle || item.label.toLowerCase().includes(needle))
        .map((item) => ({ key: `menu:${item.path}`, label: item.label, path: item.path, icon: item.icon })),
    })).filter((section) => section.rows.length > 0);
  }, [groups, trimmed]);


  // เมนูมาก่อนเสมอ เพราะตอบสนองทันทีจากข้อมูลในเครื่อง ส่วนผลจากฐานข้อมูลมาทีหลัง
  // ถ้าสลับกัน รายการที่ผู้ใช้เล็งไว้จะขยับหนีตอนผลค้นหามาถึง แล้วกด Enter โดนผิดอัน
  const sections = useMemo(() => {
    const list: { label: string; rows: PaletteRow[] }[] = [...menuSections];
    for (const group of recordsQuery.data?.groups ?? []) {
      list.push({
        label: group.label,
        rows: group.items.map((item) => ({
          key: `${group.module}:${item.id}`,
          label: item.title,
          hint: item.subtitle,
          path: item.path,
        })),
      });
    }
    const configurationItems = cmdbQuery.data?.items ?? [];
    if (configurationItems.length > 0) {
      list.push({
        label: 'Configuration Item (CI)',
        rows: configurationItems.map((item) => ({
          key: `ci:${item.id}`,
          label: `${item.ci_code} · ${item.name}`,
          hint: [item.ci_type, item.environment, item.status].filter(Boolean).join(' · '),
          path: `/cmdb/${item.id}`,
        })),
      });
    }
    return list;
  }, [cmdbQuery.data, menuSections, recordsQuery.data]);

  const rows = useMemo(() => sections.flatMap((section) => section.rows), [sections]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setQuery('');
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    const handleDialogKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
      }
      if (event.key !== 'Tab') return;
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>('input, button');
      const first = controls?.[0];
      const last = controls?.[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener('keydown', handleDialogKey);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', handleDialogKey);
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus();
    };
  }, [open, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    resultsRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, rows]);

  function goTo(row: PaletteRow | undefined) {
    if (!row) return;
    navigate(row.path);
    onClose();
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, Math.min(index + 1, rows.length - 1)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      goTo(rows[activeIndex]);
    }
  }

  if (!open) return null;

  let rowOffset = 0;

  return (
    <div
      className="fixed inset-0 z-modal-backdrop flex items-start justify-center bg-slate-900/45 px-3 pt-[6dvh] backdrop-blur-sm sm:pt-[12vh]"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="ค้นหาด่วน"
        onClick={(e) => e.stopPropagation()}
        className="relative z-modal w-full max-w-xl overflow-hidden rounded-modal border border-hairline bg-surface shadow-elevated dark:border-hairline dark:bg-surface"
      >
        <div className="flex items-center gap-3 border-b border-hairline-row px-4 py-3 dark:border-hairline">
          <Search className="h-5 w-5 text-primary-600" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="ค้นหาเมนู เลขที่ใบงาน รหัสทรัพย์สิน..."
            aria-label="คำค้นหา"
            aria-describedby="command-palette-help"
            className="min-h-[44px] min-w-0 flex-1 border-none bg-transparent text-base text-ink outline-none placeholder:text-ink-secondary dark:text-ink sm:text-sm"
          />
          {(recordsQuery.isFetching || cmdbQuery.isFetching) && <Loader2 className="h-4 w-4 animate-spin text-ink-muted" aria-hidden="true" />}
          <button type="button" onClick={onClose} aria-label="ปิดการค้นหา" className="flex h-11 min-h-[44px] w-11 min-w-[44px] shrink-0 items-center justify-center rounded-xl text-ink-secondary hover:bg-surface-header focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:text-ink-muted dark:hover:bg-slate-700"><X className="h-5 w-5" aria-hidden="true" /></button>
        </div>

        <div ref={resultsRef} className="max-h-[58dvh] overflow-y-auto p-2">
          {(recordsQuery.isError || cmdbQuery.isError) && <p role="status" className="px-3 py-2 text-sm text-red-700 dark:text-red-300">ค้นหาข้อมูลไม่สำเร็จ ลองพิมพ์คำค้นใหม่ หรือเลือกเมนูด้านล่าง</p>}
          {rows.length === 0 && !recordsQuery.isFetching && !cmdbQuery.isFetching && (
            <p className="px-4 py-8 text-center text-sm text-ink-muted">
              {trimmed.length > 0 && trimmed.length < MIN_QUERY_LENGTH
                ? `พิมพ์อย่างน้อย ${MIN_QUERY_LENGTH} ตัวอักษรเพื่อค้นหาข้อมูล`
                : 'ไม่พบสิ่งที่ตรงกับคำค้นหา'}
            </p>
          )}

          {menuSections.length > 0 && (
            <p className="px-3 pb-1 pt-0.5 text-xs font-semibold text-ink-secondary dark:text-ink-muted">เมนู</p>
          )}

          {sections.map((section) => {
            const offset = rowOffset;
            rowOffset += section.rows.length;
            return (
              <div key={section.label} className="mb-1.5">
                <p className="flex items-center gap-2 px-3 py-1 text-xs font-semibold leading-5 text-primary-700 dark:text-primary-300"><span className="h-1.5 w-1.5 rounded-full bg-primary-500" aria-hidden="true" />{section.label}</p>
                {section.rows.map((row, index) => {
                  const position = offset + index;
                  return (
                    <button
                      key={row.key}
                      type="button"
                      data-active={position === activeIndex}
                      onClick={() => goTo(row)}
                      onMouseEnter={() => setActiveIndex(position)}
                      className={cn(
                        'flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm leading-6 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500',
                        position === activeIndex ? 'bg-primary-50 text-primary-800 dark:bg-surface dark:text-white' : 'text-ink dark:text-ink',
                      )}
                    >
                      {row.icon && <row.icon className="h-[18px] w-[18px] shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{row.label}</span>
                        {row.hint && <span className="block truncate text-xs text-ink-secondary dark:text-ink-muted">{row.hint}</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        <div id="command-palette-help" className="flex flex-wrap gap-x-4 gap-y-2 border-t border-hairline-row px-4 py-3 text-xs text-ink-secondary dark:border-hairline dark:text-ink-muted">
          <span>
            <kbd className="rounded border border-hairline-control px-1.5 py-0.5 dark:border-hairline-control">↑↓</kbd> เลือก
          </span>
          <span>
            <kbd className="rounded border border-hairline-control px-1.5 py-0.5 dark:border-hairline-control">Enter</kbd> ไป
          </span>
          <span>
            <kbd className="rounded border border-hairline-control px-1.5 py-0.5 dark:border-hairline-control">Esc</kbd> ปิด
          </span>
        </div>
      </div>
    </div>
  );
}
