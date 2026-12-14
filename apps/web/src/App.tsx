import { Loader2 } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { Link, Route, Routes, useLocation, useNavigate, type Location } from 'react-router-dom';
import { Modal } from './components/ui/Modal';
import { ProtectedRoute } from './components/ProtectedRoute';
import { AppShell } from './layouts/AppShell';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { HealthPage } from './pages/HealthPage';
import { HomePage } from './pages/HomePage';
import { LineCallbackPage } from './pages/LineCallbackPage';
import { LinePortalPage } from './pages/LinePortalPage';
import { LineRegistrationPage } from './pages/LineRegistrationPage';
import { LoginPage } from './pages/LoginPage';
import { MfaChallengePage } from './pages/MfaChallengePage';
import { NotFoundPage } from './pages/NotFoundPage';
import { ProfilePage } from './pages/ProfilePage';
import { ResetPasswordPage } from './pages/ResetPasswordPage';
import { VendorFormPortalPage } from './pages/VendorFormPortalPage';

// หน้าฝั่งผู้ดูแลระบบใช้งานไม่บ่อยเท่าหน้าหลัก — แยก bundle ด้วย lazy loading (Code Splitting)
const UsersPage = lazy(() => import('./features/admin/UsersPage').then((m) => ({ default: m.UsersPage })));
const RolesPage = lazy(() => import('./features/admin/RolesPage').then((m) => ({ default: m.RolesPage })));
const PermissionMatrixPage = lazy(() =>
  import('./features/admin/PermissionMatrixPage').then((m) => ({ default: m.PermissionMatrixPage })),
);
const AuditLogsPage = lazy(() => import('./features/admin/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })));
const SettingsPage = lazy(() => import('./features/admin/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const IntegrationCenterPage = lazy(() => import('./features/admin/IntegrationCenterPage').then((m) => ({ default: m.IntegrationCenterPage })));
const TechnicianSkillMatrixPage = lazy(() => import('./features/technicianSkills/TechnicianSkillMatrixPage').then((m) => ({ default: m.TechnicianSkillMatrixPage })));
const AssetScanPage = lazy(() => import('./features/fieldWork/AssetScanPage').then((m) => ({ default: m.AssetScanPage })));
const AssetVerificationPage = lazy(() => import('./features/fieldWork/AssetVerificationPage').then((m) => ({ default: m.AssetVerificationPage })));
const FieldCloseTicketPage = lazy(() => import('./features/fieldWork/FieldCloseTicketPage').then((m) => ({ default: m.FieldCloseTicketPage })));
const MasterDataPage = lazy(() =>
  import('./features/admin/MasterDataPage').then((m) => ({ default: m.MasterDataPage })),
);
const ApprovalGroupsPage = lazy(() =>
  import('./features/admin/ApprovalGroupsPage').then((m) => ({ default: m.ApprovalGroupsPage })),
);
const EmployeesPage = lazy(() => import('./features/admin/EmployeesPage').then((m) => ({ default: m.EmployeesPage })));
const ServiceCatalogPage = lazy(() =>
  import('./features/admin/ServiceCatalogPage').then((m) => ({ default: m.ServiceCatalogPage })),
);
const TicketsPage = lazy(() => import('./features/tickets/TicketsPage').then((m) => ({ default: m.TicketsPage })));
const TicketDetailPage = lazy(() =>
  import('./features/tickets/TicketDetailPage').then((m) => ({ default: m.TicketDetailPage })),
);
const TicketFormPage = lazy(() =>
  import('./features/tickets/TicketFormPage').then((m) => ({ default: m.TicketFormPage })),
);
const ServiceRequestsPage = lazy(() =>
  import('./features/serviceRequests/ServiceRequestsPage').then((m) => ({ default: m.ServiceRequestsPage })),
);
const ServiceRequestDetailPage = lazy(() =>
  import('./features/serviceRequests/ServiceRequestDetailPage').then((m) => ({ default: m.ServiceRequestDetailPage })),
);
const AccessRequestsPage = lazy(() =>
  import('./features/accessRequests/AccessRequestsPage').then((m) => ({ default: m.AccessRequestsPage })),
);
const AccessRequestDetailPage = lazy(() =>
  import('./features/accessRequests/AccessRequestDetailPage').then((m) => ({ default: m.AccessRequestDetailPage })),
);
const AccessRegistryPage = lazy(() =>
  import('./features/admin/AccessRegistryPage').then((m) => ({ default: m.AccessRegistryPage })),
);
const TasksPage = lazy(() => import('./features/tasks/TasksPage').then((m) => ({ default: m.TasksPage })));
const MyWorkPage = lazy(() => import('./features/myWork/MyWorkPage').then((m) => ({ default: m.MyWorkPage })));
const WarRoomPage = lazy(() => import('./pages/WarRoomPage').then((m) => ({ default: m.WarRoomPage })));
const AssetsPage = lazy(() => import('./features/assets/AssetsPage').then((m) => ({ default: m.AssetsPage })));
const AssetDetailPage = lazy(() => import('./features/assets/AssetDetailPage').then((m) => ({ default: m.AssetDetailPage })));
const AssetBorrowPage = lazy(() => import('./features/assets/AssetBorrowPage').then((m) => ({ default: m.AssetBorrowPage })));
const MaintenancePage = lazy(() => import('./features/maintenance/MaintenancePage').then((m) => ({ default: m.MaintenancePage })));
const InventoryPage = lazy(() => import('./features/inventory/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const LicensesPage = lazy(() => import('./features/licenses/LicensesPage').then((m) => ({ default: m.LicensesPage })));
const EmployeeAssignmentsPage = lazy(() =>
  import('./features/employeeAssignments/EmployeeAssignmentsPage').then((m) => ({ default: m.EmployeeAssignmentsPage })),
);
const CmdbPage = lazy(() => import('./features/cmdb/CmdbPage').then((m) => ({ default: m.CmdbPage })));
const ConfigurationItemDetailPage = lazy(() =>
  import('./features/cmdb/ConfigurationItemDetailPage').then((m) => ({ default: m.ConfigurationItemDetailPage })),
);
const CiRelationshipsPage = lazy(() =>
  import('./features/cmdb/CiRelationshipsPage').then((m) => ({ default: m.CiRelationshipsPage })),
);
const IncidentsPage = lazy(() => import('./features/incidents/IncidentsPage').then((m) => ({ default: m.IncidentsPage })));
const IncidentDetailPage = lazy(() =>
  import('./features/incidents/IncidentDetailPage').then((m) => ({ default: m.IncidentDetailPage })),
);
const ProblemsPage = lazy(() => import('./features/problems/ProblemsPage').then((m) => ({ default: m.ProblemsPage })));
const ProblemDetailPage = lazy(() =>
  import('./features/problems/ProblemDetailPage').then((m) => ({ default: m.ProblemDetailPage })),
);
const ChangesPage = lazy(() => import('./features/changes/ChangesPage').then((m) => ({ default: m.ChangesPage })));
const ChangeDetailPage = lazy(() =>
  import('./features/changes/ChangeDetailPage').then((m) => ({ default: m.ChangeDetailPage })),
);
const VendorContractsPage = lazy(() =>
  import('./features/vendorsContracts/VendorContractsPage').then((m) => ({ default: m.VendorContractsPage })),
);
const VulnerabilitiesPage = lazy(() =>
  import('./features/vulnerabilities/VulnerabilitiesPage').then((m) => ({ default: m.VulnerabilitiesPage })),
);
const BackupMonitoringPage = lazy(() =>
  import('./features/backupMonitoring/BackupMonitoringPage').then((m) => ({ default: m.BackupMonitoringPage })),
);
const WorkflowsPage = lazy(() =>
  import('./features/workflows/WorkflowsPage').then((m) => ({ default: m.WorkflowsPage })),
);
const KnowledgePage = lazy(() =>
  import('./features/knowledge/KnowledgePage').then((m) => ({ default: m.KnowledgePage })),
);
const GovernancePage = lazy(() =>
  import('./features/governance/GovernancePage').then((m) => ({ default: m.GovernancePage })),
);
const ReportCenterPage = lazy(() =>
  import('./features/reports/ReportCenterPage').then((m) => ({ default: m.ReportCenterPage })),
);
const LineLinksPage = lazy(() =>
  import('./features/admin/LineLinksPage').then((m) => ({ default: m.LineLinksPage })),
);
const FormManagementPage = lazy(() =>
  import('./features/forms/FormManagementPage').then((m) => ({ default: m.FormManagementPage })),
);
// เครื่องมือ PDF ลาก pdf-lib กับ pdf.js มาด้วย จึงต้องอยู่นอก bundle หลักเสมอ
const PdfToolsPage = lazy(() => import('./features/pdfTools/PdfToolsPage').then((m) => ({ default: m.PdfToolsPage })));
const SystemStatusPage = lazy(() => import('./pages/SystemStatusPage').then((m) => ({ default: m.SystemStatusPage })));
const VendorPortalPage = lazy(() => import('./pages/VendorPortalPage').then((m) => ({ default: m.VendorPortalPage })));
const VendorPortalInvitePage = lazy(() => import('./pages/VendorPortalInvitePage').then((m) => ({ default: m.VendorPortalInvitePage })));
const AttachmentImagePage = lazy(() => import('./pages/AttachmentImagePage').then((m) => ({ default: m.AttachmentImagePage })));

function LazyPageFallback() {
  return (
    <div className="flex items-center justify-center gap-3 py-20 text-sm text-ink-secondary dark:text-ink-muted" role="status">
      <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
      <span>กำลังเปิดหน้า...</span>
    </div>
  );
}

function DetailRouteModal({ title, children }: { title: string; children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const state = location.state as Record<string, unknown> | null;
  const fullPageState = state ? { ...state, backgroundLocation: undefined } : undefined;
  return <Modal closeOnBackdrop={false} title={title} size="xl" className="detail-route-modal" onClose={() => navigate(-1)} footer={<Link to={`${location.pathname}${location.search}`} replace state={fullPageState} className="detail-full-page-link">เปิดเต็มหน้า</Link>}><div className="life-app detail-route-content"><Suspense fallback={<LazyPageFallback />}>{children}</Suspense></div></Modal>;
}

export function App() {
  const location = useLocation();
  const state = location.state as { backgroundLocation?: Location } | null;
  const backgroundLocation = state?.backgroundLocation;

  return (
    <>
    <Routes location={backgroundLocation || location}>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/mfa" element={<MfaChallengePage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/health" element={<HealthPage />} />
      <Route path="/line" element={<LinePortalPage />} />
      <Route path="/line/register" element={<LineRegistrationPage />} />
      <Route path="/line/callback" element={<LineCallbackPage />} />
      <Route path="/vendor/forms" element={<VendorFormPortalPage />} />
      {/* Compatibility only for links issued before token fragments were introduced. New links never use this route. */}
      <Route path="/vendor/forms/:token" element={<VendorFormPortalPage />} />
      <Route path="/vendor/portal" element={<Suspense fallback={<LazyPageFallback />}><VendorPortalPage /></Suspense>} />
      <Route path="/vendor/portal/accept-invite" element={<Suspense fallback={<LazyPageFallback />}><VendorPortalInvitePage /></Suspense>} />

      <Route
        element={
          <ProtectedRoute>
            <AppShell />
          </ProtectedRoute>
        }
      >
        <Route path="/" element={<ProtectedRoute permission="dashboard.view"><HomePage /></ProtectedRoute>} />
        <Route path="/war-room" element={<ProtectedRoute permission="dashboard.view"><WarRoomPage /></ProtectedRoute>} />
        <Route path="/profile" element={<ProfilePage />} />
        <Route path="/files/:id/view" element={<ProtectedRoute permission="ticket.view"><Suspense fallback={<LazyPageFallback />}><AttachmentImagePage /></Suspense></ProtectedRoute>} />
        {/* คู่ในแอปของ /health สาธารณะ — เมนู "สถานะระบบ" ชี้มาที่นี่เพื่อไม่ให้ผู้ใช้หลุดออกจากโครงแอป */}
        <Route
          path="/system-status"
          element={
            <ProtectedRoute permission="system_status.view">
              <Suspense fallback={<LazyPageFallback />}>
                <SystemStatusPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        {/* เครื่องมือช่วยงานเอกสารที่ทำงานในเบราว์เซอร์ล้วน ๆ ไม่อ่านหรือเขียนข้อมูลของระบบ */}
        <Route
          path="/pdf-tools"
          element={
            <Suspense fallback={<LazyPageFallback />}>
              <PdfToolsPage />
            </Suspense>
          }
        />
        <Route
          path="/my-work"
          element={
            <ProtectedRoute permission="dashboard.view">
              <Suspense fallback={<LazyPageFallback />}>
                <MyWorkPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/tasks"
          element={
            <ProtectedRoute permission="task.view">
              <Suspense fallback={<LazyPageFallback />}>
                <TasksPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/incidents"
          element={
            <ProtectedRoute permission="incident.view">
              <Suspense fallback={<LazyPageFallback />}>
                <IncidentsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/incidents/:id"
          element={
            <ProtectedRoute permission="incident.view">
              <Suspense fallback={<LazyPageFallback />}>
                <IncidentDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/problems"
          element={
            <ProtectedRoute permission="problem.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ProblemsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/problems/:id"
          element={
            <ProtectedRoute permission="problem.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ProblemDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/changes"
          element={
            <ProtectedRoute permission="change.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ChangesPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/changes/:id"
          element={
            <ProtectedRoute permission="change.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ChangeDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/vendors-contracts"
          element={
            <ProtectedRoute anyPermission={['vendor.view', 'contract.view']}>
              <Suspense fallback={<LazyPageFallback />}>
                <VendorContractsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/assets"
          element={
            <ProtectedRoute permission="asset.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AssetsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/assets/:id"
          element={
            <ProtectedRoute permission="asset.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AssetDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/asset-borrow"
          element={
            <ProtectedRoute permission="asset.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AssetBorrowPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/maintenance"
          element={
            <ProtectedRoute permission="maintenance.view">
              <Suspense fallback={<LazyPageFallback />}>
                <MaintenancePage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/inventory-items"
          element={
            <ProtectedRoute permission="inventory.view">
              <Suspense fallback={<LazyPageFallback />}>
                <InventoryPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/software-licenses"
          element={
            <ProtectedRoute permission="license.view">
              <Suspense fallback={<LazyPageFallback />}>
                <LicensesPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/vulnerabilities"
          element={
            <ProtectedRoute permission="vulnerability.view">
              <Suspense fallback={<LazyPageFallback />}>
                <VulnerabilitiesPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/backup-monitoring"
          element={
            <ProtectedRoute anyPermission={['backup.view', 'monitoring.view']}>
              <Suspense fallback={<LazyPageFallback />}>
                <BackupMonitoringPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/workflows"
          element={
            <ProtectedRoute permission="workflow.view">
              <Suspense fallback={<LazyPageFallback />}>
                <WorkflowsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/knowledge"
          element={
            <ProtectedRoute permission="knowledge.view">
              <Suspense fallback={<LazyPageFallback />}>
                <KnowledgePage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/governance"
          element={
            <ProtectedRoute anyPermission={['data_class.view', 'compliance.view', 'privacy.view', 'risk.view', 'ai_cloud.view', 'awareness.view', 'evidence.view', 'audit_management.view', 'governance_document.view', 'operations.view', 'integration.view']}>
              <Suspense fallback={<LazyPageFallback />}>
                <GovernancePage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/reports"
          element={
            <ProtectedRoute permission="report.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ReportCenterPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/cmdb"
          element={
            <ProtectedRoute permission="cmdb.view">
              <Suspense fallback={<LazyPageFallback />}>
                <CmdbPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/cmdb/relationships"
          element={
            <ProtectedRoute permission="cmdb.view">
              <Suspense fallback={<LazyPageFallback />}>
                <CiRelationshipsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/cmdb/:id"
          element={
            <ProtectedRoute permission="cmdb.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ConfigurationItemDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/employee-assignments"
          element={
            <ProtectedRoute anyPermission={['employee.manage', 'asset.view']}>
              <Suspense fallback={<LazyPageFallback />}>
                <EmployeeAssignmentsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/forms"
          element={
            <ProtectedRoute permission="form.view">
              <Suspense fallback={<LazyPageFallback />}>
                <FormManagementPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/tickets"
          element={
            <ProtectedRoute permission="ticket.view">
              <Suspense fallback={<LazyPageFallback />}>
                <TicketsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/tickets/:id/form"
          element={
            <ProtectedRoute permission="ticket.view">
              <Suspense fallback={<LazyPageFallback />}>
                <TicketFormPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/tickets/:id"
          element={
            <ProtectedRoute permission="ticket.view">
              <Suspense fallback={<LazyPageFallback />}>
                <TicketDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/service-requests"
          element={
            <ProtectedRoute permission="service_request.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ServiceRequestsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/service-requests/:id"
          element={
            <ProtectedRoute permission="service_request.view">
              <Suspense fallback={<LazyPageFallback />}>
                <ServiceRequestDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/access-requests"
          element={
            <ProtectedRoute permission="access_request.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AccessRequestsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/access-requests/:id"
          element={
            <ProtectedRoute permission="access_request.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AccessRequestDetailPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/users"
          element={
            <ProtectedRoute permission="user.manage">
              <Suspense fallback={<LazyPageFallback />}>
                <UsersPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/roles"
          element={
            <ProtectedRoute permission="role.view">
              <Suspense fallback={<LazyPageFallback />}>
                <RolesPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/permission-matrix"
          element={
            <ProtectedRoute permission="role.view">
              <Suspense fallback={<LazyPageFallback />}>
                <PermissionMatrixPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/master-data"
          element={
            <ProtectedRoute
              anyPermission={['ticket_category.manage', 'asset_category.manage', 'access_system.manage']}
            >
              <Suspense fallback={<LazyPageFallback />}>
                <MasterDataPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/employees"
          element={
            <ProtectedRoute permission="employee.manage">
              <Suspense fallback={<LazyPageFallback />}>
                <EmployeesPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/service-catalog"
          element={
            <ProtectedRoute permission="service_catalog.manage">
              <Suspense fallback={<LazyPageFallback />}>
                <ServiceCatalogPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/access-registry"
          element={
            <ProtectedRoute anyPermission={['access_registry.manage', 'access_registry.review', 'audit.view']}>
              <Suspense fallback={<LazyPageFallback />}>
                <AccessRegistryPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/approval-groups"
          element={
            <ProtectedRoute permission="approval_group.manage">
              <Suspense fallback={<LazyPageFallback />}>
                <ApprovalGroupsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/audit-logs"
          element={
            <ProtectedRoute permission="audit.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AuditLogsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/settings"
          element={
            <ProtectedRoute permission="setting.view">
              <Suspense fallback={<LazyPageFallback />}>
                <SettingsPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/line-links"
          element={
            <ProtectedRoute permission="line.manage">
              <Suspense fallback={<LazyPageFallback />}>
                <LineLinksPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/integrations"
          element={
            <ProtectedRoute permission="integration.view">
              <Suspense fallback={<LazyPageFallback />}>
                <IntegrationCenterPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/field/tickets/:id/close"
          element={
            <ProtectedRoute permission="ticket.view">
              <Suspense fallback={<LazyPageFallback />}>
                <FieldCloseTicketPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/field/scan"
          element={
            <ProtectedRoute permission="asset.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AssetVerificationPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/field/repair"
          element={
            <ProtectedRoute permission="asset.view">
              <Suspense fallback={<LazyPageFallback />}>
                <AssetScanPage />
              </Suspense>
            </ProtectedRoute>
          }
        />
        <Route
          path="/admin/technician-skills"
          element={
            <ProtectedRoute permission="technician_skill.view">
              <Suspense fallback={<LazyPageFallback />}>
                <TechnicianSkillMatrixPage />
              </Suspense>
            </ProtectedRoute>
          }
        />

        {/* ต้องอยู่ท้ายสุดเสมอ — รับทุก URL ที่ไม่ตรง route ใดข้างบน แทนที่จะปล่อยจอว่าง */}
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
    {backgroundLocation && (
      <Routes>
        <Route path="/tickets/:id" element={<ProtectedRoute permission="ticket.view"><DetailRouteModal title="รายละเอียดแจ้งซ่อม"><TicketDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/assets/:id" element={<ProtectedRoute permission="asset.view"><DetailRouteModal title="รายละเอียดทรัพย์สิน"><AssetDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/incidents/:id" element={<ProtectedRoute permission="incident.view"><DetailRouteModal title="รายละเอียด Incident"><IncidentDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/problems/:id" element={<ProtectedRoute permission="problem.view"><DetailRouteModal title="รายละเอียด Problem"><ProblemDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/changes/:id" element={<ProtectedRoute permission="change.view"><DetailRouteModal title="รายละเอียด Change"><ChangeDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/cmdb/:id" element={<ProtectedRoute permission="cmdb.view"><DetailRouteModal title="รายละเอียด CI"><ConfigurationItemDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/service-requests/:id" element={<ProtectedRoute permission="service_request.view"><DetailRouteModal title="รายละเอียดคำขอบริการ"><ServiceRequestDetailPage /></DetailRouteModal></ProtectedRoute>} />
        <Route path="/access-requests/:id" element={<ProtectedRoute permission="access_request.view"><DetailRouteModal title="รายละเอียดคำขอสิทธิ์"><AccessRequestDetailPage /></DetailRouteModal></ProtectedRoute>} />
      </Routes>
    )}
    </>
  );
}
