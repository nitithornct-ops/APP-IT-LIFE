import { ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';

export function CollapsibleSection({ title, children, defaultOpen = false }: { title: ReactNode; children: ReactNode; defaultOpen?: boolean }) {
  return <details data-ui="collapsible-section" className="group/section min-w-0 rounded-card border border-hairline bg-surface shadow-card" open={defaultOpen}>
    <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-3 rounded-card px-4 py-3 text-sm font-semibold text-ink [&::-webkit-details-marker]:hidden">
      <span className="min-w-0">{title}</span>
      <ChevronDown className="h-4 w-4 shrink-0 transition-transform group-open/section:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
    </summary>
    <div className="min-w-0 border-t border-hairline p-3 sm:p-4">{children}</div>
  </details>;
}
