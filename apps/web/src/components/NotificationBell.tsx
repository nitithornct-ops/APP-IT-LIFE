import { Bell } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  useMarkAllNotificationsRead,
  useMarkNotificationRead,
  useNotificationsList,
  useUnreadNotificationCount,
} from '../hooks/useNotifications';
import { useAuth } from '../stores/authContext';
import { formatThaiDate } from '../utils/date';

/**
 * กระดิ่งแจ้งเตือนแบบง่ายสำหรับ Phase 4 (พิสูจน์ว่า Notification Service ทำงานจริงต้นทางถึงปลายทาง)
 * ดีไซน์เต็มรูปแบบ (Toast/Sound/Real-time) จะอยู่ใน Phase 5 (Frontend Core)
 */
export function NotificationBell() {
  const navigate = useNavigate();
  const { me } = useAuth();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const { data: unread } = useUnreadNotificationCount();
  const { data: list, isLoading } = useNotificationsList(open);
  const markRead = useMarkNotificationRead();
  const markAllRead = useMarkAllNotificationsRead();

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open) {
        event.preventDefault();
        event.stopImmediatePropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (me?.profile.notification_in_app_enabled === false) return null;

  const unreadCount = unread?.count ?? 0;

  return (
    <div className="relative" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="relative flex h-11 min-h-[44px] w-11 min-w-[44px] items-center justify-center rounded-[7px] text-ink-secondary hover:bg-primary-50 hover:text-primary-800 dark:text-ink-muted dark:hover:bg-white/[.07]"
        aria-label="การแจ้งเตือน"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-medium text-white">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div id={panelId} role="region" aria-label="รายการแจ้งเตือน" className="fixed inset-x-3 top-[calc(var(--app-header-height,64px)+8px)] z-dropdown max-w-[calc(100vw-24px)] overflow-hidden rounded-card border border-hairline bg-surface shadow-elevated sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-80 dark:border-hairline dark:bg-surface">
          <div className="flex items-center justify-between border-b border-hairline-row px-3 py-2 dark:border-hairline">
            <span className="text-sm font-medium text-ink dark:text-ink">การแจ้งเตือน</span>
            <button
              type="button"
              onClick={() => markAllRead.mutate()}
              disabled={markAllRead.isPending || unreadCount === 0}
              className="min-h-[44px] px-2 text-sm font-semibold text-primary-700 hover:underline disabled:text-ink-muted disabled:no-underline dark:text-primary-300"
            >
              อ่านทั้งหมด
            </button>
          </div>

          <div className="max-h-80 overflow-y-auto">
            {isLoading && <p className="p-3 text-sm text-ink-secondary">กำลังโหลด...</p>}
            {!isLoading && list?.items.length === 0 && (
              <p className="p-3 text-sm text-ink-secondary">ไม่มีการแจ้งเตือน</p>
            )}
            {list?.items.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (!item.is_read) markRead.mutate(item.id);
                  if (item.link) {
                    setOpen(false);
                    navigate(item.link);
                  }
                }}
                className={`block min-h-10 w-full border-b border-hairline-row px-3 py-2 text-left text-sm last:border-b-0 hover:bg-surface-header dark:border-hairline dark:hover:bg-slate-700 ${
                  item.is_read ? 'text-ink-secondary' : 'font-medium text-ink dark:text-ink'
                }`}
              >
                <p>{item.title}</p>
                {item.body && <p className="mt-0.5 text-xs font-normal text-ink-secondary">{item.body}</p>}
                <p className="mt-0.5 text-xs font-normal text-ink-muted">
                  {formatThaiDate(item.created_at, 'd MMMM yyyy HH:mm')}
                </p>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
