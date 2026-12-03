import { useId, useRef, useState, type ReactNode } from 'react';

export interface PageSection {
  id: string;
  label: string;
  content: ReactNode;
  hidden?: boolean;
}

/** Panels stay mounted so changing sections preserves unsaved form values. */
export function PageSections({ label, sections, defaultSection }: { label: string; sections: PageSection[]; defaultSection?: string }) {
  const available = sections.filter(section => !section.hidden);
  const [selected, setSelected] = useState(defaultSection ?? available[0]?.id);
  const active = available.find(section => section.id === selected)?.id ?? available[0]?.id;
  const id = useId();
  const tabsRef = useRef<HTMLDivElement>(null);

  if (available.length === 0) return null;

  return <div data-ui="page-sections" className="min-w-0 space-y-4">
    <div ref={tabsRef} role="tablist" aria-label={label} className="grid grid-cols-2 gap-2 rounded-card border border-hairline bg-surface p-2 shadow-card sm:grid-cols-[repeat(auto-fit,minmax(140px,1fr))]">
      {available.map((section, index) => <button
        key={section.id}
        id={`${id}-tab-${section.id}`}
        type="button"
        role="tab"
        aria-selected={active === section.id}
        aria-controls={`${id}-panel-${section.id}`}
        tabIndex={active === section.id ? 0 : -1}
        onClick={() => setSelected(section.id)}
        onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? (index + 1) % available.length
            : event.key === 'ArrowLeft' ? (index + available.length - 1) % available.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? available.length - 1 : null;
          if (next === null) return;
          event.preventDefault();
          setSelected(available[next].id);
          tabsRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
        }}
        className={`flex min-h-[44px] min-w-0 items-center justify-center rounded-life px-3 py-2 text-sm font-semibold transition-colors ${active === section.id ? 'bg-primary-600 text-white shadow-action' : 'text-ink-secondary hover:bg-surface-header hover:text-ink'}`}
      >{section.label}</button>)}
    </div>
    {available.map(section => <div key={section.id} id={`${id}-panel-${section.id}`} role="tabpanel" aria-labelledby={`${id}-tab-${section.id}`} hidden={active !== section.id} tabIndex={0} className="min-w-0">
      {section.content}
    </div>)}
  </div>;
}
