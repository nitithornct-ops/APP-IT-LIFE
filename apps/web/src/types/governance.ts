export type GovernanceDomain =
  | 'data-classification' | 'compliance' | 'privacy' | 'risk' | 'ai-cloud'
  | 'awareness' | 'evidence' | 'audit-management' | 'documents' | 'operations' | 'integrations';

export interface GovernanceMetric {
  label: string;
  value: number | string;
  tone?: 'primary' | 'teal' | 'amber' | 'danger' | 'gray';
}

export interface GovernanceDetail { label: string; value: string | number | boolean | null }

export interface GovernanceRecord {
  id: string;
  entity: string;
  code: string;
  title: string;
  subtitle?: string | null;
  status: string;
  owner?: string | null;
  due_date?: string | null;
  score?: number | null;
  details: GovernanceDetail[];
  actions?: string[];
  updatedAt?: string | null;
  editValues?: Record<string, string | number | boolean | null>;
  reviewComment?: string | null;
}

export interface GovernanceDomainData {
  pagination?: { page: number; pageSize: number; total: number };
  domain: GovernanceDomain;
  metrics: GovernanceMetric[];
  records: GovernanceRecord[];
  canManage: boolean;
  canAct: boolean;
  generatedAt: string;
}

export interface GovernanceReferenceOption {
  id: string;
  label: string;
  description?: string;
}

export interface GovernanceReferences {
  dataAssets: GovernanceReferenceOption[];
  laws: GovernanceReferenceOption[];
  obligations: GovernanceReferenceOption[];
  assessments: GovernanceReferenceOption[];
  controls: GovernanceReferenceOption[];
  evidenceItems: GovernanceReferenceOption[];
  controlTests: GovernanceReferenceOption[];
  audits: GovernanceReferenceOption[];
  findings: GovernanceReferenceOption[];
  risks: GovernanceReferenceOption[];
  capas: GovernanceReferenceOption[];
  changes: GovernanceReferenceOption[];
  ropa: GovernanceReferenceOption[];
  employees: GovernanceReferenceOption[];
  allRecords: GovernanceReferenceOption[];
}
