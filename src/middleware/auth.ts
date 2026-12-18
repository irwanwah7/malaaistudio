import type { NextFunction, Request, Response } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export interface StaffProfileRow {
  id: string;
  nama: string;
  email: string;
  pending_email: string | null;
  telepon: string | null;
  role: 'admin' | 'teknisi';
  aktif: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  staffProfile?: StaffProfileRow;
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Token otentikasi tidak ditemukan.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    res.status(401).json({ error: 'Token otentikasi kosong.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Sesi otentikasi tidak valid atau kedaluwarsa.' });
  }
};

export const requireActiveStaff = async (req: AuthRequest, res: Response, next: NextFunction) => {
  if (!req.user?.uid) {
    res.status(401).json({ error: 'Pengguna tidak terautentikasi.' });
    return;
  }
  try {
    const rows = await db.select().from(users).where(eq(users.id, req.user.uid)).limit(1);
    const staff = rows[0];
    if (!staff) {
      res.status(403).json({
        error: 'Profil akun tidak ditemukan di sistem. Hubungi admin untuk pembuatan akun.',
        code: 'PROFILE_NOT_FOUND',
      });
      return;
    }
    if (!staff.aktif) {
      res.status(403).json({
        error: 'Akun Anda berstatus nonaktif. Hubungi admin untuk mengaktifkan kembali.',
        code: 'ACCOUNT_INACTIVE',
      });
      return;
    }
    req.staffProfile = {
      ...staff,
      role: staff.role === 'admin' ? 'admin' : 'teknisi',
    };
    next();
  } catch (err) {
    console.error('Failed to verify active staff in PostgreSQL:', err);
    res.status(500).json({ error: 'Gagal memverifikasi akun staf. Silakan coba lagi.' });
  }
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  if (req.staffProfile?.role !== 'admin') {
    res.status(403).json({ error: 'Akses ditolak. Fitur ini khusus Administrator.' });
    return;
  }
  next();
};
