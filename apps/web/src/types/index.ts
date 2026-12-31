export type UserRole =
  | 'ADMIN'
  | 'PRINCIPAL'
  | 'DEPUTY_PRINCIPAL'
  | 'SUBJECT_HEAD'
  | 'TEACHER'
  | 'STAFF';

export interface AuthUser {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  isTeaching: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  subjectGroupId: string | null;
  subjectGroupName: string | null;
}

export interface AdminUserItem {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  isTeaching: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  subjectGroupId: string | null;
  subjectGroup: { id: string; name: string } | null;
  createdAt: string;
}

export interface SubjectGroupOption {
  id: string;
  name: string;
}

export interface AuditLogItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
  ipAddress: string | null;
  createdAt: string;
  actor: {
    id: string;
    fullName: string;
    username: string;
    role: UserRole;
  } | null;
}

export interface SystemStatusData {
  status: string;
  version: string;
  nodeVersion: string;
  uptimeSeconds: number;
  dbLatencyMs: number;
  counts: {
    totalUsers: number;
    activeUsers: number;
    totalYears: number;
    totalAuditLogs: number;
  };
}
