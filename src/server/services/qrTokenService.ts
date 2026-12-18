import crypto from 'node:crypto';
import { getSecretFromDb, ValidationError } from '../helpers.ts';
import type {
  ActiveQrTokenStatus,
  Clock,
  IssuedQrToken,
  QrTokenService,
  VerifiedQrTicket,
} from './contracts.ts';
import { systemClock } from './contracts.ts';

interface ActiveQrEntry {
  jti: string;
  expMs: number;
  issuedBy: string;
  used: boolean;
  inFlight?: boolean;
}

/**
 * Single-responsibility QR secret & single-use attendance token service.
 * Ensures race-free single consumption via an explicit inFlight lock.
 */
export class HmacQrTokenService implements QrTokenService {
  private readonly ephemeralSecret = crypto.randomBytes(32).toString('hex');
  private readonly activeTokens = new Map<string, ActiveQrEntry>();
  private adminConfiguredSecret = '';
  private loadedFromDb = false;
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  async ensureSecretLoaded(): Promise<void> {
    if (this.loadedFromDb) return;
    try {
      const data = await getSecretFromDb('qr');
      const saved = typeof data.qr_secret === 'string' ? data.qr_secret.trim() : '';
      if (saved.length >= 16) {
        this.adminConfiguredSecret = saved;
      }
      this.loadedFromDb = true;
    } catch (err) {
      console.error('Failed loading QR secret lazily:', err);
    }
  }

  private getActiveSecret(): { secret: string; mode: 'admin' | 'env' | 'ephemeral' } {
    if (this.adminConfiguredSecret.length >= 16) {
      return { secret: this.adminConfiguredSecret, mode: 'admin' };
    }
    const envQr = process.env.QR_SECRET?.trim() || '';
    if (envQr.length >= 16) {
      return { secret: envQr, mode: 'env' };
    }
    return { secret: this.ephemeralSecret, mode: 'ephemeral' };
  }

  getSecretMode(): 'admin' | 'env' | 'ephemeral' {
    return this.getActiveSecret().mode;
  }

  applyConfiguredSecret(secret: string): 'admin' | 'env' | 'ephemeral' {
    const trimmed = secret.trim();
    if (trimmed !== this.adminConfiguredSecret) {
      this.adminConfiguredSecret = trimmed;
      for (const [key, entry] of this.activeTokens.entries()) {
        if (!entry.used) this.activeTokens.delete(key);
      }
    }
    this.loadedFromDb = true;
    return this.getSecretMode();
  }

  private cleanupExpired(): void {
    const now = this.clock.nowMs();
    for (const [key, entry] of this.activeTokens.entries()) {
      if (entry.expMs < now - 60_000) {
        this.activeTokens.delete(key);
      }
    }
  }

  private signPayload(payloadObj: { jti: string; iat: number; exp: number }): string {
    const { secret } = this.getActiveSecret();
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  private verifySignature(token: string): { jti: string; iat: number; exp: number } | null {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payloadB64, sig] = parts;
    const { secret } = this.getActiveSecret();
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const decoded = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (typeof decoded?.jti !== 'string' || typeof decoded?.exp !== 'number') return null;
      return decoded;
    } catch {
      return null;
    }
  }

  issueToken(issuerId: string, intervalSeconds: number): IssuedQrToken {
    this.cleanupExpired();
    const intervalSec = Number.isFinite(intervalSeconds)
      ? Math.max(10, Math.min(300, Math.round(intervalSeconds)))
      : 30;

    for (const [key, entry] of this.activeTokens.entries()) {
      if (entry.issuedBy === issuerId && !entry.used) {
        this.activeTokens.delete(key);
      }
    }

    const jti = crypto.randomUUID();
    const iat = this.clock.nowMs();
    const exp = iat + (intervalSec + 5) * 1000;
    this.activeTokens.set(jti, {
      jti,
      expMs: exp,
      issuedBy: issuerId,
      used: false,
    });

    const token = this.signPayload({ jti, iat, exp });
    return {
      token,
      jti,
      intervalSec,
      expiresAtMs: exp,
      secretMode: this.getSecretMode(),
    };
  }

  getStatus(jti: string): ActiveQrTokenStatus {
    const entry = this.activeTokens.get(jti);
    if (!entry) {
      return { active: false, used: false, expired: true };
    }
    const now = this.clock.nowMs();
    return {
      active: !entry.used && entry.expMs > now,
      used: entry.used,
      expired: entry.expMs <= now,
    };
  }

  verifyAndAcquireTicket(rawToken: string): VerifiedQrTicket {
    this.cleanupExpired();
    const trimmed = rawToken.trim();
    if (!trimmed) {
      throw new ValidationError('Token QR tidak boleh kosong.');
    }

    const decoded = this.verifySignature(trimmed);
    if (!decoded) {
      throw new ValidationError('QR Code tidak valid atau tanda tangan tidak cocok.');
    }
    if (this.clock.nowMs() > decoded.exp) {
      throw new ValidationError('QR Code sudah kedaluwarsa. Silakan pindai QR terbaru.');
    }

    const entry = this.activeTokens.get(decoded.jti);
    if (!entry || entry.used || entry.inFlight) {
      throw new ValidationError('QR Code ini sudah pernah digunakan atau sedang diproses.');
    }

    entry.inFlight = true;
    return {
      jti: decoded.jti,
      markUsed: () => {
        entry.used = true;
      },
      releaseLock: () => {
        entry.inFlight = false;
      },
    };
  }
}

export const qrTokenService: QrTokenService = new HmacQrTokenService();
