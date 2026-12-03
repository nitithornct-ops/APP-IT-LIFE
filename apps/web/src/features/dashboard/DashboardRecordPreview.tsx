import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LoadingState } from '../../components/ui/AsyncState';
import { DetailModal } from '../../components/ui/Modal';
import { QueryError } from '../../components/ui/QueryError';
import { apiFetch } from '../../services/apiClient';

/** A dashboard link opens a read-only record without changing the list's filters or edit permissions. */
export function DashboardRecordPreview<T extends { id: string }>({
  endpoint, title, fields,
}: {
  endpoint: string;
  title: (record: T) => string;
  fields: (record: T) => Array<{ label: string; value: ReactNode }>;
}) {
  const [searchParams, setSearchParams] = useSearchParams();
  const recordId = searchParams.get('record');
  const detail = useQuery({
    queryKey: ['dashboard-record', endpoint, recordId],
    queryFn: () => apiFetch<T>(`${endpoint}/${encodeURIComponent(recordId!)}`),
    enabled: Boolean(recordId),
  });
  if (!recordId) return null;

  const record = detail.data;
  const close = () => {
    setSearchParams((current) => {
      const next = new URLSearchParams(current);
      next.delete('record');
      return next;
    }, { replace: true });
  };

  return <DetailModal title={record ? title(record) : 'รายละเอียดรายการ'} onClose={close} closeOnBackdrop={false}>
    {detail.isPending && <LoadingState label="กำลังเปิดรายการ" rows={3} delayMs={0} />}
    {detail.isError && <QueryError title="เปิดรายการไม่สำเร็จ" error={detail.error} onRetry={() => void detail.refetch()} isRetrying={detail.isFetching} />}
    {!detail.isPending && !detail.isError && !record && <p role="alert" className="py-6 text-sm text-ink-secondary">ไม่พบรายการนี้ หรือคุณไม่มีสิทธิ์เข้าถึง</p>}
    {record && <dl className="grid gap-4 text-sm sm:grid-cols-2">
      {fields(record).map(({ label, value }) => <div key={label} className="min-w-0">
        <dt className="text-xs font-semibold text-ink-secondary">{label}</dt>
        <dd className="mt-1 whitespace-pre-wrap break-words text-ink">{value ?? '—'}</dd>
      </div>)}
    </dl>}
  </DetailModal>;
}
