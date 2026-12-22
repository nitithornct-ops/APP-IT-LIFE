import { documentHeaders, fetchDocument } from './fetchDocument';
import { IntakePreview, type TicketPreview } from '../tickets/IntakePreview';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock3,
  Copy,
  Edit3,
  Download,
  ExternalLink,
  FileCheck2,
  FileDown,
  FilePlus2,
  FileText,
  History,
  GitCompareArrows,
  Library,
  Plus,
  Save,
  Search,
  Send,
  Share2,
  X,
} from 'lucide-react';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useBlocker, useSearchParams } from 'react-router-dom';
import { MissingPermissionNotice } from '../../components/RequirePermission';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card, CardBody, CardHeader, StatCard } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { FormModal, Modal } from '../../components/ui/Modal';
import { PageTitle } from '../../components/ui/PageTitle';
import { DataTable } from '../../components/table/DataTable';
import { RowActions } from '../../components/table/RowActions';
import { ApiError, apiFetch } from '../../services/apiClient';
import { useAuth } from '../../stores/authContext';
import { FORM_MODULES, FORM_PDF_FIELDS, FORM_PDF_SIGNATURE_FIELDS, type FormModuleKey, type FormReferences, type FormTemplate, type IssueForm, type IssueFormStatus } from '../../types/forms';
import { exportHtmlAsWord } from '../../utils/formHtml';
import { formatThaiDate } from '../../utils/date';
import { WordLikeEditor } from './WordLikeEditor';
import { FieldSchemaBuilder } from './FieldSchemaBuilder';
import { FormEvidencePanel } from './FormEvidencePanel';
import { StructuredFieldPanel } from './StructuredFieldPanel';
import { isFormFieldVisible, isFormValueMissing } from './formFields';
import { GenericLinkPanel } from './GenericLinkPanel';
import { TemplateGovernancePanel } from './TemplateGovernancePanel';

const PdfmeTemplateEditor = lazy(() => import('./PdfmeTicketTrial'));
const PdfDocumentPreview = lazy(() => import('./PdfDocumentPreview'));

const fieldClass = 'mt-1 min-h-10 w-full rounded-lg border border-hairline-control bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-500/20 dark:border-hairline-control dark:bg-surface-page dark:text-white';
function downloadPdfBase64(pdfBase64: string, fileName: string): void {
  const bytes = Uint8Array.from(atob(pdfBase64), (character) => character.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  const link = document.createElement('a'); link.href = url; link.download = fileName; link.click(); URL.revokeObjectURL(url);
}
const blankTemplate = '<h1 style="text-align:center">ชื่อแบบฟอร์ม</h1><p><strong>เลขที่เอกสาร:</strong> {{document_no}}</p><h2>ส่วนที่ 1: ข้อมูลทั่วไป</h2><p>เริ่มพิมพ์รายละเอียด หรือใช้แถบเครื่องมือเพื่อแทรกตารางและตัวแปรฟิลด์</p>';

const defaultAcknowledgementConfig: import('../../types/forms').FormAcknowledgementConfig = { enabled: false, statement: '' };
const defaultApprovalSignatureConfig: import('../../types/forms').FormApprovalSignatureConfig = { requiredRoles: [] };
const defaultDocumentNumberRule: import('../../types/forms').FormDocumentNumberRule = { prefix: 'FRM', dateFormat: 'YYYYMM', padding: 5 };

const statusLabel: Record<IssueFormStatus, string> = {
  Draft: 'ฉบับร่าง',
  'Internal Review': 'รอตรวจสอบ',
  'Sent to Vendor': 'ส่ง Vendor แล้ว',
  'Vendor Replied': 'Vendor ตอบแล้ว',
  Approved: 'อนุมัติแล้ว',
  Closed: 'ปิดงาน',
  Cancelled: 'ยกเลิก',
};

function statusVariant(status: IssueFormStatus) {
  if (status === 'Closed' || status === 'Approved') return 'success' as const;
  if (status === 'Vendor Replied') return 'info' as const;
  if (status === 'Sent to Vendor' || status === 'Internal Review') return 'warning' as const;
  if (status === 'Cancelled') return 'danger' as const;
  return 'secondary' as const;
}

interface EditorState {
  kind: 'template' | 'issue';
  id: string;
  title: string;
  originalTitle: string;
  description: string;
  originalDescription: string;
  category: string;
  originalCategory: string;
  moduleKey: FormModuleKey | '';
  originalModuleKey: FormModuleKey | '';
  html: string;
  originalHtml: string;
  fieldSchema?: import('../../types/forms').FormFieldDefinition[];
  originalFieldSchema?: import('../../types/forms').FormFieldDefinition[];
  acknowledgementConfig?: import('../../types/forms').FormAcknowledgementConfig;
  originalAcknowledgementConfig?: import('../../types/forms').FormAcknowledgementConfig;
  approvalSignatureConfig?: import('../../types/forms').FormApprovalSignatureConfig;
  originalApprovalSignatureConfig?: import('../../types/forms').FormApprovalSignatureConfig;
  documentNumberRule?: import('../../types/forms').FormDocumentNumberRule;
  originalDocumentNumberRule?: import('../../types/forms').FormDocumentNumberRule;
  formData?: Record<string, unknown>;
  originalFormData?: Record<string, unknown>;
  sourceModule?: FormModuleKey;
  sourceRecordId?: string;
  originalSourceModule?: FormModuleKey;
  originalSourceRecordId?: string;
  status?: IssueFormStatus;
  issued_at?: string | null;
  code: string;
  vendorResponse?: IssueForm['vendor_response'];
  pageSettings?: FormTemplate['page_settings'];
  originalPageSettings?: FormTemplate['page_settings'];
  templateId?: string | null;
  templateVersion?: number;
}

function markDraftSaved(current: EditorState, draft: EditorState): EditorState {
  if (current.id !== draft.id || current.kind !== draft.kind) return current;
  return { ...current,
    originalHtml: draft.html, originalTitle: draft.title, originalDescription: draft.description,
    originalCategory: draft.category, originalModuleKey: draft.moduleKey,
    originalFieldSchema: draft.fieldSchema ?? [], originalPageSettings: draft.pageSettings,
    originalAcknowledgementConfig: draft.acknowledgementConfig ?? defaultAcknowledgementConfig,
    originalApprovalSignatureConfig: draft.approvalSignatureConfig ?? defaultApprovalSignatureConfig,
    originalDocumentNumberRule: draft.documentNumberRule ?? defaultDocumentNumberRule,
    originalFormData: draft.formData ?? {}, originalSourceModule: draft.sourceModule, originalSourceRecordId: draft.sourceRecordId,
  };
}

export function FormManagementPage() {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuth();
  const canManage = hasPermission('form.manage');
  const canExport = hasPermission('form.export');
  const canSendVendor = hasPermission('form.vendor_send');
  const canClose = hasPermission('form.close');
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<'issues' | 'templates'>('templates');
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<FormModuleKey | 'all'>('all');
  const [issueStatus, setIssueStatus] = useState('');
  const [editor, setEditor] = useState<EditorState>();
  const [templateTab, setTemplateTab] = useState<'fields' | 'layout' | 'governance' | 'history'>('fields');
  const [showNewTemplate, setShowNewTemplate] = useState(false);
  const [showPdfPreview, setShowPdfPreview] = useState(false);
  const [showImportGoogleDoc, setShowImportGoogleDoc] = useState(false);
  const [showNewIssue, setShowNewIssue] = useState(false);
  const [showSendVendor, setShowSendVendor] = useState(false);
  const [shareResult, setShareResult] = useState<{ link: string; email: string | null; vendorName: string }>();
  const [compareResult, setCompareResult] = useState<{ from: { version: number; content_html: string }; to: { version: number; content_html: string }; changed: Record<string, boolean> }>();
  const [newTemplate, setNewTemplate] = useState({ name: '', description: '', category: 'IT Support', moduleKey: '' as FormModuleKey | '', contentHtml: blankTemplate, fieldSchema: [] as import('../../types/forms').FormFieldDefinition[] });
  const [googleDocImport, setGoogleDocImport] = useState({ source: '', name: '', description: '', category: 'IT Support', moduleKey: '' as FormModuleKey | '' });
  const [newIssue, setNewIssue] = useState({ title: '', templateId: '', ticketId: '', sourceModule: 'ticket' as FormModuleKey, sourceRecordId: '' });
  const [vendorSend, setVendorSend] = useState({ vendorId: '', dueDate: '', expiresInDays: 14 });

  const templatesQuery = useQuery({ queryKey: ['form-templates'], queryFn: () => apiFetch<FormTemplate[]>('/api/v1/forms/templates') });
  const issuesQuery = useQuery({ queryKey: ['issue-forms'], queryFn: () => apiFetch<IssueForm[]>('/api/v1/forms/issues') });
  const referencesQuery = useQuery({ queryKey: ['form-references'], queryFn: () => apiFetch<FormReferences>('/api/v1/forms/references') });


  const filteredTemplates = useMemo(() => (templatesQuery.data ?? []).filter((item) => (scope === 'all' || item.module_key === scope || (scope === 'ticket' && item.template_code === 'IT-ERP-ISSUE')) && `${item.template_code} ${item.name} ${item.category} ${FORM_MODULES.find((module) => module.key === item.module_key)?.label ?? ''}`.toLowerCase().includes(search.toLowerCase())), [scope, search, templatesQuery.data]);
  const filteredIssues = useMemo(() => (issuesQuery.data ?? []).filter((item) => (scope === 'all' || item.source_module === scope || (scope === 'ticket' && item.ticket_id)) && (!issueStatus || item.status === issueStatus) && `${item.form_no} ${item.title} ${item.ticket?.ticket_no ?? ''} ${item.vendor?.name ?? ''}`.toLowerCase().includes(search.toLowerCase())), [scope, issueStatus, issuesQuery.data, search]);

  const openTemplate = useCallback((template: FormTemplate) => {
    setTemplateTab('fields');
    setEditor({ kind: 'template', pageSettings: template.page_settings, originalPageSettings: template.page_settings, id: template.id, title: template.name, originalTitle: template.name, description: template.description ?? '', originalDescription: template.description ?? '', category: template.category, originalCategory: template.category, moduleKey: template.module_key ?? '', originalModuleKey: template.module_key ?? '', html: template.content_html, originalHtml: template.content_html, code: `${template.template_code} · v${template.current_version}` });
  }, []);

  const openIssue = useCallback((issue: IssueForm) => {
    setEditor({ kind: 'issue', templateId: issue.template_id, templateVersion: issue.template_version, id: issue.id, title: issue.title, originalTitle: issue.title, description: issue.template?.name ?? '', originalDescription: issue.template?.name ?? '', category: '', originalCategory: '', moduleKey: '', originalModuleKey: '', html: issue.content_html, originalHtml: issue.content_html, status: issue.status, code: `${issue.form_no} · Template v${issue.template_version}`, vendorResponse: issue.vendor_response });
  }, []);

  const openTemplateById = useCallback((templateId: string) => {
    const template = templatesQuery.data?.find((item) => item.id === templateId);
    if (template) openTemplate(template);
  }, [openTemplate, templatesQuery.data]);

  // Keep compatibility with older API fixtures while hydrating the structured layer when it exists.
  useEffect(() => {
    if (!editor || editor.fieldSchema) return;
    const template = editor.kind === 'template' ? templatesQuery.data?.find((item) => item.id === editor.id) : undefined;
    const issue = editor.kind === 'issue' ? issuesQuery.data?.find((item) => item.id === editor.id) : undefined;
    const fieldSchema = template?.field_schema ?? issue?.field_schema ?? [];
    const formData = issue?.form_data ?? {};
    const templateConfig = template ?? issue?.template;
    const acknowledgementConfig = templateConfig?.acknowledgement_config ?? defaultAcknowledgementConfig;
    const approvalSignatureConfig = templateConfig?.approval_signature_config ?? defaultApprovalSignatureConfig;
    const documentNumberRule = templateConfig?.document_number_rule ?? defaultDocumentNumberRule;
    setEditor((current) => current && !current.fieldSchema ? { ...current, fieldSchema, originalFieldSchema: fieldSchema, acknowledgementConfig, originalAcknowledgementConfig: acknowledgementConfig, approvalSignatureConfig, originalApprovalSignatureConfig: approvalSignatureConfig, documentNumberRule, originalDocumentNumberRule: documentNumberRule, formData, originalFormData: formData, sourceModule: issue?.source_module ?? 'custom', originalSourceModule: issue?.source_module ?? 'custom', sourceRecordId: issue?.source_record_id ?? '', originalSourceRecordId: issue?.source_record_id ?? '', issued_at: issue?.issued_at ?? null } : current);
  }, [editor, issuesQuery.data, templatesQuery.data]);

  /**
   * Form Studio คือที่เดียวที่แม่แบบถูกแก้ หน้าแบบฟอร์มของ Ticket จึงลิงก์เข้ามาที่แม่แบบใบนั้นตรง ๆ
   * ล้าง query ทิ้งทันทีที่เปิดได้ ไม่งั้นพอผู้ใช้ปิด editor จะถูกดีดกลับเข้าไปใหม่ไม่รู้จบ
   */
  useEffect(() => {
    const templateId = searchParams.get('template');
    const issueId = searchParams.get('issue');
    if (!templateId && !issueId) return;
    const template = templateId ? templatesQuery.data?.find((item) => item.id === templateId) : undefined;
    const issue = issueId ? issuesQuery.data?.find((item) => item.id === issueId) : undefined;
    if (!template && !issue) return;
    if (template) {
      setTab('templates');
      openTemplate(template);
    } else if (issue) {
      setTab('issues');
      openIssue(issue);
    }
    setSearchParams({}, { replace: true });
  }, [issuesQuery.data, openIssue, openTemplate, searchParams, setSearchParams, templatesQuery.data]);

  const createTemplate = useMutation({
    mutationFn: () => apiFetch<FormTemplate>('/api/v1/forms/templates', { method: 'POST', body: JSON.stringify({ ...newTemplate, moduleKey: newTemplate.moduleKey || null }) }),
    onSuccess: (template) => {
      void queryClient.invalidateQueries({ queryKey: ['form-templates'] });
      setShowNewTemplate(false);
      openTemplate(template);
    },
  });
  const importGoogleDoc = useMutation({
    mutationFn: () => apiFetch<FormTemplate>('/api/v1/forms/templates/import-google-doc', { method: 'POST', body: JSON.stringify({ ...googleDocImport, name: googleDocImport.name || undefined, description: googleDocImport.description || undefined, moduleKey: googleDocImport.moduleKey || null }) }),
    onSuccess: (template) => {
      void queryClient.invalidateQueries({ queryKey: ['form-templates'] });
      setShowImportGoogleDoc(false);
      setGoogleDocImport({ source: '', name: '', description: '', category: 'IT Support', moduleKey: '' });
      setTab('templates');
      openTemplate(template);
    },
  });
  const createIssue = useMutation({
    mutationFn: () => apiFetch<IssueForm>('/api/v1/forms/issues', { method: 'POST', body: JSON.stringify({ title: newIssue.title, templateId: newIssue.templateId, ticketId: newIssue.ticketId || null, sourceModule: newIssue.sourceModule, sourceRecordId: newIssue.sourceRecordId || newIssue.ticketId || null }) }),
    onSuccess: (issue) => {
      void queryClient.invalidateQueries({ queryKey: ['issue-forms'] });
      setShowNewIssue(false);
      openIssue(issue);
    },
  });
  const saveEditor = useMutation({
    mutationFn: async () => {
      if (!editor) throw new Error('ไม่ได้เลือกแบบฟอร์ม');
      const draft = structuredClone(editor);
      await (editor.kind === 'template'
        ? apiFetch<FormTemplate>(`/api/v1/forms/templates/${editor.id}`, { method: 'PATCH', body: JSON.stringify({ name: editor.title, description: editor.description, category: editor.category, contentHtml: editor.html, fieldSchema: editor.fieldSchema ?? [], acknowledgementConfig: editor.acknowledgementConfig ?? defaultAcknowledgementConfig, approvalSignatureConfig: editor.approvalSignatureConfig ?? defaultApprovalSignatureConfig, documentNumberRule: editor.documentNumberRule ?? defaultDocumentNumberRule, moduleKey: editor.moduleKey || null, pageSettings: editor.pageSettings ?? {} }) })
        : apiFetch<IssueForm>(`/api/v1/forms/issues/${editor.id}`, { method: 'PATCH', body: JSON.stringify({ title: editor.title, contentHtml: editor.html, formData: editor.formData ?? {}, sourceModule: editor.sourceModule ?? 'custom', sourceRecordId: editor.sourceRecordId || null }) }));
      return draft;
    },
    onSuccess: (draft) => {
      void queryClient.invalidateQueries({ queryKey: editor?.kind === 'template' ? ['form-templates'] : ['issue-forms'] });
      setEditor((current) => current ? markDraftSaved(current, draft) : current);
    },
  });
  const history = useQuery({
    queryKey: ['form-versions', editor?.id, editor?.code],
    enabled: editor?.kind === 'template' && templateTab === 'history',
    queryFn: () => apiFetch<Array<Pick<FormTemplate, 'name' | 'description' | 'content_html' | 'page_settings' | 'field_schema' | 'acknowledgement_config' | 'approval_signature_config' | 'document_number_rule'> & { version: number; change_note: string }>>(
      '/api/v1/forms/templates/' + editor?.id + '/versions'),
  });
  const publishedPreview = useMutation({
    mutationFn: (id: string) => fetchDocument<TicketPreview>('/api/v1/tickets/intake-template/preview?templateId=' + encodeURIComponent(id)),
  });
  const publishTemplate = useMutation({
    mutationFn: async () => {
      if (!editor || editor.kind !== 'template') throw new Error('ไม่ได้เลือก Template');
      const draft = structuredClone(editor);
      if (JSON.stringify(editor.pageSettings ?? {}) !== JSON.stringify(editor.originalPageSettings ?? {}) || editor.html !== editor.originalHtml || editor.title !== editor.originalTitle || editor.description !== editor.originalDescription || editor.category !== editor.originalCategory || editor.moduleKey !== editor.originalModuleKey || JSON.stringify(editor.fieldSchema ?? []) !== JSON.stringify(editor.originalFieldSchema ?? []) || JSON.stringify(editor.acknowledgementConfig ?? defaultAcknowledgementConfig) !== JSON.stringify(editor.originalAcknowledgementConfig ?? defaultAcknowledgementConfig) || JSON.stringify(editor.approvalSignatureConfig ?? defaultApprovalSignatureConfig) !== JSON.stringify(editor.originalApprovalSignatureConfig ?? defaultApprovalSignatureConfig) || JSON.stringify(editor.documentNumberRule ?? defaultDocumentNumberRule) !== JSON.stringify(editor.originalDocumentNumberRule ?? defaultDocumentNumberRule)) {
        await apiFetch<FormTemplate>(`/api/v1/forms/templates/${editor.id}`, { method: 'PATCH', body: JSON.stringify({ name: editor.title, description: editor.description, category: editor.category, contentHtml: editor.html, fieldSchema: editor.fieldSchema ?? [], acknowledgementConfig: editor.acknowledgementConfig ?? defaultAcknowledgementConfig, approvalSignatureConfig: editor.approvalSignatureConfig ?? defaultApprovalSignatureConfig, documentNumberRule: editor.documentNumberRule ?? defaultDocumentNumberRule, moduleKey: editor.moduleKey || null, pageSettings: editor.pageSettings ?? {} }) });
      }
      const template = await apiFetch<FormTemplate>(`/api/v1/forms/templates/${editor.id}/publish`, { method: 'POST', body: JSON.stringify({ changeNote: 'เผยแพร่จาก Form Studio' }) });
      return { template, draft };
    },
    onSuccess: ({ template, draft }) => {
      void queryClient.invalidateQueries({ queryKey: ['form-templates'] });
      setEditor((current) => current && current.id === draft.id ? { ...markDraftSaved(current, draft), code: `${template.template_code} · v${template.current_version}` } : current);
    },
  });
  const sendVendor = useMutation({
    mutationFn: () => apiFetch<{ issue: IssueForm; vendorLink: string; vendor: { name: string; email: string | null } }>(`/api/v1/forms/issues/${editor?.id}/send-vendor`, { method: 'POST', body: JSON.stringify(vendorSend) }),
    onSuccess: ({ issue, vendorLink, vendor }) => {
      void queryClient.invalidateQueries({ queryKey: ['issue-forms'] });
      setEditor((current) => current ? { ...current, status: issue.status } : current);
      setShowSendVendor(false);
      setShareResult({ link: `${window.location.origin}${vendorLink}`, email: vendor.email, vendorName: vendor.name });
    },
  });
  const closeIssue = useMutation({
    mutationFn: () => apiFetch<IssueForm>(`/api/v1/forms/issues/${editor?.id}/close`, { method: 'POST' }),
    onSuccess: (issue) => {
      void queryClient.invalidateQueries({ queryKey: ['issue-forms'] });
      setEditor((current) => current ? { ...current, status: issue.status } : current);
    },
  });

  const compareTemplate = useMutation({
    mutationFn: async () => {
      if (!editor || editor.kind !== 'template') throw new Error('เลือก Template ก่อน');
      const version = Number((editor.code.match(/v(\d+)$/) ?? [])[1] ?? 1);
      if (version < 2) throw new Error('Template นี้มีเพียงเวอร์ชันเดียว');
      return apiFetch<{ from: { version: number; content_html: string }; to: { version: number; content_html: string }; changed: Record<string, boolean> }>(`/api/v1/forms/templates/${editor.id}/compare?from=${version - 1}&to=${version}`);
    },
    onSuccess: (result) => setCompareResult(result),
  });
  const issueAndExport = useMutation({
    mutationFn: async () => {
      if (!editor || editor.kind !== 'issue') throw new Error('เลือกแบบฟอร์มงานก่อน');
      if (!editor.title.trim()) throw new Error('กรุณาระบุชื่อเรื่องก่อนออกเอกสาร');
      const missingFields = (editor.fieldSchema ?? []).filter((field) => field.required && isFormFieldVisible(field, editor.formData ?? {}) && isFormValueMissing(field, editor.formData?.[field.key]));
      if (missingFields.length) throw new Error(`กรุณากรอกข้อมูล: ${missingFields.map((field) => field.label).join(', ')}`);
      if (isDirty) await saveEditor.mutateAsync();
      // Complete a real render before requesting an immutable issue. HTML uses the original server flow.
      let headers: HeadersInit | undefined = documentHeaders;
      try {
        await fetchDocument('/api/v1/forms/issues/' + editor.id + '/preview/pdf', { method: 'POST' }, { silent: true });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== 'FORM_PDF_LAYOUT_REQUIRED') throw error;
        headers = undefined;
      }
      const issued = await apiFetch<{ issued_at?: string }>('/api/v1/forms/issues/' + editor.id + '/issue', { method: 'POST', headers });
      setEditor((current) => current ? { ...current, issued_at: issued.issued_at ?? new Date().toISOString() } : current);
      return fetchDocument(`/api/v1/forms/issues/${editor.id}/exports/pdf`, { method: 'POST' });
    },
    onSuccess: (result) => { downloadPdfBase64(result.pdfBase64, result.filename); },
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ['issue-forms'] }); },
  });
  const exportPdf = useMutation({
    mutationFn: () => {
      if (!editor || editor.kind !== 'issue') throw new Error('เลือกแบบฟอร์มงานก่อน');
      return fetchDocument(`/api/v1/forms/issues/${editor.id}/exports/pdf`, { method: 'POST' });
    },
    onSuccess: (result) => downloadPdfBase64(result.pdfBase64, result.filename),
  });
  const isDirty = editor ? JSON.stringify(editor.pageSettings ?? {}) !== JSON.stringify(editor.originalPageSettings ?? {}) || editor.html !== editor.originalHtml || editor.title !== editor.originalTitle || editor.description !== editor.originalDescription || editor.category !== editor.originalCategory || editor.moduleKey !== editor.originalModuleKey || JSON.stringify(editor.fieldSchema ?? []) !== JSON.stringify(editor.originalFieldSchema ?? []) || JSON.stringify(editor.acknowledgementConfig) !== JSON.stringify(editor.originalAcknowledgementConfig) || JSON.stringify(editor.approvalSignatureConfig) !== JSON.stringify(editor.originalApprovalSignatureConfig) || JSON.stringify(editor.documentNumberRule) !== JSON.stringify(editor.originalDocumentNumberRule) || JSON.stringify(editor.formData ?? {}) !== JSON.stringify(editor.originalFormData ?? {}) || editor.sourceModule !== editor.originalSourceModule || editor.sourceRecordId !== editor.originalSourceRecordId : false;
  const [confirmClose, setConfirmClose] = useState(false);
  const blocker = useBlocker(({ currentLocation, nextLocation }) => isDirty && (currentLocation.pathname !== nextLocation.pathname || currentLocation.search !== nextLocation.search || currentLocation.hash !== nextLocation.hash));
  useEffect(() => {
    if (!isDirty) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [isDirty]);
  const cancelExit = () => { setConfirmClose(false); if (blocker.state === 'blocked') blocker.reset(); };
  const completeExit = () => { setConfirmClose(false); if (blocker.state === 'blocked') blocker.proceed(); else setEditor(undefined); };
  const saveAndExit = async () => {
    try { await saveEditor.mutateAsync(); completeExit(); }
    catch { /* Keep the editor and show the save error in the dialog. */ }
  };
  const loading = templatesQuery.isLoading || issuesQuery.isLoading || referencesQuery.isLoading;
  const vendorReplyCount = (issuesQuery.data ?? []).filter((item) => item.status === 'Vendor Replied').length;
  const waitingVendorCount = (issuesQuery.data ?? []).filter((item) => item.status === 'Sent to Vendor').length;

  if (editor) {
    return <div className="space-y-3" data-testid="form-studio-editor">
      {!canManage && <MissingPermissionNotice action="แก้ไขแบบฟอร์ม" permission="form.manage" />}
      {(confirmClose || blocker.state === 'blocked') && <Modal title="มีการแก้ไขที่ยังไม่บันทึก" onClose={cancelExit} closeDisabled={saveEditor.isPending} size="sm" footer={<><Button variant="ghost" disabled={saveEditor.isPending} onClick={cancelExit}>อยู่ต่อ</Button><Button variant="outline" disabled={saveEditor.isPending} onClick={completeExit}>ทิ้งการแก้ไข</Button><Button isLoading={saveEditor.isPending} disabled={!canManage || !editor.title.trim()} onClick={() => void saveAndExit()}>บันทึกและออก</Button></>}><div className="px-5 py-4 text-sm">ต้องการบันทึกการเปลี่ยนแปลงก่อนออกหรือไม่{saveEditor.isError && <p role="alert" className="mt-2 text-red-600">{saveEditor.error.message}</p>}</div></Modal>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Badge variant={isDirty ? 'warning' : editor.issued_at ? 'success' : 'secondary'}>{isDirty ? 'ยังไม่บันทึก' : editor.issued_at ? 'ออกเอกสารแล้ว' : 'ฉบับร่าง'}</Badge>
        {editor.kind === 'template' && templateTab === 'history' && <Button size="sm" variant="outline" isLoading={compareTemplate.isPending} onClick={() => compareTemplate.mutate()}><GitCompareArrows className="h-4 w-4" />Compare Version</Button>}
        {editor.kind === 'issue' && canManage && canExport && <Button size="sm" variant="secondary" isLoading={issueAndExport.isPending} disabled={Boolean(editor.issued_at) || saveEditor.isPending} onClick={() => issueAndExport.mutate()}><FileDown className="h-4 w-4" />ออกเอกสารและ Export PDF</Button>}
        {editor.kind === 'issue' && canExport && Boolean(editor.issued_at) && <Button size="sm" variant="outline" isLoading={exportPdf.isPending} onClick={() => exportPdf.mutate()}><FileDown className="h-4 w-4" />Export PDF</Button>}
      </div>
      {issueAndExport.isError && <p role="alert" className="text-sm text-red-600">{issueAndExport.error.message}</p>}
      {saveEditor.isError && !confirmClose && blocker.state !== 'blocked' && !issueAndExport.isError && <p role="alert" className="text-sm text-red-600">{saveEditor.error.message}</p>}
      {publishTemplate.isError && <p role="alert" className="text-sm text-red-600">{publishTemplate.error.message}</p>}
      {exportPdf.isError && <p role="alert" className="text-sm text-red-600">{exportPdf.error.message}</p>}
      {compareResult && <VersionCompareModal result={compareResult} onClose={() => setCompareResult(undefined)} />}
      <div data-ui="card" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-surface px-4 py-3 shadow-sm dark:border-hairline dark:bg-surface">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" aria-label="กลับไปหน้ารายการ" className="rounded-lg p-2 text-ink-secondary hover:bg-surface-header dark:hover:bg-slate-700" disabled={issueAndExport.isPending || saveEditor.isPending} onClick={() => isDirty ? setConfirmClose(true) : setEditor(undefined)}><X className="h-5 w-5" /></button>
          <div className="min-w-0">
            <input aria-label="ชื่อเอกสาร" value={editor.title} disabled={!canManage || Boolean(editor.issued_at) || issueAndExport.isPending || saveEditor.isPending} onChange={(event) => setEditor({ ...editor, title: event.target.value })} className="w-full min-w-0 border-0 bg-transparent text-lg font-extrabold text-ink outline-none disabled:opacity-100 dark:text-white" />
            <p className="text-xs text-ink-secondary">{editor.code}{editor.kind === 'issue' && editor.status ? ` · ${statusLabel[editor.status]}` : ''}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {editor.kind === 'issue' && editor.status === 'Vendor Replied' && <Badge variant="info"><CheckCircle2 className="h-3.5 w-3.5" />มีคำตอบจาก Vendor</Badge>}
          {canManage && <Button size="sm" variant="outline" isLoading={saveEditor.isPending} disabled={issueAndExport.isPending || Boolean(editor.issued_at) || !isDirty || !editor.title.trim()} onClick={() => saveEditor.mutate()}><Save className="h-4 w-4" />บันทึก</Button>}
          {editor.kind === 'template' && canManage && <Button size="sm" isLoading={publishTemplate.isPending} disabled={saveEditor.isPending || (templateTab === 'layout' && !editor.pageSettings?.pdfmeTemplate)} onClick={() => publishTemplate.mutate()}><FileCheck2 className="h-4 w-4" />เผยแพร่เวอร์ชัน</Button>}
          {editor.kind === 'issue' && canExport && <Button size="sm" variant="outline" disabled={saveEditor.isPending || issueAndExport.isPending} onClick={() => setShowPdfPreview(true)}>ดูเอกสาร PDF</Button>}
          {editor.kind === 'issue' && canSendVendor && !['Closed', 'Cancelled'].includes(editor.status ?? '') && <Button size="sm" onClick={() => setShowSendVendor(true)}><Send className="h-4 w-4" />ส่งให้ Vendor</Button>}
          {editor.kind === 'issue' && canClose && editor.status === 'Vendor Replied' && <Button size="sm" variant="secondary" isLoading={closeIssue.isPending} onClick={() => closeIssue.mutate()}><CheckCircle2 className="h-4 w-4" />ตรวจรับและปิดงาน</Button>}
        </div>
      </div>
      {editor.kind === 'issue' && showPdfPreview && <Suspense fallback={<p role="status">กำลังโหลดเอกสาร PDF…</p>}><PdfDocumentPreview title={`เอกสาร PDF · ${editor.title}`} onClose={() => setShowPdfPreview(false)} load={async () => {
        if (isDirty) await saveEditor.mutateAsync();
        return fetchDocument(`/api/v1/forms/issues/${editor.id}/preview/pdf`, { method: 'POST' }, { silent: true });
      }} /></Suspense>}

      {editor.kind === 'template' && <div data-ui="card" className="grid gap-3 rounded-xl border border-hairline bg-surface p-3 md:grid-cols-3 dark:border-hairline dark:bg-surface"><label className="text-xs font-semibold">คำอธิบาย<input value={editor.description} disabled={!canManage} onChange={(event) => setEditor({ ...editor, description: event.target.value })} className={fieldClass} /></label><label className="text-xs font-semibold">หมวดหมู่<input value={editor.category} disabled={!canManage} onChange={(event) => setEditor({ ...editor, category: event.target.value })} className={fieldClass} /></label><label className="text-xs font-semibold">ใช้เป็นแบบฟอร์มของโมดูล<select value={editor.moduleKey} disabled={!canManage} onChange={(event) => setEditor({ ...editor, moduleKey: event.target.value as FormModuleKey | '' })} className={fieldClass}><option value="">— Template กลาง / ยังไม่ผูกโมดูล —</option>{FORM_MODULES.map((module) => <option key={module.key} value={module.key}>{module.label}</option>)}</select></label></div>}
      {editor.kind === 'template' && <div className="flex flex-wrap gap-2" aria-label="ส่วนของแม่แบบ">
        {([['fields', 'ช่องข้อมูล'], ['layout', 'รูปแบบพิมพ์'], ['governance', 'การตรวจรับและเลขเอกสาร'], ['history', 'ประวัติเวอร์ชัน']] as const).map(([value, label]) => <Button key={value} size="sm" variant={templateTab === value ? 'primary' : 'outline'} aria-pressed={templateTab === value} onClick={() => setTemplateTab(value)}>{label}</Button>)}
      </div>}
      {editor.kind === 'template' && templateTab === 'history' && <Card><CardHeader>ประวัติเวอร์ชัน</CardHeader><CardBody>
        <p className="mb-3 text-sm">เลือกเวอร์ชันเพื่อคืนค่าเป็นฉบับร่าง ตรวจสอบก่อนเผยแพร่เป็นเวอร์ชันใหม่ เอกสารเดิมจะไม่เปลี่ยน</p>
        {history.isLoading && <p role="status">กำลังโหลดประวัติ…</p>}
        {history.isError && <p role="alert">โหลดประวัติไม่สำเร็จ</p>}
        {isDirty && <p role="status">บันทึกหรือทิ้งการแก้ไขปัจจุบันก่อนคืนค่า</p>}
        {history.data?.map(item => <div key={item.version} className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline py-3">
          <span>รุ่น {item.version} · {item.name} {item.change_note}</span>
          {canManage && <Button variant="outline" disabled={isDirty || saveEditor.isPending || publishTemplate.isPending}
            onClick={() => {
              setEditor({ ...editor, title: item.name, description: item.description ?? '', html: item.content_html,
                fieldSchema: item.field_schema ?? [], pageSettings: item.page_settings ?? {},
                acknowledgementConfig: item.acknowledgement_config ?? defaultAcknowledgementConfig,
                approvalSignatureConfig: item.approval_signature_config ?? defaultApprovalSignatureConfig,
                documentNumberRule: item.document_number_rule ?? defaultDocumentNumberRule });
              setTemplateTab('fields');
            }}>คืนค่ารุ่น {item.version} เป็นร่าง</Button>}
        </div>)}
      </CardBody></Card>}
      {editor.kind === 'template' && templateTab === 'governance' && <TemplateGovernancePanel acknowledgementConfig={editor.acknowledgementConfig ?? defaultAcknowledgementConfig} approvalSignatureConfig={editor.approvalSignatureConfig ?? defaultApprovalSignatureConfig} documentNumberRule={editor.documentNumberRule ?? defaultDocumentNumberRule} readOnly={!canManage} onChange={({ acknowledgementConfig, approvalSignatureConfig, documentNumberRule }) => setEditor((current) => current ? { ...current, acknowledgementConfig, approvalSignatureConfig, documentNumberRule } : current)} />}
      {editor.kind === 'template' && editor.moduleKey === 'ticket' && <>
        <Button type="button" variant="outline" isLoading={publishedPreview.isPending} onClick={() => publishedPreview.mutate(editor.id)}>ดูตัวอย่าง Ticket ฉบับเผยแพร่</Button>
        {publishedPreview.variables === editor.id && publishedPreview.data && <IntakePreview data={publishedPreview.data} title="Ticket ฉบับเผยแพร่ · ข้อมูลตัวอย่าง" onClose={publishedPreview.reset} />}
      </>}
      {editor.kind === 'template' && editor.moduleKey === 'ticket' && templateTab === 'fields' &&
        <p className="rounded-lg bg-primary-50 p-3 text-sm text-primary-900 dark:bg-primary-950 dark:text-primary-100">
          เพิ่มช่องให้ผู้แจ้งกรอกโดยตั้งชื่อขึ้นต้นด้วย request_ เช่น request_room แล้วใส่ {'{{request_room}}'} ในเอกสาร
          รองรับข้อความ ข้อความหลายบรรทัด ตัวเลข วันที่ ตัวเลือก และช่องทำเครื่องหมาย
        </p>}
      {editor.kind === 'template' && editor.moduleKey === 'ticket' && templateTab === 'layout' &&
        <p className="rounded-lg bg-primary-50 p-3 text-sm text-primary-900 dark:bg-primary-950 dark:text-primary-100">
          รูปแบบในหน้านี้เป็นฉบับแก้ไข กดเผยแพร่เวอร์ชันเพื่อใช้กับ Ticket ใหม่ เอกสารที่ออกแล้วจะใช้เวอร์ชันเดิม
        </p>}
      {editor.kind === 'template' && templateTab === 'layout' && <div ref={(node) => { if (node) node.inert = saveEditor.isPending || publishTemplate.isPending; }}><Suspense fallback={<p role="status">กำลังโหลด pdfme…</p>}><PdfmeTemplateEditor
        ticketNo={editor.title} html={editor.html}
        key={`${editor.id}-${canManage ? 'edit' : 'view'}`} inline readOnly={!canManage} paperSettings={editor.pageSettings}
        initialTemplate={editor.pageSettings?.pdfmeTemplate ?? undefined}
        fieldNames={[...FORM_PDF_SIGNATURE_FIELDS, ...(FORM_PDF_FIELDS[editor.moduleKey] ?? []), ...(editor.fieldSchema ?? []).map((field) => field.key)]}
        fieldTypes={{ ...Object.fromEntries(['org_logo', 'requester_signature', 'it_signature', 'vendor_signature', 'signature_requester', 'signature_it_owner', 'signature_approver', 'signature_vendor'].map((key) => [key, 'image'])), ...Object.fromEntries((editor.fieldSchema ?? []).map((field) => [field.key, field.type])) }}
        fieldOptions={Object.fromEntries((editor.fieldSchema ?? []).map((field) => [field.key, field.options ?? []]))}
        values={{ ...Object.fromEntries((editor.fieldSchema ?? []).map((field) => [field.key, field.type === 'image' ? '' : field.type === 'checkbox' ? true : field.type === 'table' ? [(field.options?.length ? field.options : ['Item', 'Quantity', 'Note']).map((column) => column)] : field.label])), document_no: 'FORM-SAMPLE-001', title: 'ตัวอย่างรายการสำหรับทดสอบ' }}
        onChange={(pdfmeTemplate) => setEditor((current) => current ? { ...current, pageSettings: { ...current.pageSettings, pdfmeTemplate } } : current)}
        onSave={async () => { await saveEditor.mutateAsync(); }}
      /></Suspense></div>}
      <div className={editor.kind === 'issue' && editor.vendorResponse?.submittedAt ? 'grid gap-3 xl:grid-cols-[minmax(0,1fr)_340px]' : ''}>
        {editor.kind === 'template' && templateTab === 'fields' && <FieldSchemaBuilder value={editor.fieldSchema ?? []} onChange={(fieldSchema) => setEditor((current) => current ? { ...current, fieldSchema } : current)} readOnly={!canManage} />}
        {editor.kind === 'issue' && <StructuredFieldPanel schema={editor.fieldSchema ?? []} values={editor.formData ?? {}} onChange={(formData) => setEditor((current) => current ? { ...current, formData } : current)} readOnly={issueAndExport.isPending || saveEditor.isPending || !canManage || editor.status === 'Closed' || Boolean(editor.issued_at)} />}
        {editor.kind === 'issue' && <GenericLinkPanel module={editor.sourceModule ?? 'custom'} recordId={editor.sourceRecordId ?? ''} sources={referencesQuery.data?.sources} onChange={(sourceModule, sourceRecordId) => setEditor((current) => current ? { ...current, sourceModule, sourceRecordId } : current)} readOnly={issueAndExport.isPending || saveEditor.isPending || !canManage || Boolean(editor.issued_at)} />}
        {editor.kind === 'issue' && <WordLikeEditor value={editor.html} onChange={(html) => setEditor((current) => current ? { ...current, html } : current)} fileName={`${editor.code}-${editor.title}`} readOnly={issueAndExport.isPending || saveEditor.isPending || !canManage || editor.status === 'Closed' || Boolean(editor.issued_at)} />}
        {editor.kind === 'issue' && editor.vendorResponse?.submittedAt && <VendorResponsePanel response={editor.vendorResponse} />}
      </div>
      {editor.kind === 'issue' && <FormEvidencePanel issueId={editor.id} issuedAt={editor.issued_at} canManage={canManage} onSaved={() => void queryClient.invalidateQueries({ queryKey: ['issue-forms'] })} />}
      {showSendVendor && <FormModal title="ส่งแบบฟอร์มให้ Vendor" description="ระบบจะสร้างลิงก์เฉพาะงานและกำหนดวันหมดอายุ" onClose={() => setShowSendVendor(false)} footer={<><Button variant="ghost" onClick={() => setShowSendVendor(false)}>ยกเลิก</Button><Button isLoading={sendVendor.isPending} disabled={!vendorSend.vendorId} onClick={() => sendVendor.mutate()}><Share2 className="h-4 w-4" />สร้างลิงก์ส่งต่อ</Button></>}>
        <div className="grid gap-4 md:grid-cols-2"><label className="text-sm font-semibold md:col-span-2">Vendor<select value={vendorSend.vendorId} onChange={(event) => setVendorSend({ ...vendorSend, vendorId: event.target.value })} className={fieldClass}><option value="">— เลือก Vendor —</option>{referencesQuery.data?.vendors.map((vendor) => <option key={vendor.id} value={vendor.id}>{vendor.vendor_code} · {vendor.name}{vendor.email ? ` · ${vendor.email}` : ''}</option>)}</select></label><label className="text-sm font-semibold">กำหนดตอบกลับ<input type="date" value={vendorSend.dueDate} onChange={(event) => setVendorSend({ ...vendorSend, dueDate: event.target.value })} className={fieldClass} /></label><label className="text-sm font-semibold">ลิงก์หมดอายุภายใน (วัน)<input type="number" min={1} max={60} value={vendorSend.expiresInDays} onChange={(event) => setVendorSend({ ...vendorSend, expiresInDays: Number(event.target.value) })} className={fieldClass} /></label></div>
      </FormModal>}
      {shareResult && <ShareLinkModal result={shareResult} subject={`แบบฟอร์มประเมินงาน ${editor.code}`} onClose={() => setShareResult(undefined)} />}
    </div>;
  }

  return <div className="space-y-5" data-testid="form-studio-page">
    {!canManage && <MissingPermissionNotice action="แก้ไขแบบฟอร์ม" permission="form.manage" />}
    <div className="flex flex-wrap items-start justify-between gap-3"><PageTitle eyebrow="บริการและกระบวนการ IT / แบบฟอร์มงาน" title="Form Studio" description="จัดการแบบฟอร์มหลักตามประเภทงาน เลือกโมดูลให้ระบบนำไปใช้กับรายการใหม่อัตโนมัติ พร้อมดาวน์โหลด Word" />{canManage && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setShowImportGoogleDoc(true)}><ExternalLink className="h-4 w-4" />นำเข้า Google Docs</Button><Button variant="outline" onClick={() => setShowNewTemplate(true)}><FilePlus2 className="h-4 w-4" />สร้างแบบฟอร์มหลัก</Button><Button onClick={() => setShowNewIssue(true)}><Plus className="h-4 w-4" />สร้างแบบฟอร์มงาน</Button></div>}</div>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><StatCard icon={<Library className="h-5 w-5" />} label="แม่แบบทั้งหมด" value={templatesQuery.data?.length ?? 0} /><StatCard icon={<FileText className="h-5 w-5" />} label="แบบฟอร์มงานทั้งหมด" value={issuesQuery.data?.length ?? 0} tone="gray" /><StatCard icon={<Clock3 className="h-5 w-5" />} label="รอ Vendor ตอบ" value={waitingVendorCount} tone="amber" /><StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="Vendor ตอบแล้ว" value={vendorReplyCount} tone="teal" /></div>
    <Card><CardBody className="flex flex-wrap items-center gap-3"><label className="text-sm">ขอบเขต<select aria-label="ขอบเขตแบบฟอร์ม" value={scope} onChange={(event) => setScope(event.target.value as FormModuleKey | 'all')} className={fieldClass}><option value="all">ทุกโมดูล</option>{FORM_MODULES.map((module) => <option key={module.key} value={module.key}>{module.label}</option>)}</select></label>{tab === 'issues' && <label className="text-sm">สถานะเอกสาร<select aria-label="สถานะเอกสาร" value={issueStatus} onChange={(event) => setIssueStatus(event.target.value)} className={fieldClass}><option value="">ทุกสถานะ</option>{Object.entries(statusLabel).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}<div className="flex flex-wrap rounded-lg bg-surface-header p-1 dark:bg-surface-page"><button type="button" onClick={() => setTab('issues')} className={`rounded-md px-4 py-2 text-sm font-bold ${tab === 'issues' ? 'bg-surface text-primary-700 shadow-sm dark:bg-surface dark:text-primary-200' : 'text-ink-secondary'}`}>แบบฟอร์มงาน</button><button type="button" onClick={() => setTab('templates')} className={`rounded-md px-4 py-2 text-sm font-bold ${tab === 'templates' ? 'bg-surface text-primary-700 shadow-sm dark:bg-surface dark:text-primary-200' : 'text-ink-secondary'}`}>แบบฟอร์มหลัก</button></div><label className="relative ml-auto min-w-0 w-full md:flex-1 md:max-w-md"><Search className="absolute left-3 top-3 h-4 w-4 text-ink-muted" /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ค้นหาชื่อ เลขที่ Ticket หรือ Vendor..." className={`${fieldClass} mt-0 pl-9`} /></label></CardBody></Card>
    {loading ? <Card><CardBody className="py-16 text-center text-sm text-ink-secondary">กำลังโหลด Form Studio...</CardBody></Card> : tab === 'templates' ? <TemplateLibrary templates={filteredTemplates} canManage={canManage} onOpen={openTemplate} /> : <IssueLibrary issues={filteredIssues} canManage={canManage} onOpen={openIssue} onOpenTemplate={openTemplateById} />}
    {showNewTemplate && <FormModal title="สร้างแบบฟอร์มหลักใหม่" description="เลือกโมดูลครั้งเดียว แล้วโมดูลนั้นจะใช้แบบฟอร์มนี้อัตโนมัติทุกใบ" size="lg" onClose={() => setShowNewTemplate(false)} footer={<><Button variant="ghost" onClick={() => setShowNewTemplate(false)}>ยกเลิก</Button><Button isLoading={createTemplate.isPending} disabled={!newTemplate.name.trim()} onClick={() => createTemplate.mutate()}><FilePlus2 className="h-4 w-4" />สร้างและเปิด Editor</Button></>}><div className="grid gap-4 md:grid-cols-2"><label className="text-sm font-semibold md:col-span-2">ชื่อแบบฟอร์ม<input value={newTemplate.name} onChange={(event) => setNewTemplate({ ...newTemplate, name: event.target.value })} className={fieldClass} /></label><label className="text-sm font-semibold">หมวดหมู่<input value={newTemplate.category} onChange={(event) => setNewTemplate({ ...newTemplate, category: event.target.value })} className={fieldClass} /></label><label className="text-sm font-semibold">ใช้เป็นแบบฟอร์มของโมดูล<select value={newTemplate.moduleKey} onChange={(event) => setNewTemplate({ ...newTemplate, moduleKey: event.target.value as FormModuleKey | '' })} className={fieldClass}><option value="">— Template กลาง / ยังไม่ผูกโมดูล —</option>{FORM_MODULES.map((module) => <option key={module.key} value={module.key}>{module.label}</option>)}</select></label><label className="text-sm font-semibold md:col-span-2">คำอธิบาย<textarea rows={3} value={newTemplate.description} onChange={(event) => setNewTemplate({ ...newTemplate, description: event.target.value })} className={fieldClass} /></label></div></FormModal>}
    {showNewIssue && <FormModal title="สร้างแบบฟอร์มงาน" description="หากเลือก Ticket ระบบจะใช้แม่แบบและเวอร์ชันที่บันทึกไว้ตอนแจ้งงานก่อนแม่แบบที่เลือก" size="lg" onClose={() => setShowNewIssue(false)} footer={<><Button variant="ghost" onClick={() => setShowNewIssue(false)}>ยกเลิก</Button><Button isLoading={createIssue.isPending} disabled={!newIssue.title.trim() || !newIssue.templateId} onClick={() => createIssue.mutate()}><Plus className="h-4 w-4" />สร้างแบบฟอร์มงาน</Button></>}><div className="grid gap-4"><label className="text-sm font-semibold">ชื่อเรื่อง<input value={newIssue.title} onChange={(event) => setNewIssue({ ...newIssue, title: event.target.value })} className={fieldClass} /></label><label className="text-sm font-semibold">Template<select value={newIssue.templateId} onChange={(event) => setNewIssue({ ...newIssue, templateId: event.target.value })} className={fieldClass}><option value="">— เลือก Template —</option>{templatesQuery.data?.filter((item) => item.status !== 'Archived').map((template) => <option key={template.id} value={template.id}>{template.template_code} · {template.name} · v{template.current_version}</option>)}</select></label><GenericLinkPanel module={newIssue.sourceModule} recordId={newIssue.sourceRecordId} sources={referencesQuery.data?.sources} onChange={(sourceModule, sourceRecordId) => setNewIssue({ ...newIssue, sourceModule, sourceRecordId, templateId: sourceModule !== newIssue.sourceModule || !newIssue.templateId ? templatesQuery.data?.find((item) => item.module_key === sourceModule && item.status !== 'Archived')?.id ?? '' : newIssue.templateId, ticketId: sourceModule === 'ticket' ? sourceRecordId : '' })} /></div></FormModal>}
    {showImportGoogleDoc && <FormModal title="นำเข้า Google Docs" description="วางลิงก์ Google Docs แล้วระบบจะอ่านเนื้อหาเข้ามาเป็น Template โดยไม่ดาวน์โหลดไฟล์ลงเครื่อง" size="lg" onClose={() => setShowImportGoogleDoc(false)} footer={<><Button variant="ghost" onClick={() => setShowImportGoogleDoc(false)}>ยกเลิก</Button><Button isLoading={importGoogleDoc.isPending} disabled={!googleDocImport.source.trim()} onClick={() => importGoogleDoc.mutate()}><ExternalLink className="h-4 w-4" />นำเข้าและเปิด Editor</Button></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <label className="text-sm font-semibold md:col-span-2">ลิงก์ Google Docs หรือรหัสเอกสาร<input value={googleDocImport.source} onChange={(event) => setGoogleDocImport({ ...googleDocImport, source: event.target.value })} placeholder="https://docs.google.com/document/d/..." className={fieldClass} autoFocus /></label>
        <p className="text-xs text-ink-secondary md:col-span-2">เอกสารต้องแชร์ให้บัญชี Service Account ของระบบมีสิทธิ์ Viewer เป็นอย่างน้อย และควรใช้เอกสาร Google Docs ไม่ใช่ไฟล์ Word ที่อัปโหลดไว้</p>
        <label className="text-sm font-semibold">ชื่อ Template (ไม่บังคับ)<input value={googleDocImport.name} onChange={(event) => setGoogleDocImport({ ...googleDocImport, name: event.target.value })} placeholder="ใช้ชื่อเอกสาร Google Docs หากเว้นว่าง" className={fieldClass} /></label>
        <label className="text-sm font-semibold">หมวดหมู่<input value={googleDocImport.category} onChange={(event) => setGoogleDocImport({ ...googleDocImport, category: event.target.value })} className={fieldClass} /></label>
        <label className="text-sm font-semibold">ใช้เป็นแบบฟอร์มของโมดูล<select value={googleDocImport.moduleKey} onChange={(event) => setGoogleDocImport({ ...googleDocImport, moduleKey: event.target.value as FormModuleKey | '' })} className={fieldClass}><option value="">— Template กลาง / ยังไม่ผูกโมดูล —</option>{FORM_MODULES.map((module) => <option key={module.key} value={module.key}>{module.label}</option>)}</select></label>
        <label className="text-sm font-semibold md:col-span-2">คำอธิบาย (ไม่บังคับ)<textarea rows={3} value={googleDocImport.description} onChange={(event) => setGoogleDocImport({ ...googleDocImport, description: event.target.value })} placeholder="ระบุรายละเอียดเพิ่มเติมของ Template" className={fieldClass} /></label>
      </div>
    </FormModal>}
    {shareResult && <ShareLinkModal result={shareResult} subject="แบบฟอร์มประเมินงานจาก Form Studio" onClose={() => setShareResult(undefined)} />}
  </div>;
}

function TemplateLibrary({ templates, canManage, onOpen }: { templates: FormTemplate[]; canManage: boolean; onOpen: (item: FormTemplate) => void }) {
  if (!templates.length) return <Card><EmptyState icon={<Library className="h-10 w-10" />} title="ยังไม่มี Template" description="สร้างแบบฟอร์มใหม่เพื่อเริ่มใช้งาน Form Studio" /></Card>;
  return <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">{templates.map((template) => <Card key={template.id} className="flex flex-col"><CardHeader className="flex items-start justify-between gap-3"><div><p className="text-xs font-bold text-primary-700 dark:text-primary-300">{template.template_code} · v{template.current_version}</p><p className="mt-1 line-clamp-2">{template.name}</p></div><Badge variant={template.status === 'Published' ? 'success' : template.status === 'Archived' ? 'secondary' : 'warning'}>{template.status}</Badge></CardHeader><CardBody className="flex flex-1 flex-col">{template.module_key && <div className="mb-3 rounded-lg bg-primary-50 p-3 text-sm text-primary-800 dark:bg-primary-950 dark:text-primary-200"><p className="font-bold">ใช้เป็นแบบฟอร์มของโมดูล</p><p className="mt-1 text-xs">{FORM_MODULES.find((module) => module.key === template.module_key)?.label ?? template.module_key}</p></div>}{['IT-ERP-ISSUE', 'ASSET-BORROW'].includes(template.template_code) && <div className="mb-3 rounded-lg bg-primary-50 p-3 text-sm text-primary-800 dark:bg-primary-950 dark:text-primary-200"><p className="font-bold">แบบฟอร์มหลัก · {template.template_code === 'IT-ERP-ISSUE' ? 'งานแจ้งซ่อม / Ticket ทั้งหมด' : 'การขอยืมทรัพย์สิน'}</p><p className="mt-1 text-xs">{template.template_code === 'IT-ERP-ISSUE' ? 'เติมข้อมูลจาก Ticket อัตโนมัติ เปิดเอกสารและดาวน์โหลด Word ได้จากแต่ละ Ticket' : 'เติมข้อมูลจากรายการยืม เปิดเอกสารและดาวน์โหลด Word ได้จากหน้ายืม / คืน Asset'}</p></div>}<p className="line-clamp-3 text-sm text-ink-secondary">{template.description || 'ไม่มีคำอธิบาย'}</p><div className="mt-4 flex items-center justify-between text-xs text-ink-muted"><span>{template.category}</span><span>แก้ไข {formatThaiDate(template.updated_at, 'd MMM yyyy HH:mm')}</span></div><Button className="mt-4 w-full" variant={canManage ? 'outline' : 'ghost'} onClick={() => onOpen(template)}>{canManage ? <Edit3 className="h-4 w-4" /> : <FileText className="h-4 w-4" />}{canManage ? 'เปิดใน Editor' : 'ดูแบบฟอร์ม'}</Button><Button className="mt-2 w-full" variant="ghost" onClick={() => exportHtmlAsWord(template.content_html.replace(/{{\s*[a-zA-Z0-9_]+\s*}}/g, '................................'), template.template_code)}><Download className="h-4 w-4" />{template.page_settings?.pdfmeTemplate ? 'ดาวน์โหลดต้นฉบับ Word' : 'ดาวน์โหลดแม่แบบ Word'}</Button>{canManage && !['IT-ERP-ISSUE', 'ASSET-BORROW'].includes(template.template_code) && <RowActions className="mt-2" recordLabel={template.template_code} actions={[{ kind: 'delete', permission: 'form.manage', deleteEndpoint: `/api/v1/record-deletions/form-templates/${template.id}` }]} />}</CardBody></Card>)}</div>;
}

/**
 * ช่อง Template / Ticket ของแต่ละแถว
 *
 * ชื่อ Template เปิดแม่แบบใน Form Studio ส่วนเลข Ticket ลิงก์ไปที่ตัว Ticket และแบบฟอร์มที่พิมพ์ได้
 * ของ Ticket ใบนั้น เดิมทั้งสองอย่างเป็นข้อความเฉย ๆ ผู้ใช้จึงต้องคัดลอกเลขไปค้นเอาเองทุกครั้ง
 */
function IssueLinks({ issue, onOpenTemplate }: { issue: IssueForm; onOpenTemplate: (templateId: string) => void }) {
  const template = issue.template;
  const ticket = issue.ticket;
  const genericSource = issue.source_module && issue.source_module !== 'ticket' && issue.source_record_id ? `${issue.source_module} · ${issue.source_record_id}` : null;
  return <>
    {template
      ? <button type="button" className="text-left font-semibold hover:underline" onClick={() => onOpenTemplate(template.id)}>{template.name}</button>
      : <p>—</p>}
    {ticket
      ? <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          <Link to={`/tickets/${ticket.id}`} className="font-semibold text-primary-700 hover:underline dark:text-primary-300">{ticket.ticket_no} · {ticket.title}</Link>
          <Link to={`/tickets/${ticket.id}/form`} className="inline-flex items-center gap-1 text-ink-secondary hover:underline dark:text-ink-muted" title={`เปิดแบบฟอร์มของ ${ticket.ticket_no}`}><ExternalLink className="h-3 w-3" aria-hidden="true" />แบบฟอร์ม</Link>
        </span>
      : <p className="mt-0.5 text-xs text-ink-muted">{genericSource ? `Generic Link: ${genericSource}` : 'ไม่ผูก Source Record'}</p>}
  </>;
}

function IssueLibrary({ issues, canManage, onOpen, onOpenTemplate }: { issues: IssueForm[]; canManage: boolean; onOpen: (item: IssueForm) => void; onOpenTemplate: (templateId: string) => void }) {
  if (!issues.length) return <Card><EmptyState icon={<FileText className="h-10 w-10" />} title="ยังไม่มีแบบฟอร์มงาน" description="สร้างงานจาก Template แล้วผูก Ticket หรือส่งต่อ Vendor ได้ทันที" /></Card>;
  return <Card><div className="overflow-x-auto"><DataTable toolbar={false} pagination={false} containerClassName="rounded-none border-0 shadow-none" className="w-full min-w-[920px] text-left text-sm"><thead className="bg-surface-header text-xs uppercase text-ink-secondary dark:bg-surface-page/50"><tr><th className="px-4 py-3">เลขที่ / ชื่อเรื่อง</th><th className="px-4 py-3">Template / Ticket</th><th className="px-4 py-3">Vendor</th><th className="px-4 py-3">สถานะ</th><th className="px-4 py-3">อัปเดต</th><th className="px-4 py-3" /></tr></thead><tbody className="divide-y divide-slate-100 dark:divide-slate-700">{issues.map((issue) => <tr key={issue.id} className="hover:bg-surface-header dark:hover:bg-slate-700/30"><td className="px-4 py-3"><p className="font-bold text-ink dark:text-ink">{issue.form_no}</p><p className="max-w-sm truncate text-ink-secondary">{issue.title}</p></td><td className="px-4 py-3"><IssueLinks issue={issue} onOpenTemplate={onOpenTemplate} /></td><td className="px-4 py-3">{issue.vendor?.name ?? '—'}</td><td className="px-4 py-3"><Badge variant={statusVariant(issue.status)}>{statusLabel[issue.status]}</Badge></td><td className="px-4 py-3 text-xs text-ink-secondary">{formatThaiDate(issue.updated_at, 'd MMM yyyy HH:mm')}</td><td className="px-4 py-3 text-right"><RowActions recordLabel={issue.form_no} actions={[{ kind: 'edit', label: 'เปิด', onClick: () => onOpen(issue) }, { kind: 'delete', permission: 'form.manage', hidden: !canManage, deleteEndpoint: `/api/v1/record-deletions/issue-forms/${issue.id}` }]} /></td></tr>)}</tbody></DataTable></div></Card>;
}

function VendorResponsePanel({ response }: { response: IssueForm['vendor_response'] }) {
  return <Card className="h-fit xl:sticky xl:top-3"><CardHeader className="flex items-center gap-2"><History className="h-4 w-4 text-primary-600" />คำตอบจาก Vendor</CardHeader><CardBody className="space-y-4 text-sm"><div><p className="text-xs font-bold text-ink-secondary">ผู้ประเมิน</p><p>{response.assessorName ?? '—'}</p><p className="text-xs text-ink-muted">{response.submittedAt ? formatThaiDate(response.submittedAt, 'd MMM yyyy HH:mm') : ''}</p></div><div className="grid grid-cols-2 gap-2"><div><p className="text-xs font-bold text-ink-secondary">SLA</p><p>{response.slaCategory ?? '—'}</p></div><div><p className="text-xs font-bold text-ink-secondary">กำหนดเสร็จ</p><p>{response.targetCompletionDate || '—'}</p></div></div><div><p className="text-xs font-bold text-ink-secondary">Root Cause</p><p className="whitespace-pre-wrap">{response.rootCause ?? '—'}</p></div><div><p className="text-xs font-bold text-ink-secondary">วิธีแก้ไข</p><p className="whitespace-pre-wrap">{response.resolution ?? '—'}</p></div>{response.prevention && <div><p className="text-xs font-bold text-ink-secondary">การป้องกันเกิดซ้ำ</p><p className="whitespace-pre-wrap">{response.prevention}</p></div>}<div className="rounded-lg bg-surface-header p-3 dark:bg-surface-page"><p className="font-bold">Manday / Credit</p><p className="mt-1 text-xs text-ink-secondary">{response.creditType === 'manday' ? `ใช้ ${response.mandayUsed ?? 0} Manday · คงเหลือ ${response.creditBalanceAfter ?? '—'}` : 'ไม่ใช้ Credit / อยู่ในประกัน'}</p></div></CardBody></Card>;
}

function ShareLinkModal({ result, subject, onClose }: { result: { link: string; email: string | null; vendorName: string }; subject: string; onClose: () => void }) {
  return <Modal title="ลิงก์ Vendor พร้อมส่ง" description={`${result.vendorName}${result.email ? ` · ${result.email}` : ''}`} contentPadding="default" onClose={onClose} footer={<Button onClick={onClose}>เสร็จสิ้น</Button>}><div className="space-y-4"><div className="rounded-lg border border-primary-200 bg-primary-50 p-3 text-sm text-primary-900 dark:border-primary-800 dark:bg-primary-950/40 dark:text-primary-100"><p className="font-bold">ลิงก์นี้เข้าถึงเฉพาะแบบฟอร์มงานนี้</p><p className="mt-1 break-all font-mono text-xs">{result.link}</p></div><div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => void navigator.clipboard.writeText(result.link)}><Copy className="h-4 w-4" />คัดลอกลิงก์</Button>{result.email && <a href={`mailto:${result.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`กรุณาประเมินและตอบกลับผ่านลิงก์นี้\n${result.link}`)}`} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-hairline-control px-4 text-sm font-semibold text-primary-700"><ExternalLink className="h-4 w-4" />เปิดอีเมล</a>}</div></div></Modal>;
}

function VersionCompareModal({ result, onClose }: { result: { from: { version: number; content_html: string }; to: { version: number; content_html: string }; changed: Record<string, boolean> }; onClose: () => void }) {
  return <Modal title="Compare Version" description={`v${result.from.version} → v${result.to.version}`} onClose={onClose} footer={<Button onClick={onClose}>ปิด</Button>}><div className="space-y-3 text-sm"><p className="rounded-lg bg-surface-header p-3 dark:bg-surface-page">เปลี่ยนแปลง: {Object.entries(result.changed).filter(([, changed]) => changed).map(([key]) => key).join(', ') || 'ไม่มีความแตกต่าง'}</p><div className="grid gap-3 md:grid-cols-2"><div className="max-h-72 overflow-auto rounded-lg border p-3"><p className="mb-2 font-bold">v{result.from.version}</p><div dangerouslySetInnerHTML={{ __html: result.from.content_html }} /></div><div className="max-h-72 overflow-auto rounded-lg border p-3"><p className="mb-2 font-bold">v{result.to.version}</p><div dangerouslySetInnerHTML={{ __html: result.to.content_html }} /></div></div></div></Modal>;
}
