import { FileSignature, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../components/ui/Button';
import { apiFetch } from '../../services/apiClient';
import { preparePdfmeImage } from './pdfmePlugins';

const fieldClass = 'mt-1 min-h-9 w-full rounded-lg border border-hairline-control bg-surface px-2 py-1.5 text-sm text-ink outline-none focus:border-primary-500 dark:border-hairline-control dark:bg-surface-page dark:text-white';

export function FormEvidencePanel({ issueId, issuedAt, canManage, onSaved }: { issueId: string; issuedAt?: string | null; canManage: boolean; onSaved: () => void }) {
  const [partyName, setPartyName] = useState('');
  const [statement, setStatement] = useState('ข้าพเจ้ารับทราบข้อมูลในเอกสารฉบับนี้');
  const [role, setRole] = useState('Approver');
  const [signerName, setSignerName] = useState('');
  const [signatureValue, setSignatureValue] = useState('');
  const [signatureType, setSignatureType] = useState<'typed' | 'drawn'>('typed');
  const [busy, setBusy] = useState<'ack' | 'sign' | 'image' | null>(null);
  const [message, setMessage] = useState('');
  const [uploadError, setUploadError] = useState('');
  if (!canManage) return null;

  const acknowledge = async () => {
    if (!partyName.trim() || !statement.trim()) return;
    setBusy('ack'); setMessage('');
    try {
      await apiFetch(`/api/v1/forms/issues/${issueId}/acknowledgement`, { method: 'POST', body: JSON.stringify({ partyType: 'internal', partyName, statement, accepted: true }) });
      setPartyName(''); setMessage('บันทึก Digital acknowledgement แล้ว'); onSaved();
    } catch { /* apiFetch already shows the standard error toast */ } finally { setBusy(null); }
  };
  const sign = async () => {
    if (!signerName.trim() || !signatureValue.trim()) return;
    setBusy('sign'); setMessage('');
    try {
      await apiFetch(`/api/v1/forms/issues/${issueId}/signature`, { method: 'POST', body: JSON.stringify({ role, signerName, signatureType, signatureValue }) });
      setSignerName(''); setSignatureValue(''); setMessage('บันทึก Approval Signature Evidence แล้ว'); onSaved();
    } catch { /* apiFetch already shows the standard error toast */ } finally { setBusy(null); }
  };

  return <><div className="flex flex-wrap gap-3 rounded-xl border bg-surface p-3 dark:bg-surface">
    <label className="text-sm font-semibold">รูปแบบลายเซ็น<select value={signatureType} disabled={Boolean(issuedAt) || Boolean(busy)} onChange={(event) => { setSignatureType(event.target.value as 'typed' | 'drawn'); setSignatureValue(''); }} className={fieldClass}><option value="typed">พิมพ์ข้อความ</option><option value="drawn">อัปโหลดภาพลายเซ็น</option></select></label>
    {signatureType === 'drawn' && !issuedAt && <label className="text-sm font-semibold">ภาพลายเซ็น PNG / JPEG<input type="file" accept="image/png,image/jpeg" disabled={Boolean(busy)} className="mt-2 block" onChange={async (event) => {
      const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (!file) return;
      setBusy('image'); setMessage(''); setUploadError(''); setSignatureValue('');
      try { setSignatureValue(await preparePdfmeImage(file)); } catch { setUploadError('อ่านภาพลายเซ็นไม่สำเร็จ กรุณาลองไฟล์ PNG/JPEG ใหม่'); } finally { setBusy(null); }
    }} /></label>}
    {signatureType === 'drawn' && signatureValue && <img src={signatureValue} alt="ภาพลายเซ็นที่เลือก" className="max-h-20 max-w-48 object-contain" />}
    {uploadError && <p role="alert" className="text-sm text-rose-600">{uploadError}</p>}
  </div><section data-ui="card" className="grid gap-3 rounded-xl border border-hairline bg-surface p-4 shadow-sm md:grid-cols-2 dark:border-hairline dark:bg-surface" data-testid="form-evidence-panel">
    <div><div className="flex items-center gap-2 font-bold text-ink dark:text-white"><ShieldCheck className="h-4 w-4 text-primary-600" />Digital acknowledgement</div><p className="mt-1 text-xs text-ink-secondary">บันทึกผู้รับทราบพร้อม timestamp, IP และ request evidence</p><label className="mt-3 block text-xs font-semibold">ชื่อผู้รับทราบ<input value={partyName} disabled={Boolean(issuedAt)} onChange={(event) => setPartyName(event.target.value)} className={fieldClass} /></label><label className="mt-2 block text-xs font-semibold">ข้อความรับทราบ<textarea rows={2} value={statement} disabled={Boolean(issuedAt)} onChange={(event) => setStatement(event.target.value)} className={fieldClass} /></label><Button size="sm" className="mt-3" isLoading={busy === 'ack'} disabled={Boolean(issuedAt) || !partyName.trim()} onClick={() => void acknowledge()}>รับทราบและบันทึกหลักฐาน</Button></div>
    <div><div className="flex items-center gap-2 font-bold text-ink dark:text-white"><FileSignature className="h-4 w-4 text-primary-600" />Approval Signature Evidence</div><p className="mt-1 text-xs text-ink-secondary">ลายเซ็นแบบ typed จะถูก hash และล็อกแก้ไขหลังออกเอกสาร</p><label className="mt-3 block text-xs font-semibold">บทบาท<select value={role} disabled={Boolean(issuedAt)} onChange={(event) => setRole(event.target.value)} className={fieldClass}><option>Requester</option><option>IT Owner</option><option>Approver</option><option>Vendor</option></select></label><label className="mt-2 block text-xs font-semibold">ชื่อผู้ลงนาม<input value={signerName} disabled={Boolean(issuedAt)} onChange={(event) => setSignerName(event.target.value)} className={fieldClass} /></label><label className="mt-2 block text-xs font-semibold">ลายเซ็น / ชื่อที่ยืนยัน<input value={signatureType === 'typed' ? signatureValue : ''} disabled={Boolean(issuedAt) || signatureType !== 'typed'} onChange={(event) => setSignatureValue(event.target.value)} className={fieldClass} /></label><Button size="sm" className="mt-3" isLoading={busy === 'sign'} disabled={Boolean(issuedAt) || !signerName.trim() || !signatureValue.trim()} onClick={() => void sign()}>ลงลายเซ็นและบันทึก Evidence</Button></div>
    {message && <p className="md:col-span-2 text-sm text-emerald-700 dark:text-emerald-300">{message}</p>}
  </section></>;
}
