import { Check, ChevronDown, Search, X } from 'lucide-react';
import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { useFloatingMenuPosition } from '../../hooks/useFloatingMenuPosition';

export interface SearchableSelectOption {
  id: string;
  label: string;
  description?: string;
}

interface SearchableSelectProps {
  label: string;
  options: SearchableSelectOption[];
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  testId?: string;
}

const controlClass = 'min-h-11 w-full rounded-xl border border-hairline-control bg-surface px-2.5 py-2 text-left text-sm text-ink shadow-sm transition focus-within:border-primary-500 focus-within:ring-2 focus-within:ring-primary-100 dark:border-hairline-control dark:bg-surface-page dark:text-ink dark:focus-within:ring-primary-900/40';

/** Single-value searchable picker for governed foreign-key references. */
export function SearchableSelect({ label, options, value, onChange, required, placeholder = 'พิมพ์ค้นหาเพื่อเลือก', disabled, testId }: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const menuPosition = useFloatingMenuPosition(controlRef, open && !disabled);
  const selected = options.find((option) => option.id === value);
  const normalized = search.trim().toLocaleLowerCase('th');
  const filtered = options.filter((option) => !normalized || `${option.label} ${option.description ?? ''}`.toLocaleLowerCase('th').includes(normalized));

  useEffect(() => {
    const handleOutsideClick = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node) && !menuRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setSearch('');
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const pick = (id: string) => {
    onChange(id);
    setSearch('');
    setOpen(false);
  };

  useEffect(() => {
    if (open) menuRef.current?.querySelectorAll<HTMLElement>('[role="option"]')[activeIndex]?.scrollIntoView?.({ block: 'nearest' });
  }, [activeIndex, open]);

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape' && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setSearch('');
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
      const direction = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) => !open ? 0 : (current + direction + filtered.length) % Math.max(1, filtered.length));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const option = filtered[activeIndex];
      if (option) pick(option.id);
    } else if (event.key === 'Tab') {
      setOpen(false);
      setSearch('');
    }
  };

  return (
    <div data-ui="picker" ref={rootRef} className="relative" data-testid={testId}>
      <label htmlFor={listId + '-input'} className="mb-2 block text-sm font-semibold text-ink dark:text-ink">{label}{required && <span className="ml-1 text-red-600">*</span>}</label>
      <div ref={controlRef} className={`${controlClass} ${disabled ? 'cursor-not-allowed opacity-60' : ''}`} onClick={() => !disabled && setOpen(true)}>
        <div className="flex items-center gap-2">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
          <input
            type="search"
            id={listId + '-input'}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && filtered[activeIndex] ? listId + '-option-' + activeIndex : undefined}
            value={open ? search : selected?.label ?? ''}
            onChange={(event) => { setSearch(event.target.value); setActiveIndex(0); setOpen(true); }}
            onFocus={() => !disabled && setOpen(true)}
            onKeyDown={handleKeyDown}
            placeholder={selected ? selected.label : placeholder}
            required={required && !value}
            disabled={disabled}
            aria-label={label}
            className="min-w-0 flex-1 bg-transparent py-0.5 text-sm outline-none placeholder:text-ink-muted"
          />
          {value && <button type="button" disabled={disabled} aria-label={`ล้าง ${label}`} className="rounded-full p-1 text-ink-muted hover:bg-surface-header dark:hover:bg-slate-800" onClick={(event) => { event.stopPropagation(); onChange(''); setSearch(''); }}><X className="h-4 w-4" aria-hidden="true" /></button>}
          <ChevronDown className={`h-4 w-4 shrink-0 text-ink-muted transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </div>
      </div>
      {open && !disabled && menuPosition && createPortal(
        <div ref={menuRef} id={listId} role="listbox" aria-label={label} style={menuPosition} className="fixed z-modal-popover overflow-y-auto rounded-xl border border-hairline bg-surface p-1.5 shadow-xl dark:border-hairline dark:bg-surface-page">
          {filtered.length === 0 && <p className="px-3 py-3 text-xs text-ink-secondary">ไม่พบรายการที่ค้นหา</p>}
          {filtered.map((option, index) => (
            <button
              key={option.id}
              type="button"
              role="option"
              id={listId + '-option-' + index}
              tabIndex={-1}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setActiveIndex(index)}
              aria-selected={option.id === value}
              className={`flex w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-primary-50 dark:hover:bg-slate-800 ${option.id === value || activeIndex === index ? 'bg-primary-50/70 dark:bg-primary-900/30' : ''}`}
              onClick={() => pick(option.id)}
            >
              <span className="mt-0.5 h-4 w-4 shrink-0">{option.id === value && <Check className="h-4 w-4 text-primary-600" aria-hidden="true" />}</span>
              <span className="min-w-0"><span className="block whitespace-normal font-medium">{option.label}</span>{option.description && <span className="block whitespace-normal text-xs text-ink-secondary">{option.description}</span>}</span>
            </button>
          ))}
        </div>,
        document.body,
      )}
      <p className="mt-2 text-xs text-ink-secondary">พิมพ์ค้นหา ใช้ปุ่มลูกศรเลือกรายการ แล้วกด Enter</p>
    </div>
  );
}
