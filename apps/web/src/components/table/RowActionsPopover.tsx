import { MoreHorizontal } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { useFloatingMenuPosition } from '../../hooks/useFloatingMenuPosition';
import { RowActions } from './RowActions';

/** Keep secondary actions outside the table's layout and scrolling frame. */
export function RowActionsPopover({ recordLabel, actions }: Pick<ComponentProps<typeof RowActions>, 'recordLabel' | 'actions'>) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const focusedForOpen = useRef(false);
  const panelId = useId();
  const position = useFloatingMenuPosition(anchorRef, open);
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

  useEffect(() => {
    if (!open) {
      focusedForOpen.current = false;
      return;
    }
    if (!position || focusedForOpen.current) return;
    // Let WebKit apply the portal's visible layout before moving focus out of
    // the trigger; doing this in the opening click can leave the link inactive.
    const frame = requestAnimationFrame(() => {
      const firstAction = panelRef.current?.querySelector<HTMLElement>('a[href], button:not(:disabled)');
      firstAction?.focus({ preventScroll: true });
      focusedForOpen.current = document.activeElement === firstAction;
    });
    return () => cancelAnimationFrame(frame);
  }, [open, position]);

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
