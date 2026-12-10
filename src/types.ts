export interface User {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: 'admin' | 'supervisor' | 'operator' | string;
  level: string;
  department: string;
  tokenKey?: string;
  createdAt?: string;
}

export interface DocumentFolio {
  id: number;
  folioNumber: string;
  title: string;
  documentType: 'Decreto' | 'Providencia Administrativa' | 'Oficio Soberano' | 'Punto de Cuenta' | 'Memorial Notarial' | string;
  classification: 'Público' | 'Reservado' | 'Confidencial' | 'Secreto de Estado' | string;
  originOffice: string;
  destinationOffice: string;
  summary: string;
  content: string;
  signatory: string;
  sha256Hash: string;
  status: 'Radicado' | 'En Trámite' | 'Visado' | 'Firmado' | 'Archivado' | string;
  priority: 'Normal' | 'Urgente' | 'Alta Prioridad' | string;
  createdByUid?: string;
  createdAt: string;
  updatedAt: string;
  auditTrail?: AuditLog[];
}

export interface AuditLog {
  id: number;
  documentId?: number;
  action: string;
  actor: string;
  role: string;
  terminal: string;
  hashSnapshot: string;
  details?: string;
  timestamp: string;
}

export interface DashboardStats {
  totalFolios: number;
  radicated: number;
  inReview: number;
  visados: number;
  firmados: number;
  archivados: number;
  classifiedSecret: number;
  totalUsers: number;
}
