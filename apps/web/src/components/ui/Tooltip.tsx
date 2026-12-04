import { cloneElement, useEffect, useId, useState, type HTMLAttributes, type ReactElement, type SyntheticEvent } from 'react';
import { createPortal } from 'react-dom';

/** Portalled so collapsed navigation labels are not clipped by its scrollbar. */
export function Tooltip({ children, label, enabled = true }: {
  children: ReactElement<HTMLAttributes<HTMLElement>>;
  label: string;
  enabled?: boolean;
}) {
  const id = useId();
  const [anchor, setAnchor] = useState<{ left: number; top: number } | null>(null);
  const open = enabled && anchor !== null;
  const show = (event: SyntheticEvent<HTMLElement>) => {
    if (!enabled) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    setAnchor({ left: Math.min(bounds.right + 12, window.innerWidth - 252), top: Math.max(12, Math.min(bounds.top + bounds.height / 2, window.innerHeight - 36)) });
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setAnchor(null);
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    document.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);

  return <>
    {cloneElement(children, {
      'aria-describedby': open ? [children.props['aria-describedby'], id].filter(Boolean).join(' ') : children.props['aria-describedby'],
      onFocus: event => { children.props.onFocus?.(event); show(event); },
      onBlur: event => { children.props.onBlur?.(event); setAnchor(null); },
      onMouseEnter: event => { children.props.onMouseEnter?.(event); show(event); },
      onMouseLeave: event => { children.props.onMouseLeave?.(event); setAnchor(null); },
    })}
    {open && createPortal(<span id={id} role="tooltip" data-ui="tooltip" className="pointer-events-none fixed z-tooltip max-w-60 -translate-y-1/2 break-words rounded-life border border-hairline bg-surface px-3 py-2 text-sm text-ink shadow-elevated" style={anchor}>{label}</span>, document.body)}
  </>;
}
