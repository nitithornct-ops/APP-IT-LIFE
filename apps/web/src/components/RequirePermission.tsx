import { useIsFetching } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useAuth } from '../stores/authContext';
import { Button } from './ui/Button';

export function MissingPermissionNotice({ action, permission }: { action: string; permission: string }) {
  const { refetchMe } = useAuth();
  const refreshing = useIsFetching({ queryKey: ['me'] }) > 0;
  return (
    <div role="note" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-hairline bg-surface-header px-3 py-2 text-sm text-ink">
      <span>บัญชีนี้ไม่มีสิทธิ์{action} หากต้องการใช้งาน โปรดขอสิทธิ์ <code>{permission}</code> จากผู้ดูแลระบบ</span>
      <Button size="sm" variant="outline" isLoading={refreshing} onClick={refetchMe}>ตรวจสอบสิทธิ์อีกครั้ง</Button>
    </div>
  );
}

/**
 * ซ่อน/แสดงส่วนของหน้าจอตามสิทธิ์ — ใช้เพื่อ UX เท่านั้น (ซ่อนเมนู/ปุ่ม) ไม่ใช่การควบคุมความปลอดภัย
 * Backend ต้องตรวจสิทธิ์ซ้ำทุกครั้งเสมอ (ดู apps/api/src/middleware/permission.ts)
 */
export function RequirePermission({
  permission,
  fallback = null,
  children,
}: {
  permission: string;
  fallback?: ReactNode;
  children: ReactNode;
}) {
  const { hasPermission, isMeLoading } = useAuth();

  if (isMeLoading) {
    return null;
  }

  return hasPermission(permission) ? <>{children}</> : <>{fallback}</>;
}
