import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingMenuPosition } from '../../hooks/useFloatingMenuPosition';
import { RowActions } from './RowActions';

/** Keep secondary actions outside the table's layout and scrolling frame. */
export function RowActionsPopover({ recordLabel, actions }: Pick<ComponentProps<typeof RowActions>, 'recordLabel' | 'actions'>) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const position = useFloatingMenuPosition(anchorRef, open);
  const panelReady = open && position !== null;
  const width = typeof window === 'undefined' ? 280 : Math.min(280, window.innerWidth - 16);

  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => {
      const target = event.target;
      if (target instanceof Node && !anchorRef.current?.contains(target) && !panelRef.current?.contains(target)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      anchorRef.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!panelReady) return;
    const initialFocus = document.activeElement;
    let frame = 0;
    let attempts = 0;
    // WebKit can ignore focus while a newly shown portal is settling. Retry
    // during opening, stopping as soon as focus succeeds or the user moves it.
    const focusFirstAction = () => {
      const panel = panelRef.current;
      const firstAction = panelRef.current?.querySelector<HTMLElement>('a[href], button:not(:disabled)');
      const active = document.activeElement;
      if (!panel || panel.hidden || !firstAction || (active !== initialFocus && active !== anchorRef.current && active !== document.body)) return;
      firstAction?.focus({ preventScroll: true });
      attempts += 1;
      if (document.activeElement !== firstAction && attempts < 10) frame = requestAnimationFrame(focusFirstAction);
    };
    frame = requestAnimationFrame(focusFirstAction);
    return () => cancelAnimationFrame(frame);
  }, [panelReady]);

  return <>
    <button
      ref={anchorRef}
      data-ui="row-actions-trigger"
      type="button"
      aria-label={`เพิ่มเติม ${recordLabel}`}
      aria-expanded={open}
      aria-controls={panelId}
      title="เพิ่มเติม"
      onClick={() => setOpen(current => !current)}
      className="inline-flex h-11 min-h-[44px] w-11 min-w-[44px] shrink-0 items-center justify-center rounded-lg border border-hairline-control bg-surface text-ink-secondary transition-colors hover:bg-surface-header"
    >
      <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
    </button>
    {createPortal(<div
      ref={panelRef}
      id={panelId}
      role="group"
      aria-label={`เพิ่มเติมสำหรับ ${recordLabel}`}
      data-ui="row-actions-popover"
      hidden={!open}
      className="fixed z-dropdown overflow-y-auto rounded-life border border-hairline bg-surface p-2 text-ink shadow-elevated"
      style={{ ...position, width, left: Math.max(8, Number(position?.left ?? 8) + Number(position?.width ?? 0) - width), visibility: position ? 'visible' : 'hidden' }}
      onClickCapture={event => {
        if (!(event.target instanceof Element) || !event.target.closest('a[href], button')) return;
        anchorRef.current?.focus();
        setOpen(false);
      }}
    >
      {/* Keep mounted while closed so confirmation dialogs retain their state. */}
      <RowActions recordLabel={recordLabel} actions={actions} iconOnly />
    </div>, document.body)}
  </>;
}
