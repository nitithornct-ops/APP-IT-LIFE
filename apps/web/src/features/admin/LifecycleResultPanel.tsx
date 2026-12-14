import { Badge } from '../../components/ui/Badge';
import type { EmployeeLifecycleResult } from '../../types/admin';

const targetLabels = { user: 'บัญชีผู้ใช้งาน', access: 'สิทธิ์ระบบ', asset: 'ทรัพย์สิน', license: 'สิทธิ์ซอฟต์แวร์', approval_group: 'กลุ่มอนุมัติ' };
const statusLabels = { PENDING: 'รอดำเนินการ', COMPLETED: 'สำเร็จ', FAILED: 'ต้องดำเนินการต่อ', SKIPPED: 'ไม่มีรายการ' };

function lifecycleFailureMessage(code: string | null | undefined): string {
  if (code === 'LAST_SUPER_ADMIN') return 'ดำเนินการไม่ได้ เพราะต้องเหลือผู้ดูแลระบบสูงสุดที่ใช้งานได้อย่างน้อยหนึ่งคน';
  if (code === 'ACCOUNT_AUTH_SYNC_PENDING') return 'สถานะบัญชีถูกบันทึกแล้ว ระบบจะลองซิงก์กับการเข้าสู่ระบบอีกครั้ง';
  if (code === 'ACCOUNT_EMPLOYMENT_INACTIVE') return 'ต้องรับพนักงานกลับเข้าทำงานก่อนเปิดบัญชีอีกครั้ง';
  return 'ดำเนินการไม่ครบ กรุณาตรวจสอบรายการด้านล่างแล้วลองใหม่';
}

export function LifecycleResultPanel({ result }: { result: EmployeeLifecycleResult }) {
  return <div className="space-y-3" data-testid="employee-lifecycle-result">
    <p role="status" className="text-sm font-semibold text-ink dark:text-ink">
      {result.event.status === 'CANCELLED' ? 'ยกเลิกกำหนดการแล้ว' : result.scheduled ? `ตั้งเวลาดำเนินการวันที่ ${result.event.effective_date} แล้ว (เวลาไทย)`
        : result.event.status === 'FAILED' ? lifecycleFailureMessage(result.event.execution_error)
        : result.event.status === 'COMPLETED' ? 'ดำเนินการครบแล้ว' : 'บันทึกการเปลี่ยนแปลงแล้ว ยังมีรายการที่ต้องติดตาม'}
    </p>
    {result.warning && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-200">{result.warning}</p>}
    <ul className="space-y-2">
      {result.actions.map((action) => <li key={action.id ?? action.target_type} className="rounded-lg border border-hairline p-3 dark:border-hairline">
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span className="font-medium">{targetLabels[action.target_type]} · {action.affected_count} รายการ</span>
          <Badge variant={action.status === 'COMPLETED' ? 'success' : action.status === 'FAILED' ? 'danger' : action.status === 'PENDING' ? 'warning' : 'secondary'}>{statusLabels[action.status]}</Badge>
        </div>
        {action.error_message ? <p className="mt-1 text-xs text-red-700 dark:text-red-300">{lifecycleFailureMessage(action.error_message)}</p>
          : typeof action.detail?.message === 'string' && <p className="mt-1 text-xs text-ink-secondary">{action.detail.message}</p>}
      </li>)}
    </ul>
  </div>;
}
