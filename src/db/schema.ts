import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

// Sovereign Registry: Users & Institutional Officers
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID or official credentials id
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  role: text('role').notNull(), // 'admin', 'supervisor', 'operator'
  level: text('level').notNull(), // 'Auditoría y Supervisión', 'Jefatura Sectorial', 'Operación de Área'
  department: text('department').notNull(),
  tokenKey: text('token_key'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Official State Folios and Notarial Dossiers
export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  folioNumber: text('folio_number').notNull().unique(), // e.g., 'FOL-2025-AR-0042'
  title: text('title').notNull(),
  documentType: text('document_type').notNull(), // 'Decreto', 'Providencia Administrativa', 'Oficio Soberano', 'Punto de Cuenta', 'Memorial Notarial'
  classification: text('classification').notNull(), // 'Público', 'Reservado', 'Confidencial', 'Secreto de Estado'
  originOffice: text('origin_office').notNull(),
  destinationOffice: text('destination_office').notNull(),
  summary: text('summary').notNull(),
  content: text('content').notNull(),
  signatory: text('signatory').notNull(),
  sha256Hash: text('sha256_hash').notNull(),
  status: text('status').notNull().default('Radicado'), // 'Radicado', 'En Trámite', 'Visado', 'Firmado', 'Archivado'
  priority: text('priority').notNull().default('Normal'), // 'Normal', 'Urgente', 'Alta Prioridad'
  createdById: integer('created_by_id').references(() => users.id),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Gran Folio Central: Immutable Sovereign Audit Trail
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  documentId: integer('document_id').references(() => documents.id),
  action: text('action').notNull(), // 'Acceso Notarial', 'Radicación de Folio', 'Visado Notarial', 'Rúbrica Digital', 'Certificación'
  actor: text('actor').notNull(),
  role: text('role').notNull(),
  terminal: text('terminal').notNull(),
  hashSnapshot: text('hash_snapshot').notNull(),
  details: text('details'),
  timestamp: timestamp('timestamp').defaultNow(),
});

// Relationships
export const usersRelations = relations(users, ({ many }) => ({
  documents: many(documents),
}));

export const documentsRelations = relations(documents, ({ one, many }) => ({
  creator: one(users, {
    fields: [documents.createdById],
    references: [users.id],
  }),
  auditLogs: many(auditLogs),
}));

export const auditLogsRelations = relations(auditLogs, ({ one }) => ({
  document: one(documents, {
    fields: [auditLogs.documentId],
    references: [documents.id],
  }),
}));
