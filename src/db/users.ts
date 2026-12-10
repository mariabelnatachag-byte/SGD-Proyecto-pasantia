import { db } from './index.ts';
import { users } from './schema.ts';
import { eq } from 'drizzle-orm';

export async function getOrCreateUser(uid: string, email: string, fullName?: string, role?: string, level?: string, department?: string) {
  try {
    const existing = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    if (existing.length > 0) {
      if (level && existing[0].level !== level) {
        const updated = await db.update(users)
          .set({ level, ...(department ? { department } : {}) })
          .where(eq(users.uid, uid))
          .returning();
        return updated[0];
      }
      return existing[0];
    }

    const result = await db.insert(users)
      .values({
        uid,
        email,
        fullName: fullName || email.split('@')[0],
        role: role || 'operator',
        level: level || 'Operación de Área',
        department: department || 'Mesa de Entrada & Radicación Continua',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          fullName: fullName || email.split('@')[0],
        },
      })
      .returning();

    return result[0];
  } catch (error) {
    console.error('Database query getOrCreateUser failed:', error);
    throw new Error('Failed to register or retrieve user', { cause: error });
  }
}

export async function getAllUsers() {
  try {
    return await db.select().from(users);
  } catch (error) {
    console.error('Database query getAllUsers failed:', error);
    throw new Error('Failed to fetch users', { cause: error });
  }
}

export async function getUserByUid(uid: string) {
  try {
    const res = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return res[0] || null;
  } catch (error) {
    console.error('Database query getUserByUid failed:', error);
    throw new Error('Failed to fetch user by UID', { cause: error });
  }
}

export async function createUser(data: { uid: string; email: string; fullName: string; role: string; level: string; department: string }) {
  try {
    const res = await db.insert(users).values(data).returning();
    return res[0];
  } catch (error) {
    console.error('Database query createUser failed:', error);
    throw new Error('Failed to create user', { cause: error });
  }
}

export async function updateUserRole(id: number, data: { role?: string; level?: string; department?: string }) {
  try {
    const res = await db.update(users).set(data).where(eq(users.id, id)).returning();
    return res[0];
  } catch (error) {
    console.error('Database query updateUserRole failed:', error);
    throw new Error('Failed to update user', { cause: error });
  }
}
