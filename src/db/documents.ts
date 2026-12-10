import { db } from './index.ts';
import { documents, auditLogs, users } from './schema.ts';
import { eq, desc, ilike, or } from 'drizzle-orm';
import crypto from 'crypto';

export function generateSha256(content: string): string {
  return crypto.createHash('sha256').update(content + Date.now().toString()).digest('hex');
}

export async function getDocuments(filter?: { search?: string; type?: string; status?: string; classification?: string }) {
  try {
    let query = db.select().from(documents).orderBy(desc(documents.createdAt));
    const results = await query;

    if (!filter) return results;

    return results.filter((doc) => {
      if (filter.type && filter.type !== 'Todos' && doc.documentType !== filter.type) return false;
      if (filter.status && filter.status !== 'Todos' && doc.status !== filter.status) return false;
      if (filter.classification && filter.classification !== 'Todos' && doc.classification !== filter.classification) return false;
      if (filter.search) {
        const s = filter.search.toLowerCase();
        const match =
          doc.folioNumber.toLowerCase().includes(s) ||
          doc.title.toLowerCase().includes(s) ||
          doc.originOffice.toLowerCase().includes(s) ||
          doc.summary.toLowerCase().includes(s);
        if (!match) return false;
      }
      return true;
    });
  } catch (error) {
    console.error('Database query getDocuments failed:', error);
    throw new Error('Failed to retrieve folios', { cause: error });
  }
}

export async function getDocumentById(id: number) {
  try {
    const doc = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!doc.length) return null;

    const logs = await db.select().from(auditLogs).where(eq(auditLogs.documentId, id)).orderBy(desc(auditLogs.timestamp));
    return {
      ...doc[0],
      auditTrail: logs,
    };
  } catch (error) {
    console.error('Database query getDocumentById failed:', error);
    throw new Error('Failed to retrieve folio details', { cause: error });
  }
}

export async function createDocument(data: {
  title: string;
  documentType: string;
  classification: string;
  originOffice: string;
  destinationOffice: string;
  summary: string;
  content: string;
  signatory: string;
  priority?: string;
  actorName: string;
  actorRole: string;
  actorUid: string;
  terminal?: string;
}) {
  try {
    const countRes = await db.select().from(documents);
    const nextNum = (countRes.length + 1).toString().padStart(4, '0');
    const folioNumber = `FOL-2025-AR-${nextNum}`;
    const sha256Hash = generateSha256(data.title + data.summary + data.content);

    const inserted = await db.insert(documents).values({
      folioNumber,
      title: data.title,
      documentType: data.documentType,
      classification: data.classification,
      originOffice: data.originOffice,
      destinationOffice: data.destinationOffice,
      summary: data.summary,
      content: data.content,
      signatory: data.signatory,
      sha256Hash,
      status: 'Radicado',
      priority: data.priority || 'Normal',
      createdByUid: data.actorUid,
    }).returning();

    const newDoc = inserted[0];

    // Record in Gran Folio Central (Audit Logs)
    await db.insert(auditLogs).values({
      documentId: newDoc.id,
      action: 'Radicación de Folio',
      actor: data.actorName,
      role: data.actorRole,
      terminal: data.terminal || 'Terminal de Radicación Homologado',
      hashSnapshot: sha256Hash,
      details: `Folio ${folioNumber} radicado con clasificación ${data.classification} y prioridad ${data.priority || 'Normal'}.`,
    });

    return newDoc;
  } catch (error) {
    console.error('Database query createDocument failed:', error);
    throw new Error('Failed to create folio', { cause: error });
  }
}

export async function updateDocumentStatus(
  id: number,
  newStatus: string,
  actor: { name: string; role: string; terminal?: string; notes?: string }
) {
  try {
    const docRes = await db.select().from(documents).where(eq(documents.id, id)).limit(1);
    if (!docRes.length) throw new Error('Folio not found');
    const doc = docRes[0];

    const updated = await db.update(documents)
      .set({
        status: newStatus,
        updatedAt: new Date(),
      })
      .where(eq(documents.id, id))
      .returning();

    await db.insert(auditLogs).values({
      documentId: id,
      action: newStatus === 'Visado' ? 'Visado Notarial' : newStatus === 'Firmado' ? 'Rúbrica Digital de Estado' : `Cambio a ${newStatus}`,
      actor: actor.name,
      role: actor.role,
      terminal: actor.terminal || 'Consola Notarial Central',
      hashSnapshot: doc.sha256Hash,
      details: actor.notes || `Estado actualizado de ${doc.status} a ${newStatus}.`,
    });

    return updated[0];
  } catch (error) {
    console.error('Database query updateDocumentStatus failed:', error);
    throw new Error('Failed to update folio status', { cause: error });
  }
}

export async function getAllAuditLogs(limitCount = 100) {
  try {
    return await db.select().from(auditLogs).orderBy(desc(auditLogs.timestamp)).limit(limitCount);
  } catch (error) {
    console.error('Database query getAllAuditLogs failed:', error);
    throw new Error('Failed to fetch audit logs', { cause: error });
  }
}

export async function logAuditEvent(data: {
  documentId?: number;
  action: string;
  actor: string;
  role: string;
  terminal: string;
  hashSnapshot: string;
  details?: string;
}) {
  try {
    return await db.insert(auditLogs).values(data).returning();
  } catch (error) {
    console.error('Database query logAuditEvent failed:', error);
  }
}
