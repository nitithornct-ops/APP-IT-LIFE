import { ArrowUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

export function BackToTop() {
  const [visible, setVisible] = useState(false);
  const { pathname } = useLocation();

  useEffect(() => {
    const update = () => setVisible(window.scrollY > window.innerHeight);
    update();
    window.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      window.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [pathname]);

  if (!visible) return null;

  return <button
    type="button"
    aria-label="กลับขึ้นด้านบน"
    title="กลับขึ้นด้านบน"
    className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom))] right-4 z-popover grid h-11 min-h-[44px] w-11 min-w-[44px] place-items-center rounded-full border border-hairline-control bg-surface text-[var(--color-action)] shadow-elevated lg:bottom-6 lg:right-6 print:hidden"
    onClick={event => {
      window.scrollTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      if (event.detail === 0) {
        const heading = document.querySelector<HTMLElement>('#main-content h1');
        heading?.setAttribute('tabindex', '-1');
        heading?.focus({ preventScroll: true });
      }
    }}
  ><ArrowUp className="h-5 w-5" aria-hidden="true" /></button>;
}
