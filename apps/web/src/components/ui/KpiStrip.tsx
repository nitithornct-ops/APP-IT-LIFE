import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '../../utils/cn';

export interface KpiStripItem {
  key: string;
  label: string;
  value: ReactNode;
  note?: ReactNode;
  icon?: ReactNode;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  ariaLabel?: string;
  visual?: ReactNode;
  tone?: 'primary' | 'teal' | 'amber' | 'danger' | 'gray';
}

const KPI_TONES: Record<NonNullable<KpiStripItem['tone']>, { icon: string; border: string }> = {
  primary: { icon: 'bg-primary-600 text-white', border: 'border-b-primary-500' },
  teal: { icon: 'bg-teal-700 text-white', border: 'border-b-teal-600' },
  amber: { icon: 'bg-amber-600 text-white', border: 'border-b-amber-500' },
  danger: { icon: 'bg-red-600 text-white', border: 'border-b-red-500' },
  gray: { icon: 'bg-slate-500 text-white', border: 'border-b-slate-400' },
};

function KpiContent({ item, variant }: { item: KpiStripItem; variant: 'default' | 'executive' }) {
  if (variant === 'executive') {
    return (
      <>
        <span className="flex items-start justify-between gap-2">
          <span data-ui="kpi-label" className="text-xs font-semibold text-ink-secondary dark:text-ink-muted">{item.label}</span>
          {item.icon && <span data-ui="kpi-icon" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg" aria-hidden="true">{item.icon}</span>}
        </span>
        <span data-ui="kpi-value" className="mt-2 block text-[22px] font-bold leading-none text-ink-heading dark:text-ink-heading">{item.value}</span>
        {item.note && <span data-ui="kpi-note" className="mt-1 block min-h-4 text-xs text-ink-muted dark:text-ink-secondary">{item.note}</span>}
        {item.visual && <span className="mt-auto block pt-3" aria-hidden="true">{item.visual}</span>}
      </>
    );
  }
  return (
    <>
      {item.icon && <span data-ui="kpi-icon" className="grid h-11 w-11 shrink-0 place-items-center rounded-xl" aria-hidden="true">{item.icon}</span>}
      <span className="min-w-0">
        <span data-ui="kpi-value" className="block font-mono text-[22px] font-bold leading-none text-ink-heading dark:text-ink-heading">{item.value}</span>
        <span data-ui="kpi-label" className="mt-1 block text-[11.5px] font-semibold text-ink-secondary dark:text-ink-muted">{item.label}</span>
        {item.note && <span data-ui="kpi-note" className="mt-0.5 block text-[11px] text-ink-muted dark:text-ink-secondary">{item.note}</span>}
      </span>
    </>
  );
}

/** KPI ใช้กริดร่วม: สองคอลัมน์บนมือถือและเพิ่มคอลัมน์ตามพื้นที่บนเดสก์ท็อป */
export function KpiStrip({
  items,
  label = 'สรุปข้อมูล',
  variant = 'default',
}: {
  items: KpiStripItem[];
  label?: string;
  variant?: 'default' | 'executive';
}) {
  return (
    <section
      data-ui="kpi-strip"
      data-variant={variant}
      className="grid grid-cols-1 gap-[9px] min-[420px]:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(150px,1fr))]"
      aria-label={label}
    >
      {items.map((item) => {
        const tone = KPI_TONES[item.tone ?? 'primary'];
        const className = cn(
          variant === 'executive'
            ? 'flex min-h-[124px] w-full flex-col rounded-card border border-hairline bg-surface px-4 py-4 text-left shadow-card transition-[border-color,box-shadow,transform]'
            : 'flex min-h-[104px] w-full items-center gap-3 rounded-card border border-b-2 border-hairline bg-surface px-4 py-3 text-left shadow-card transition-[border-color,box-shadow,transform]',
          variant === 'default' && tone.border,
          (item.href || item.onClick) && 'hover:-translate-y-0.5 hover:border-primary-300 hover:shadow-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 dark:hover:bg-slate-700',
          item.active && 'border-primary-300 bg-primary-50 dark:bg-surface',
        );
        const ariaLabel = item.ariaLabel ?? `${item.label}: ${String(item.value)}`;

        if (item.href) {
          return <Link key={item.key} to={item.href} data-tone={item.tone ?? 'primary'} className={className} aria-label={ariaLabel}><KpiContent item={item} variant={variant} /></Link>;
        }
        if (item.onClick) {
          return <button key={item.key} type="button" data-tone={item.tone ?? 'primary'} onClick={item.onClick} className={className} aria-label={ariaLabel} aria-pressed={item.active}><KpiContent item={item} variant={variant} /></button>;
        }
        return <div key={item.key} data-tone={item.tone ?? 'primary'} className={className}><KpiContent item={item} variant={variant} /></div>;
      })}
    </section>
  );
}
