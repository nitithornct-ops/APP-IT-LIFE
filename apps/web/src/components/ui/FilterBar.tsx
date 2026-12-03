import { ChevronDown, FilterX, Search, SlidersHorizontal } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { cn } from '../../utils/cn';
import { Button } from './Button';

export const filterControlClass = 'min-h-[44px] min-w-0 rounded-[7px] border border-hairline-control bg-surface px-3 text-sm text-ink dark:border-white/[.12] dark:bg-white/[.035] dark:text-ink';

export interface QuickFilter {
  key: string;
  label: string;
  active: boolean;
  onClick: () => void;
}

export interface FilterBarProps {
  searchValue: string;
  onSearchChange: (value: string) => void;
  searchPlaceholder?: string;
  searchLabel?: string;
  onSubmit?: () => void;
  filters?: ReactNode;
  quickFilters?: QuickFilter[];
  onClear: () => void;
  activeFilterCount?: number;
  actions?: ReactNode;
  resultCount?: number;
  itemLabel?: string;
  className?: string;
}

/** Filter bar แบบ controlled เพื่อใช้ query/filter เดิมได้ทั้ง client และ server-side table */
export function FilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'ค้นหาทุกคอลัมน์...',
  searchLabel = 'ค้นหาในรายการ',
  onSubmit,
  filters,
  quickFilters = [],
  onClear,
  activeFilterCount = 0,
  actions,
  resultCount,
  itemLabel = 'รายการ',
  className,
}: FilterBarProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit?.();
  }

  return (
    <form
      data-ui="filter-bar"
      className={cn('rounded-card border border-hairline bg-surface p-[var(--ui-card-padding)] shadow-card', className)}
      onSubmit={handleSubmit}
      role="search"
    >
      <div className="filter-bar-controls grid min-w-0 grid-cols-1 items-start gap-3 xl:grid-cols-[minmax(200px,1fr)_minmax(0,2fr)]">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{searchLabel}</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" aria-hidden="true" />
          <input
            type="search"
            value={searchValue}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={searchPlaceholder}
            aria-label={searchLabel}
            className="min-h-[44px] w-full rounded-[7px] border border-hairline-control bg-surface-header pl-9 pr-3 text-sm text-ink placeholder:text-ink-muted focus:border-primary-500 focus:bg-white focus:ring-2 focus:ring-primary-100 dark:border-white/[.12] dark:bg-white/[.035] dark:text-ink dark:focus:ring-primary-900/40"
          />
        </label>
        {filters && <>
          <button type="button" aria-expanded={filtersOpen} aria-controls={filtersId} onClick={() => setFiltersOpen(current => !current)} className="flex min-h-[44px] items-center gap-2 rounded-life border border-hairline-control px-3 text-sm font-semibold text-[var(--color-action)] sm:hidden">
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />ตัวกรองเพิ่มเติม{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}<ChevronDown className={`ml-auto h-4 w-4 ${filtersOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
          <div id={filtersId} className={cn('filter-bar-fields min-w-0 flex-col gap-3 sm:flex sm:flex-row sm:flex-wrap', filtersOpen ? 'flex' : 'hidden')}>{filters}</div>
        </>}
        <button type="submit" className="sr-only">ค้นหา</button>
        <div className="col-span-full flex flex-wrap items-center gap-2 xl:justify-end">
          {actions}
          <Button type="button" variant="ghost" size="sm" onClick={onClear} disabled={activeFilterCount === 0}>
            <FilterX className="h-4 w-4" aria-hidden="true" />
            ล้างตัวกรอง{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          {resultCount !== undefined && (
            <span className="rounded-[5px] border border-hairline bg-surface-header px-3 py-1.5 font-mono text-xs font-semibold text-ink-secondary dark:border-white/[.08] dark:bg-white/[.035] dark:text-ink-muted" role="status">
              {resultCount.toLocaleString('th-TH')} {itemLabel}
            </span>
          )}
        </div>
      </div>
      {quickFilters.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2" aria-label="ตัวกรองด่วน">
          {quickFilters.map((filter) => (
            <button
              key={filter.key}
              type="button"
              onClick={filter.onClick}
              aria-pressed={filter.active}
              className={cn(
                'min-h-[44px] rounded-[7px] border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400',
                filter.active
                  ? 'border-primary-600 bg-primary-600 text-white'
                  : 'border-hairline-control bg-surface text-ink-secondary hover:bg-primary-50 dark:border-hairline-control dark:bg-surface dark:text-ink-muted dark:hover:bg-slate-700',
              )}
            >
              {filter.label}
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
