-- Supabase projects now require explicit Data API grants on newly created tables.
-- Restore the application ACL contract established by migrations through 20261201100000.
-- The finite table lists preserve the existing RLS policies, backend-only tables,
-- profile column privacy, notification update columns, and restricted write operations.
-- New tables receive no automatic privileges; their migrations must declare access.
-- Reference: https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically

begin;

grant select on table
  public.access_certification_campaigns, public.access_certification_escalations, public.access_certification_items, public.access_control_items, public.access_group_members,
  public.access_group_permissions, public.access_groups, public.access_requests, public.access_systems, public.approval_group_members,
  public.approval_groups, public.asset_categories, public.asset_lifecycle_events, public.asset_loan_reminders, public.asset_loans,
  public.asset_model_catalog, public.asset_movements, public.asset_verification_campaigns, public.asset_verifications, public.assets,
  public.audit_activity_alerts, public.audit_engagements, public.audit_findings, public.audit_log_archive, public.audit_logs,
  public.audit_retention_policies, public.backup_alerts, public.backup_evidence_snapshots, public.backup_import_batches, public.backup_logs,
  public.backup_policies, public.bcp_plans, public.change_requests, public.ci_relationships, public.compliance_assessments,
  public.compliance_corrective_actions, public.compliance_obligations, public.configuration_items, public.contract_assets, public.contract_configuration_items,
  public.contract_licenses, public.contracts, public.data_destruction_requests, public.departments, public.employee_assignment_batches,
  public.employee_assignments, public.employee_lifecycle_actions, public.employee_lifecycle_events, public.employees, public.file_attachments,
  public.form_module_bindings, public.form_template_versions, public.form_templates, public.governance_ai_tools, public.governance_annual_attestations,
  public.governance_calendar_events, public.governance_cloud_services, public.governance_control_tests, public.governance_controls, public.governance_data_assets,
  public.governance_document_templates, public.governance_documents, public.governance_evidence_items, public.governance_operational_checks, public.governance_retention_policies,
  public.governance_retention_runs, public.governance_risk_acceptances, public.governance_risks, public.governance_training_plans, public.governance_training_records,
  public.incident_notification_clocks, public.incident_notification_timeline, public.incidents, public.integration_channels, public.integration_dead_letters,
  public.integration_outbox, public.inventory_adjustment_requests, public.inventory_bins, public.inventory_cycle_count_campaigns, public.inventory_cycle_count_lines,
  public.inventory_items, public.inventory_low_stock_alerts, public.inventory_purchase_receipt_lines, public.inventory_purchase_receipts, public.inventory_request_lines,
  public.inventory_requests, public.inventory_reservations, public.inventory_transactions, public.inventory_warehouses, public.issue_form_acknowledgements,
  public.issue_form_activities, public.issue_form_signatures, public.issue_form_snapshots, public.issue_forms, public.knowledge_article_feedback,
  public.knowledge_article_incidents, public.knowledge_article_known_errors, public.knowledge_article_problems, public.knowledge_article_services, public.knowledge_article_versions,
  public.knowledge_article_views, public.knowledge_articles, public.knowledge_taxonomies, public.known_errors, public.legal_register,
  public.line_link_events, public.line_notification_log, public.line_notification_preferences, public.line_sessions, public.line_users,
  public.log_reviews, public.logging_systems, public.login_log_archive, public.login_logs, public.maintenance_plans,
  public.my_work_saved_views, public.my_work_snoozes, public.notification_rules, public.notification_templates, public.notifications,
  public.permissions, public.personal_tasks, public.pm_checklist_templates, public.policy_acknowledgements, public.positions,
  public.privacy_consents, public.privacy_dpia_assessments, public.privacy_dsr, public.privacy_ropa, public.problem_changes,
  public.problem_configuration_items, public.problem_corrective_actions, public.problem_incidents, public.problem_tickets, public.problems,
  public.profiles, public.record_links, public.recovery_tests, public.regulatory_notifications, public.report_definitions,
  public.report_exports, public.report_kpi_definitions, public.report_saved_filters, public.report_schedule_runs, public.report_schedules,
  public.report_snapshots, public.role_permissions, public.role_sod_conflict_rules, public.role_versions, public.roles,
  public.service_catalog, public.service_request_automation_jobs, public.service_request_history, public.service_request_sla_dispatches, public.service_request_tasks,
  public.service_requests, public.software_license_allocations, public.software_licenses, public.system_setting_change_requests, public.system_setting_versions,
  public.system_settings, public.task_dependencies, public.task_links, public.task_progress_logs, public.task_record_links,
  public.task_reminders, public.task_subtasks, public.task_templates, public.technician_skills, public.ticket_categories,
  public.ticket_cause_codes, public.ticket_maintenance_links, public.ticket_outsource_submissions, public.ticket_priorities, public.ticket_rating_criteria,
  public.ticket_signoff_history, public.ticket_sla_dispatches, public.ticket_sla_events, public.ticket_sla_policies, public.ticket_sla_rounds,
  public.ticket_status_transitions, public.ticket_statuses, public.ticket_subcategories, public.ticket_worklogs, public.tickets,
  public.user_access_registry, public.user_access_reviews, public.user_permission_overrides, public.user_roles, public.vendor_portal_accounts,
  public.vendor_portal_sessions, public.vendors, public.vulnerability_exception_approvals, public.vulnerability_findings, public.vulnerability_patch_campaigns,
  public.vulnerability_retests, public.vulnerability_sla_policies, public.workflow_approvals, public.workflow_definitions, public.workflow_delegations,
  public.workflow_history, public.workflow_instances, public.workflow_steps
to anon;

grant select, insert, update, delete on table
  public.access_certification_campaigns, public.access_certification_escalations, public.access_certification_items, public.access_control_items, public.access_group_members,
  public.access_group_permissions, public.access_groups, public.access_requests, public.access_systems, public.approval_group_members,
  public.approval_groups, public.asset_categories, public.asset_lifecycle_events, public.asset_loan_reminders, public.asset_loans,
  public.asset_model_catalog, public.asset_movements, public.asset_verification_campaigns, public.asset_verifications, public.assets,
  public.audit_activity_alerts, public.audit_engagements, public.audit_findings, public.audit_log_archive, public.audit_logs,
  public.audit_retention_policies, public.backup_policies, public.change_requests, public.ci_relationships, public.compliance_assessments,
  public.compliance_corrective_actions, public.compliance_obligations, public.configuration_items, public.contract_assets, public.contract_configuration_items,
  public.contract_licenses, public.contracts, public.data_destruction_requests, public.departments, public.employee_assignment_batches,
  public.employee_assignments, public.employees, public.form_module_bindings, public.form_template_versions, public.form_templates,
  public.governance_ai_tools, public.governance_annual_attestations, public.governance_calendar_events, public.governance_cloud_services, public.governance_control_tests,
  public.governance_controls, public.governance_data_assets, public.governance_document_templates, public.governance_documents, public.governance_evidence_items,
  public.governance_operational_checks, public.governance_retention_policies, public.governance_retention_runs, public.governance_risk_acceptances, public.governance_risks,
  public.governance_training_plans, public.governance_training_records, public.incident_notification_clocks, public.incident_notification_timeline, public.incidents,
  public.integration_channels, public.integration_dead_letters, public.integration_outbox, public.inventory_adjustment_requests, public.inventory_bins,
  public.inventory_cycle_count_campaigns, public.inventory_cycle_count_lines, public.inventory_items, public.inventory_low_stock_alerts, public.inventory_purchase_receipt_lines,
  public.inventory_purchase_receipts, public.inventory_request_lines, public.inventory_requests, public.inventory_reservations, public.inventory_transactions,
  public.inventory_warehouses, public.issue_form_acknowledgements, public.issue_form_activities, public.issue_form_signatures, public.issue_form_snapshots,
  public.issue_forms, public.knowledge_article_feedback, public.knowledge_article_incidents, public.knowledge_article_known_errors, public.knowledge_article_problems,
  public.knowledge_article_services, public.knowledge_article_versions, public.knowledge_article_views, public.knowledge_articles, public.knowledge_taxonomies,
  public.known_errors, public.legal_register, public.line_notification_log, public.line_sessions, public.line_users,
  public.login_log_archive, public.login_logs, public.maintenance_plans, public.my_work_saved_views, public.my_work_snoozes,
  public.notification_rules, public.notification_templates, public.personal_tasks, public.pm_checklist_templates, public.policy_acknowledgements,
  public.positions, public.privacy_consents, public.privacy_dsr, public.privacy_ropa, public.problem_changes,
  public.problem_configuration_items, public.problem_corrective_actions, public.problem_incidents, public.problem_tickets, public.problems,
  public.record_links, public.regulatory_notifications, public.report_definitions, public.report_exports, public.report_kpi_definitions,
  public.report_saved_filters, public.report_schedule_runs, public.report_snapshots, public.role_sod_conflict_rules, public.role_versions,
  public.service_catalog, public.service_request_history, public.service_request_sla_dispatches, public.service_request_tasks, public.service_requests,
  public.software_license_allocations, public.software_licenses, public.system_setting_change_requests, public.system_setting_versions, public.system_settings,
  public.task_creation_requests, public.task_dependencies, public.task_links, public.task_progress_logs, public.task_record_links,
  public.task_reminders, public.task_subtasks, public.task_templates, public.technician_skills, public.ticket_categories,
  public.ticket_cause_codes, public.ticket_maintenance_links, public.ticket_outsource_submissions, public.ticket_priorities, public.ticket_rating_criteria,
  public.ticket_sla_dispatches, public.ticket_sla_events, public.ticket_sla_policies, public.ticket_sla_rounds, public.ticket_status_transitions,
  public.ticket_statuses, public.ticket_subcategories, public.ticket_worklogs, public.tickets, public.user_access_registry,
  public.user_permission_overrides, public.user_roles, public.vendor_portal_accounts, public.vendor_portal_sessions, public.vendors,
  public.vulnerability_exception_approvals, public.vulnerability_findings, public.vulnerability_patch_campaigns, public.vulnerability_retests, public.vulnerability_sla_policies,
  public.workflow_approvals, public.workflow_delegations, public.workflow_history
to authenticated;

grant select on table
  public.backup_alerts, public.backup_evidence_snapshots, public.backup_import_batches, public.employee_lifecycle_actions, public.employee_lifecycle_events,
  public.file_attachments, public.line_link_events, public.line_notification_preferences, public.permissions, public.privacy_dpia_assessments,
  public.role_permissions, public.roles, public.service_request_automation_jobs, public.ticket_signoff_history, public.user_access_reviews
to authenticated;

grant select, insert, update on table
  public.backup_logs, public.bcp_plans, public.log_reviews, public.logging_systems, public.recovery_tests,
  public.report_schedules, public.workflow_definitions, public.workflow_instances, public.workflow_steps
to authenticated;

grant select, insert, delete on table
  public.notifications
to authenticated;

grant insert, delete on table
  public.profiles
to authenticated;

grant select, insert, update, delete on table
  public.access_certification_campaigns, public.access_certification_escalations, public.access_certification_items, public.access_control_items, public.access_group_members,
  public.access_group_permissions, public.access_groups, public.access_requests, public.access_systems, public.account_auth_sync_jobs,
  public.approval_group_members, public.approval_groups, public.asset_categories, public.asset_lifecycle_events, public.asset_loan_reminders,
  public.asset_loans, public.asset_model_catalog, public.asset_movements, public.asset_verification_campaigns, public.asset_verifications,
  public.assets, public.audit_activity_alerts, public.audit_engagements, public.audit_findings, public.audit_log_archive,
  public.audit_logs, public.audit_retention_policies, public.backup_alerts, public.backup_evidence_snapshots, public.backup_import_batches,
  public.backup_logs, public.backup_policies, public.bcp_plans, public.change_requests, public.ci_relationships,
  public.compliance_assessments, public.compliance_corrective_actions, public.compliance_obligations, public.configuration_items, public.contract_assets,
  public.contract_configuration_items, public.contract_licenses, public.contracts, public.data_destruction_requests, public.departments,
  public.employee_assignment_batches, public.employee_assignments, public.employee_lifecycle_actions, public.employee_lifecycle_events, public.employees,
  public.file_attachments, public.form_module_bindings, public.form_template_versions, public.form_templates, public.governance_ai_tools,
  public.governance_annual_attestations, public.governance_calendar_events, public.governance_cloud_services, public.governance_control_tests, public.governance_controls,
  public.governance_data_assets, public.governance_document_templates, public.governance_documents, public.governance_evidence_items, public.governance_operational_checks,
  public.governance_retention_policies, public.governance_retention_runs, public.governance_risk_acceptances, public.governance_risks, public.governance_training_plans,
  public.governance_training_records, public.incident_notification_clocks, public.incident_notification_timeline, public.incidents, public.integration_channels,
  public.integration_dead_letters, public.integration_outbox, public.inventory_adjustment_requests, public.inventory_bins, public.inventory_cycle_count_campaigns,
  public.inventory_cycle_count_lines, public.inventory_items, public.inventory_low_stock_alerts, public.inventory_purchase_receipt_lines, public.inventory_purchase_receipts,
  public.inventory_request_lines, public.inventory_requests, public.inventory_reservations, public.inventory_transactions, public.inventory_warehouses,
  public.issue_form_acknowledgements, public.issue_form_activities, public.issue_form_signatures, public.issue_form_snapshots, public.issue_forms,
  public.knowledge_article_feedback, public.knowledge_article_incidents, public.knowledge_article_known_errors, public.knowledge_article_problems, public.knowledge_article_services,
  public.knowledge_article_versions, public.knowledge_article_views, public.knowledge_articles, public.knowledge_taxonomies, public.known_errors,
  public.legal_register, public.line_link_events, public.line_notification_log, public.line_notification_preferences, public.line_sessions,
  public.line_users, public.log_reviews, public.logging_systems, public.login_challenges, public.login_log_archive,
  public.login_logs, public.maintenance_plans, public.my_work_saved_views, public.my_work_snoozes, public.notification_rules,
  public.notification_templates, public.notifications, public.permissions, public.personal_tasks, public.pm_checklist_templates,
  public.policy_acknowledgements, public.positions, public.privacy_consents, public.privacy_dpia_assessments, public.privacy_dsr,
  public.privacy_ropa, public.problem_changes, public.problem_configuration_items, public.problem_corrective_actions, public.problem_incidents,
  public.problem_tickets, public.problems, public.profiles, public.record_links, public.recovery_tests,
  public.regulatory_notifications, public.report_definitions, public.report_exports, public.report_kpi_definitions, public.report_saved_filters,
  public.report_schedule_runs, public.report_schedules, public.report_snapshots, public.role_permission_change_requests, public.role_permissions,
  public.role_sod_conflict_rules, public.role_versions, public.roles, public.service_catalog, public.service_request_automation_jobs,
  public.service_request_history, public.service_request_sla_dispatches, public.service_request_tasks, public.service_requests, public.software_license_allocations,
  public.software_licenses, public.system_setting_change_requests, public.system_setting_versions, public.system_settings, public.system_status_checks,
  public.system_status_incidents, public.task_creation_requests, public.task_dependencies, public.task_links, public.task_progress_logs,
  public.task_record_links, public.task_reminders, public.task_subtasks, public.task_templates, public.technician_skills,
  public.ticket_categories, public.ticket_cause_codes, public.ticket_maintenance_links, public.ticket_outsource_submissions, public.ticket_priorities,
  public.ticket_rating_criteria, public.ticket_signoff_history, public.ticket_sla_dispatches, public.ticket_sla_events, public.ticket_sla_policies,
  public.ticket_sla_rounds, public.ticket_status_transitions, public.ticket_statuses, public.ticket_subcategories, public.ticket_worklogs,
  public.tickets, public.user_access_registry, public.user_access_reviews, public.user_permission_overrides, public.user_roles,
  public.vendor_portal_accounts, public.vendor_portal_sessions, public.vendors, public.vulnerability_exception_approvals, public.vulnerability_findings,
  public.vulnerability_patch_campaigns, public.vulnerability_retests, public.vulnerability_sla_policies, public.workflow_approvals, public.workflow_definitions,
  public.workflow_delegations, public.workflow_history, public.workflow_instances, public.workflow_steps
to service_role;

-- Keep column-only grants column-only.
grant update (is_read, read_at) on table public.notifications to authenticated;
grant select (id, employee_code, full_name, email, department_id, position_id, supervisor_id, status, created_at, updated_at, created_by, updated_by) on table public.profiles to authenticated;

grant usage, select on sequence public.issue_form_no_seq to authenticated;
grant usage, select on sequence public.issue_form_no_seq to service_role;

commit;
