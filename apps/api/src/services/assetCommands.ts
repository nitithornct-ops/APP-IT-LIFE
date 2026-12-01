import type { SupabaseClient } from '@supabase/supabase-js';

export type AssetCommand = 'assign' | 'return' | 'transfer' | 'repair-send' | 'repair-return' | 'lifecycle' | 'status' | 'dispose' | 'location';
export interface AssetCommandResult { id: string; assetCode: string; status: string; lifecycleStatus: string }

export const ASSET_COMMAND_AUDIT_ACTIONS: Record<AssetCommand, string> = {
  assign: 'ASSIGN', return: 'RETURN', transfer: 'TRANSFER', 'repair-send': 'REPAIR_SEND', 'repair-return': 'REPAIR_RETURN',
  lifecycle: 'LIFECYCLE_TRANSITION', status: 'UPDATE_STATUS', dispose: 'RETIRE', location: 'TRANSFER',
};

export const ASSET_COMMAND_ERRORS: Record<string, { status: 400 | 403 | 404 | 409; message: string }> = {
  ASSET_COMMAND_PERMISSION_REQUIRED: { status: 403, message: 'ท่านไม่มีสิทธิ์ดำเนินการกับทรัพย์สินนี้' },
  ASSET_DISPOSE_PERMISSION_REQUIRED: { status: 403, message: 'ต้องมีสิทธิ์จำหน่ายทรัพย์สิน' },
  ASSET_NOT_FOUND: { status: 404, message: 'ไม่พบทรัพย์สินนี้' },
  ASSET_RETIRED: { status: 409, message: 'ทรัพย์สินถูกจำหน่ายหรือสูญหายแล้ว ไม่สามารถเปลี่ยนสถานะได้' },
  ASSET_ACTIVE_LOAN: { status: 409, message: 'ทรัพย์สินมีรายการยืมค้างอยู่ กรุณารับคืนพร้อมบันทึกสภาพและผลการคืนก่อน' },
  ASSET_NOT_AVAILABLE: { status: 409, message: 'ทรัพย์สินยังไม่พร้อมมอบหมาย หรือมีผู้ถือครองอยู่แล้ว กรุณารับคืนก่อน' },
  ASSET_NOT_CHECKED_OUT: { status: 409, message: 'ทรัพย์สินไม่มีรายการถือครองสำหรับการคืนหรือโอนย้าย' },
  ASSET_EMPLOYEE_ASSIGNMENT_ACTIVE: { status: 409, message: 'ทรัพย์สินผูกกับทะเบียนคุมพนักงาน กรุณารับคืนก่อนมอบหมายให้คนใหม่' },
  ASSET_RETURN_BEFORE_DISPOSE: { status: 409, message: 'กรุณารับคืนทรัพย์สินและปิดรายการถือครองก่อนจำหน่าย' },
  ASSET_USE_ACTION_ENDPOINT: { status: 409, message: 'กรุณาใช้คำสั่งยืม/มอบหมาย รับคืน หรือส่งซ่อม เพื่อบันทึกข้อมูลให้ครบ' },
  ASSET_STATE_INVALID: { status: 409, message: 'สถานะปัจจุบันไม่รองรับคำสั่งนี้ กรุณาโหลดข้อมูลใหม่' },
  ASSET_DUE_DATE_INVALID: { status: 400, message: 'วันกำหนดคืนต้องไม่ก่อนวันที่เริ่มถือครอง' },
  ASSET_RETURN_DATE_INVALID: { status: 400, message: 'วันที่คืนต้องไม่ก่อนวันที่เริ่มถือครอง' },
  ASSET_RETURN_DAMAGE_REQUIRED: { status: 400, message: 'กรุณาระบุรายละเอียดความเสียหายหรือสูญหาย' },
  ASSET_RETURN_OUTCOME_INVALID: { status: 400, message: 'ผลการคืนไม่ถูกต้อง' },
  ASSET_DISPOSAL_REASON_REQUIRED: { status: 400, message: 'กรุณาระบุเหตุผลการจำหน่ายหรือสูญหาย' },
  ASSET_LOCATION_REQUIRED: { status: 400, message: 'กรุณาระบุสถานที่ปลายทาง' },
  EMPLOYEE_NOT_FOUND: { status: 404, message: 'ไม่พบพนักงานที่ยังปฏิบัติงานตามที่เลือก' },
  VENDOR_NOT_FOUND: { status: 404, message: 'ไม่พบผู้ให้บริการซ่อมที่ใช้งานอยู่' },
};

export async function executeAssetCommand(client: SupabaseClient, id: string, command: AssetCommand, values: Record<string, unknown>) {
  return client.rpc('asset_register_command', { p_asset_id: id, p_command: command, p_values: values });
}
