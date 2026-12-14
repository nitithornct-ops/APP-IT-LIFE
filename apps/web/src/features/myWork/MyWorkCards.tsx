import { AlarmClock } from 'lucide-react';
import { RowActions } from '../../components/table/RowActions';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { DetailLink } from '../../components/ui/DetailLink';
import { useLocation, type LinkProps } from 'react-router-dom';
import type { MyWorkItem } from '../../types/dashboard';
import { countdownLabel, myWorkDue } from './myWorkDisplay';

export function MyWorkLink({ to, ...props }: Omit<LinkProps, 'to'> & { to: string }) {
  const location = useLocation();
  if (!to.startsWith('/my-work?')) return <DetailLink to={to} {...props} />;
  const next = new URLSearchParams(location.search);
  for (const [key, value] of new URLSearchParams(to.split('?')[1])) next.set(key, value);
  return <DetailLink to={`/my-work?${next}`} {...props} />;
}

export function MyWorkActions({ item, onSnooze }: { item: MyWorkItem; onSnooze: () => void }) {
  return <div className="flex flex-wrap items-center justify-end gap-1">
    <MyWorkLink to={item.path} aria-label={`${item.action} ${item.title}`} className="inline-flex min-h-11 items-center rounded-life px-3 text-sm font-semibold text-primary-700 hover:bg-primary-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-400">{item.action}</MyWorkLink>
    <Button size="sm" variant="ghost" onClick={onSnooze} aria-label={`พักรายการ ${item.title}`} title="พักรายการไว้จนถึงเวลาที่เลือก"><AlarmClock className="h-4 w-4" aria-hidden="true" /></Button>
    {item.kind === 'task' && <RowActions recordLabel={item.title} actions={[{ kind: 'delete', label: 'ลบ', deleteEndpoint: `/api/v1/tasks/${item.id}`, confirmTitle: `ยืนยันลบ “${item.title}”?`, confirmDescription: 'งานนี้จะถูกลบออกจากระบบถาวรและไม่สามารถกู้คืนได้' }]} />}
  </div>;
}

export function MyWorkCards({ items, now, onSnooze }: { items: MyWorkItem[]; now: number; onSnooze: (item: MyWorkItem) => void }) {
  return <div className="divide-y divide-hairline-row lg:hidden" data-testid="my-work-cards">{items.map((item) => {
    const countdown = countdownLabel(item, now);
    return <article key={`${item.kind}-${item.id}`} className="space-y-2 px-3 py-3" aria-label={item.title}>
      <div className="flex flex-wrap items-center justify-between gap-2"><Badge variant="info">{item.source}</Badge><Badge variant={countdown.tone}>{countdown.label}</Badge></div>
      <h3 className="break-words text-sm font-semibold text-ink">{item.title}</h3>
      <p className="text-xs text-ink-secondary">{item.status} · {myWorkDue(item, now).label}{item.priority ? ` · ${item.priority}` : ''}</p>
      <MyWorkActions item={item} onSnooze={() => onSnooze(item)} />
    </article>;
  })}</div>;
}
