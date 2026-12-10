import { Request, Response, NextFunction } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { DecodedIdToken } from 'firebase-admin/auth';
import { getUserByUid, getOrCreateUser } from '../db/users.ts';

export interface AuthUser {
  uid: string;
  email: string;
  role: string;
  level: string;
  fullName: string;
  department: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  const sovereignHeader = req.headers['x-sovereign-user'] as string | undefined;

  // If sovereign credential header is passed from official role login
  if (sovereignHeader) {
    try {
      const parsed = JSON.parse(sovereignHeader);
      const user = await getUserByUid(parsed.uid);
      if (user) {
        req.user = {
          uid: user.uid,
          email: user.email,
          role: user.role,
          level: user.level,
          fullName: user.fullName,
          department: user.department,
        };
        return next();
      }
    } catch (e) {
      console.warn('Failed parsing sovereign header:', e);
    }
  }

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Acceso no autorizado: credenciales o token no proporcionados.' });
  }

  const token = authHeader.split('Bearer ')[1];
  try {
    const decodedToken: DecodedIdToken = await adminAuth.verifyIdToken(token);
    const dbUser = await getOrCreateUser(
      decodedToken.uid,
      decodedToken.email || 'oficial@aragua.gob.ve',
      decodedToken.name || decodedToken.email?.split('@')[0]
    );

    req.user = {
      uid: dbUser.uid,
      email: dbUser.email,
      role: dbUser.role,
      level: dbUser.level,
      fullName: dbUser.fullName,
      department: dbUser.department,
    };
    next();
  } catch (error) {
    console.error('Error verifying Firebase ID token:', error);
    return res.status(401).json({ error: 'Token de sesión expirado o inválido.' });
  }
};
